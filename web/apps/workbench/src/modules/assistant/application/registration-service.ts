import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type { RegistrationBrand, RegistrationConnection, RegistrationState } from "../domain/registration";
import type { RegistrationApiPort } from "../ports/registration";
import { isTransientReadError } from "../../../shared/transientError";
import { MAX_CONSECUTIVE_POLL_FAILURES } from "./pollError";

export type MutableRegistrationState = { -readonly [K in keyof RegistrationState]: RegistrationState[K] };

/** Scope-owned device authorization. No Cloud Computer or sandbox capability is required. */
export class RegistrationService {
  private readonly state: MutableRegistrationState;
  readonly store: RegistrationState;
  private disposed = false;
  private generation = 0;
  private pollFailures = 0;
  private request: AbortController | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private nextPollAt = 0;
  private notified = new Set<string>();
  /** The next poll is the first one after reopening a registration left pending. */
  private reopened = false;

  constructor(
    private readonly api: RegistrationApiPort,
    private readonly onBound: (connection: RegistrationConnection) => void | Promise<void>,
    private readonly hasKnownConnection?: (connectionId: string) => boolean,
    state: MutableRegistrationState = proxy<MutableRegistrationState>({
      open: false, brand: "feishu", status: "idle", registration: null,
      remainingSeconds: 0, error: null, canRetry: false,
    }),
  ) {
    this.state = state;
    this.store = state;
  }

  open(brand: RegistrationBrand = "feishu"): void {
    if (this.disposed || this.state.open) return;
    const changed = this.state.brand !== brand;
    this.state.open = true;
    this.state.brand = brand;
    if (changed || !this.state.registration || this.state.status === "done") { this.restart(); return; }
    if (this.state.registration.status === "pending" && this.state.status !== "expired") {
      // Reopening resumes the still-live device flow instead of discarding a QR
      // code the user may already have scanned on mobile; poll immediately so a
      // binding completed in the background settles without waiting an interval.
      if (!this.updateCountdown()) return;
      this.state.status = "pending";
      this.state.error = null;
      this.state.canRetry = false;
      this.nextPollAt = 0;
      this.reopened = true;
      this.resume();
    }
  }

  close(): void {
    if (this.disposed) return;
    this.stop();
    this.state.open = false;
  }

  restart(): void {
    if (this.disposed || !this.state.open) return;
    this.stop();
    this.state.registration = null;
    this.state.status = "starting";
    this.state.remainingSeconds = 0;
    this.state.error = null;
    this.state.canRetry = false;
    void this.fetchRegistration(true);
  }

  retry(): void {
    if (this.disposed || !this.state.open || !this.state.canRetry) return;
    if (this.state.registration?.status === "pending") {
      this.state.status = "pending";
      this.state.error = null;
      this.state.canRetry = false;
      this.resume();
    } else this.restart();
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.state.open = false;
  }

  private stop(): void {
    ++this.generation;
    this.reopened = false;
    this.pollFailures = 0;
    this.request?.abort(); this.request = null;
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    this.pollTimer = this.tickTimer = null;
  }

  private updateCountdown(): boolean {
    const registration = this.state.registration;
    if (!registration || registration.status !== "pending") return false;
    this.state.remainingSeconds = Math.max(0, Math.ceil((Date.parse(registration.expiresAt) - Date.now()) / 1000));
    if (this.state.remainingSeconds > 0) return true;
    this.stop();
    this.state.status = "expired";
    this.state.error = null;
    this.state.canRetry = false;
    return false;
  }

  private resume(): void {
    if (!this.updateCountdown()) return;
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => this.updateCountdown(), 1000);
    this.schedulePoll();
  }

  private schedulePoll(): void {
    const delay = Math.max(0, this.nextPollAt - Date.now());
    // A proto int32 interval can exceed the browser's signed 32-bit timer limit.
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (!this.updateCountdown()) return;
      if (Date.now() < this.nextPollAt) this.schedulePoll();
      else void this.fetchRegistration(false);
    }, Math.min(delay, 2147483647));
  }

  private async fetchRegistration(start: boolean): Promise<void> {
    const generation = this.generation, controller = new AbortController();
    this.request = controller;
    if (!start) this.nextPollAt = Date.now() + this.state.registration!.intervalSeconds * 1000;
    try {
      const registration = start
        ? await this.api.start(this.state.brand, controller.signal)
        : await this.api.get(this.state.registration!.id, controller.signal);
      if (generation !== this.generation || this.disposed || !this.state.open) return;
      this.request = null;
      this.pollFailures = 0;
      const reopened = this.reopened;
      this.reopened = false;
      this.state.registration = registration;
      this.state.status = registration.status;
      this.state.error = null;
      this.state.canRetry = false;
      if (registration.status === "pending") {
        this.nextPollAt = Date.now() + registration.intervalSeconds * 1000;
        if (start) this.resume();
        else if (this.updateCountdown()) this.schedulePoll();
      } else {
        this.stop();
        if (registration.status === "done" && registration.connection) {
          if (reopened && this.hasKnownConnection?.(registration.connection.id)) {
            // It finished while the dialog was closed and the channel list shows
            // it, so reopening means adding another bot. While the dialog stays
            // open, the bindings push can list this bot before the poll sees it.
            this.restart();
            return;
          }
          if (!this.notified.has(registration.id)) {
            this.notified.add(registration.id);
            // Binding is already committed; a host refresh failure must not restart authorization.
            try { await this.onBound(registration.connection); } catch { /* Host owns refresh errors. */ }
          }
        }
      }
    } catch (error) {
      if (generation !== this.generation || this.disposed || !this.state.open) return;
      this.request = null;
      if (
        !start &&
        isTransientReadError(error) &&
        this.state.registration?.status === "pending" &&
        ++this.pollFailures < MAX_CONSECUTIVE_POLL_FAILURES
      ) {
        if (this.updateCountdown()) this.schedulePoll();
        return;
      }
      this.stop();
      this.state.status = "failed";
      this.state.error = t("assistant.channels.registration.statusFetchError");
      this.state.canRetry = true;
    }
  }
}
