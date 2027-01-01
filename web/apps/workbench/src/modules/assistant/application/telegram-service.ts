import { IntentRead } from "../../../shared/intentRead";
import {
  DokodServerError,
  type TelegramClient,
  type TelegramManagedPairing,
  type TelegramRegistration,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { isTransientReadError } from "../../../shared/transientError";
import { MAX_CONSECUTIVE_POLL_FAILURES } from "./pollError";

import {
  TELEGRAM_BOT_TOKEN_MAX_LENGTH,
  validateTelegramBotToken,
  type TelegramController,
  type TelegramState,
} from "../domain/telegram";

const POLL_INTERVAL_MS = 1800;

function isManagedActive(pairing: TelegramManagedPairing | null): pairing is TelegramManagedPairing {
  return pairing?.status === "waiting" || pairing?.status === "awaiting_bot";
}

export type MutableTelegramState = { -readonly [K in keyof TelegramState]: TelegramState[K] };

export class TelegramService implements TelegramController {
  private readonly state: MutableTelegramState;
  readonly store: TelegramState;
  private request: AbortController | null = null;
  private writeInFlight: Promise<unknown> | null = null;
  private disposed = false;
  private poll: ReturnType<typeof setTimeout> | undefined;
  private countdown: ReturnType<typeof setInterval> | undefined;
  private pollFailures = 0;
  private managedSupport: boolean | null = null;

  constructor(
    private readonly api: TelegramClient,
    private readonly refresh: (connectedId?: string) => Promise<void>,
    private readonly onCredentialsReplaced?: (connectionId: string) => void,
    state: MutableTelegramState = proxy<MutableTelegramState>({
      open: false,
      busy: false,
      connectionId: "",
      replacing: false,
      mode: "manual",
      managedEnabled: false,
      managed: null,
      managedRemainingSeconds: 0,
      botToken: "",
      registration: null,
      error: "",
      receiverConflict: false,
    }),
  ) {
    this.state = state;
    this.store = state;
  }

  private readonly registrationIntent = new IntentRead<TelegramRegistration>();

  preload(id: string): void {
    if (!this.state.open) this.registrationIntent.warm(id, signal => this.api.get(id, signal));
  }

  open(connectionId?: string, options?: { replacing?: boolean }): void {
    this.stop();
    this.pollFailures = 0;
    const id = connectionId?.trim() ?? "";
    const keepRegistration = id !== "" && this.state.registration?.connection.connectionId === id;
    Object.assign(this.state, {
      open: true,
      busy: Boolean(this.writeInFlight),
      connectionId: id,
      replacing: Boolean(id && options?.replacing),
      mode: id
        ? "manual"
        : this.managedSupport === true
          ? "managed"
          : this.managedSupport === false
            ? "manual"
            : "checking",
      managedEnabled: this.managedSupport === true,
      managed: null,
      managedRemainingSeconds: 0,
      botToken: "",
      registration: keepRegistration ? this.state.registration : null,
      error: "",
      receiverConflict: false,
    });
    if (id) {
      void this.loadRegistration(signal =>
        this.registrationIntent.read(id, signal, () => this.api.get(id, signal)), "read");
    } else if (!this.writeInFlight && this.managedSupport === true) {
      void this.loadManaged(signal => this.api.startManaged(signal), "write", false);
    } else if (!this.writeInFlight && this.managedSupport === null) {
      void this.checkManagedSupport();
    }
  }

  startReplacing(): void {
    if (!this.state.registration) return;
    this.stop();
    this.pollFailures = 0;
    this.state.error = "";
    this.state.botToken = "";
    this.state.replacing = true;
  }

  close(): void {
    this.registrationIntent.clear();
    this.stop();
    this.pollFailures = 0;
    this.state.open = false;
    this.state.busy = false;
    this.state.replacing = false;
    this.state.botToken = "";
    this.state.managedRemainingSeconds = 0;
  }

  dispose(): void {
    this.disposed = true;
    this.close();
  }

  switchMode(mode: "managed" | "manual"): void {
    if (this.state.connectionId || this.state.registration) return;
    if (mode === "managed" && !this.state.managedEnabled) return;
    this.stop();
    this.pollFailures = 0;
    this.state.error = "";
    if (mode === "manual") {
      this.state.mode = "manual";
      this.state.managed = null;
      this.state.managedRemainingSeconds = 0;
      this.state.busy = Boolean(this.writeInFlight);
      return;
    }
    this.state.mode = "managed";
    this.state.botToken = "";
    void this.loadManaged(signal => this.api.startManaged(signal), "write", false);
  }

  async restartManaged(): Promise<void> {
    if (!this.state.managedEnabled || this.state.busy) return;
    this.state.mode = "managed";
    const current = this.state.managed;
    const stillUnexpired =
      isManagedActive(current) && Date.parse(current.expiresAt) > Date.now();
    this.state.error = "";
    if (stillUnexpired) {
      await this.loadManaged(
        signal => this.api.getManaged(current.pairingId, signal),
        "read",
        false,
      );
      return;
    }
    await this.loadManaged(signal => this.api.startManaged(signal), "write", false);
  }

  changeToken(token: string): void {
    this.state.botToken = token;
    this.state.error = "";
  }

  async submit(): Promise<void> {
    const token = this.state.botToken.trim();
    if (!token || this.state.busy || this.writeInFlight) return;
    if (!this.validateTokenInput(token)) return;
    const ok = await this.loadRegistration(
      () => this.api.start(token, new AbortController().signal),
      "write",
      { refreshOnSuccess: true, notifyReplaced: true },
    );
    if (!ok) return;
    this.state.botToken = "";
  }

  async replaceCredentials(): Promise<boolean> {
    const token = this.state.botToken.trim();
    if (!token || this.state.busy || this.writeInFlight || !this.state.replacing || !this.state.registration) {
      return false;
    }
    if (!this.validateTokenInput(token)) return false;
    const ok = await this.loadRegistration(
      () => this.api.start(token, new AbortController().signal),
      "write",
      { refreshOnSuccess: true, notifyReplaced: true },
    );
    if (!ok) return false;
    this.state.botToken = "";
    if (this.state.registration?.status === "connected") {
      this.close();
      return true;
    }
    this.state.replacing = false;
    return false;
  }

  private validateTokenInput(token: string): boolean {
    const tokenError = validateTelegramBotToken(token);
    if (!tokenError) return true;
    this.state.error =
      tokenError === "too_long"
        ? t("assistant.channels.telegram.errors.tokenTooLong", {
            max: TELEGRAM_BOT_TOKEN_MAX_LENGTH,
          })
        : t("assistant.channels.telegram.errors.tokenFormat");
    return false;
  }

  async restart(options?: { readonly takeOver?: boolean }): Promise<void> {
    const id = this.state.registration?.connection.connectionId;
    if (id && !this.state.busy && !this.writeInFlight) {
      this.state.receiverConflict = false;
      await this.loadRegistration(
        () => this.api.restart(id, new AbortController().signal, options),
        "write",
        { allowConflictTakeOver: !options?.takeOver },
      );
    }
  }

  async reload(): Promise<void> {
    const id = this.state.connectionId;
    if (id && !this.state.busy) {
      this.state.error = "";
      this.state.receiverConflict = false;
      await this.loadRegistration(signal => this.api.get(id, signal), "read");
    }
  }

  private stop(): void {
    clearTimeout(this.poll);
    this.poll = undefined;
    clearInterval(this.countdown);
    this.countdown = undefined;
    this.request?.abort();
    this.request = null;
  }

  private async checkManagedSupport(): Promise<void> {
    const request = new AbortController();
    this.request = request;
    try {
      const config = await this.api.managedConfig(request.signal);
      if (request.signal.aborted) return;
      this.managedSupport = config.enabled;
      this.state.managedEnabled = config.enabled;
      if (config.enabled) {
        this.state.mode = "managed";
        await this.loadManaged(signal => this.api.startManaged(signal), "write", false);
      } else {
        this.state.mode = "manual";
      }
    } catch {
      if (request.signal.aborted) return;
      this.state.managedEnabled = false;
      this.state.mode = "manual";
    } finally {
      if (this.request === request) {
        this.request = null;
      }
    }
  }

  private startManagedCountdown(pairingId: string, expiresAt: string): number {
    clearInterval(this.countdown);
    this.countdown = undefined;
    const expiryMs = Date.parse(expiresAt);
    const computeRemaining = () =>
      Number.isFinite(expiryMs) ? Math.max(0, Math.ceil((expiryMs - Date.now()) / 1000)) : 0;
    const initial = computeRemaining();
    this.state.managedRemainingSeconds = initial;
    if (initial <= 0) return 0;
    this.countdown = setInterval(() => {
      const left = computeRemaining();
      this.state.managedRemainingSeconds = left;
      if (left <= 0) {
        clearInterval(this.countdown);
        this.countdown = undefined;
        clearTimeout(this.poll);
        this.poll = undefined;
        if (isManagedActive(this.state.managed) && !this.request) {
          void this.loadManaged(
            signal => this.api.getManaged(pairingId, signal),
            "read",
            true,
          );
        }
      }
    }, 1000);
    return expiryMs - Date.now();
  }

  private scheduleNextPoll(
    expiresAt: string,
    onExpire: () => void,
    onPoll: () => void,
    withCountdownPairingId?: string,
  ): void {
    const remainingMs = withCountdownPairingId
      ? this.startManagedCountdown(withCountdownPairingId, expiresAt)
      : Date.parse(expiresAt) - Date.now();
    if (remainingMs <= 0) {
      onExpire();
      return;
    }
    this.poll = setTimeout(onPoll, Math.min(POLL_INTERVAL_MS, remainingMs));
  }

  private async runPolled<T>(opts: {
    action: (signal: AbortSignal) => T | Promise<T>;
    mode: "read" | "write";
    background: boolean;
    trackWrite?: boolean;
    onResult: (next: T) => void;
    onSettledClosed?: (next: T) => void;
    onError: (error: unknown) => boolean;
    onErrorClosed?: () => void;
  }): Promise<boolean> {
    this.stop();
    if (!opts.background) this.pollFailures = 0;
    const request = new AbortController();
    this.request = request;
    this.state.busy = !opts.background;
    let tracked: Promise<T> | null = null;
    try {
      const result = opts.action(request.signal);
      if (opts.trackWrite && result instanceof Promise) {
        tracked = result;
        this.writeInFlight = tracked;
      }
      const next = result instanceof Promise ? await result : result;
      if (request.signal.aborted) {
        if (!this.disposed) opts.onSettledClosed?.(next);
        return false;
      }
      this.pollFailures = 0;
      this.state.error = "";
      this.state.receiverConflict = false;
      opts.onResult(next);
      return true;
    } catch (error) {
      if (request.signal.aborted) {
        if (!this.disposed) opts.onErrorClosed?.();
        return false;
      }
      if (!opts.onError(error)) {
        this.state.error = telegramError(error, opts.mode);
      }
      return false;
    } finally {
      if (tracked && this.writeInFlight === tracked) {
        this.writeInFlight = null;
        if (!this.request) this.state.busy = false;
      }
      if (this.request === request) {
        this.request = null;
        this.state.busy = Boolean(this.writeInFlight);
      }
    }
  }

  private async loadManaged(
    action: (signal: AbortSignal) => Promise<TelegramManagedPairing>,
    mode: "read" | "write",
    background: boolean,
  ): Promise<void> {
    const schedule = (pairing: TelegramManagedPairing) => {
      this.scheduleNextPoll(
        pairing.expiresAt,
        () => {
          this.state.managedRemainingSeconds = 0;
          this.state.managed = { ...pairing, status: "expired", startUrl: "" };
        },
        () => {
          void this.loadManaged(
            signal => this.api.getManaged(pairing.pairingId, signal),
            "read",
            true,
          );
        },
        pairing.pairingId,
      );
    };

    await this.runPolled({
      action,
      mode,
      background,
      onResult: (next) => {
        const prior = this.state.managed;
        const active = isManagedActive(next);
        const startUrl = active ? next.startUrl || prior?.startUrl || "" : "";
        const merged: TelegramManagedPairing = { ...next, startUrl };
        this.state.managed = merged;
        if (next.status === "connected") {
          this.state.managedRemainingSeconds = 0;
          void this.refresh(next.connectionId || undefined).catch(() => {});
        } else if (active) {
          schedule(merged);
        } else {
          this.state.managedRemainingSeconds = 0;
        }
      },
      onError: (error) => {
        const current = this.state.managed;
        if (!isManagedActive(current)) return false;
        if (error instanceof DokodServerError && error.reason === "NOT_FOUND") {
          this.state.managedRemainingSeconds = 0;
          this.state.managed = { ...current, status: "expired", startUrl: "" };
          return true;
        }
        if (
          background &&
          isTransientReadError(error) &&
          ++this.pollFailures < MAX_CONSECUTIVE_POLL_FAILURES
        ) {
          schedule(current);
          return true;
        }
        return false;
      },
    });
  }

  private async loadRegistration(
    action: (signal: AbortSignal) => TelegramRegistration | Promise<TelegramRegistration>,
    mode: "read" | "write",
    options: {
      readonly refreshOnSuccess?: boolean;
      readonly background?: boolean;
      readonly notifyReplaced?: boolean;
      readonly allowConflictTakeOver?: boolean;
    } = {},
  ): Promise<boolean> {
    const {
      refreshOnSuccess = false,
      background = false,
      notifyReplaced = false,
      allowConflictTakeOver = false,
    } = options;
    const schedule = (reg: TelegramRegistration) => {
      this.scheduleNextPoll(
        reg.expiresAt,
        () => {
          this.state.registration = { ...reg, status: "expired", startUrl: "" };
        },
        () => {
          void this.loadRegistration(
            signal => this.api.get(reg.connection.connectionId, signal),
            "read",
            { background: true },
          );
        },
      );
    };

    const notifyAccount = (next: TelegramRegistration) => {
      if (refreshOnSuccess || next.status === "connected") {
        void this.refresh(
          next.status === "connected" ? next.connection.connectionId : undefined,
        ).catch(() => {});
      }
      if (notifyReplaced && next.status === "connected") {
        this.onCredentialsReplaced?.(next.connection.connectionId);
      }
    };

    return this.runPolled({
      action,
      mode,
      background,
      trackWrite: mode === "write",
      onResult: (next) => {
        const prior = this.state.registration;
        const startUrl = next.status === "pending" ? next.startUrl || prior?.startUrl || "" : "";
        const merged: TelegramRegistration = { ...next, startUrl };
        this.state.registration = merged;
        notifyAccount(next);
        if (next.status === "pending" && !this.state.replacing) {
          schedule(merged);
        }
      },
      onSettledClosed: (next) => {
        notifyAccount(next);
      },
      onError: (error) => {
        const current = this.state.registration;
        if (
          background &&
          isTransientReadError(error) &&
          current?.status === "pending" &&
          ++this.pollFailures < MAX_CONSECUTIVE_POLL_FAILURES
        ) {
          schedule(current);
          return true;
        }
        if (
          allowConflictTakeOver &&
          error instanceof DokodServerError &&
          error.reason === "TELEGRAM_RECEIVER_CONFLICT"
        ) {
          this.state.receiverConflict = true;
          this.state.error = t("assistant.settings.channels.telegramDiagnostics.webhookUnset");
          if (refreshOnSuccess) void this.refresh().catch(() => {});
          return true;
        }
        if (refreshOnSuccess) void this.refresh().catch(() => {});
        return false;
      },
      onErrorClosed: () => {
        if (refreshOnSuccess) void this.refresh().catch(() => {});
      },
    });
  }
}

function telegramPollingError(code: "receiver_conflict" | "credentials_invalid"): string {
  return code === "receiver_conflict"
    ? t("assistant.channels.telegram.pollingErrors.receiverConflict")
    : t("assistant.channels.telegram.pollingErrors.credentialsInvalid");
}

export function telegramManagedError(code: string): string {
  switch (code) {
    case "already_bound": return t("assistant.channels.telegram.errors.alreadyBound");
    case "receiver_conflict": return telegramPollingError("receiver_conflict");
    default: return t("assistant.channels.telegram.managed.failedNotice");
  }
}

function telegramError(error: unknown, mode: "read" | "write"): string {
  if (error instanceof DokodServerError) {
    switch (error.reason) {
      case "NOT_FOUND": return t("assistant.channels.telegram.errors.notFound");
      case "TELEGRAM_RECEIVER_CONFLICT": return telegramPollingError("receiver_conflict");
      case "CHANNEL_CONNECTION_BOUND": return t("assistant.channels.telegram.errors.alreadyBound");
      case "PERMISSION_DENIED":
        if (mode === "write") return telegramPollingError("credentials_invalid");
        break;
      case "INVALID_ARGUMENT":
        if (mode === "write") return t("assistant.channels.telegram.errors.invalidArgument");
        break;
    }
  }
  return errorMessage(
    error,
    mode === "write" ? t("assistant.channels.telegram.errors.default") : t("common.requestErrors.defaultFallback"),
  );
}
