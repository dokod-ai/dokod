import { DokodRequestError, DokodServerError } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type { AssistantTimeZonePort, AssistantTimeZoneSettings } from "../ports/time-zone";

type SettingsError = { message: string; retryable: boolean };
type ReportedBrowserTimeZone = {
  read(): string | null;
  write(timeZone: string): void;
};

export class AssistantTimeZoneService {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy({
    settings: null as AssistantTimeZoneSettings | null,
    busy: false,
    error: null as SettingsError | null,
  });
  readonly store = this.state;
  private readonly lifetime = new AbortController();
  private confirmed: AssistantTimeZoneSettings | null = null;
  private queuedOverride: string | null = null;
  private activeFlush: Promise<void> | null = null;
  private syncPending: Promise<void> | null = null;
  private preloadPending: Promise<void> | null = null;

  constructor(
    private readonly api: AssistantTimeZonePort,
    private readonly reportedBrowserTimeZone?: ReportedBrowserTimeZone,
    private readonly browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  ) {}

  /**
   * Read-only intent preload (`GET` only, never mutates server settings or writes
   * `reportedBrowserTimeZone`) so opening General/Assistant Settings renders the
   * saved timezone immediately without flashing an inline skeleton.
   */
  preload(load?: Promise<AssistantTimeZoneSettings>): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted || (!load && this.state.settings)) return Promise.resolve();
    if (this.activeFlush) return this.activeFlush;
    if (this.syncPending) return this.syncPending;
    if (this.preloadPending) return this.preloadPending;
    let run!: Promise<void>;
    run = (async () => {
      try {
        const settings = await (load ?? this.api.get(signal));
        if (signal.aborted) return;
        if (!this.confirmed) this.confirmed = settings;
        if (!this.activeFlush && !this.syncPending && this.queuedOverride === null) {
          this.state.settings = settings;
          this.state.error = null;
        }
      } catch {
        // Silent background warmup: opening the settings UI still runs full sync/retry.
      } finally {
        if (this.preloadPending === run) this.preloadPending = null;
      }
    })();
    this.preloadPending = run;
    return run;
  }

  sync(force = false): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return Promise.resolve();
    if (this.activeFlush) return this.activeFlush;
    if (this.syncPending) return this.syncPending;
    if (
      !force &&
      this.browserTimeZone &&
      !this.state.error &&
      (this.confirmed ? this.confirmed.browserTimeZone : this.reportedBrowserTimeZone?.read()) === this.browserTimeZone
    ) return Promise.resolve();
    this.state.busy = true;
    this.state.error = null;
    let run!: Promise<void>;
    run = (async () => {
      try {
        const settings = this.browserTimeZone
          ? await this.api.update({ browserTimeZone: this.browserTimeZone }, signal)
          : await this.api.get(signal);
        if (signal.aborted) return;
        this.confirm(settings);
        if (!this.activeFlush && this.queuedOverride === null) {
          const current = this.state.settings;
          if (
            !current ||
            current.browserTimeZone !== settings.browserTimeZone ||
            current.overrideTimeZone !== settings.overrideTimeZone ||
            current.effectiveTimeZone !== settings.effectiveTimeZone
          ) {
            this.state.settings = settings;
          }
        }
      } catch (error) {
        if (!signal.aborted && !this.activeFlush && this.queuedOverride === null) {
          this.state.error = settingsError(error, t("assistant.documents.timeZone.syncFailed"));
        }
      } finally {
        if (this.syncPending === run) this.syncPending = null;
        if (!signal.aborted) this.state.busy = this.activeFlush !== null;
      }
    })();
    this.syncPending = run;
    return run;
  }

  saveOverride(overrideTimeZone: string): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return Promise.resolve();
    if (this.state.settings) {
      const browser = this.state.settings.browserTimeZone || this.browserTimeZone || "UTC";
      this.state.settings = {
        ...this.state.settings,
        overrideTimeZone,
        effectiveTimeZone: overrideTimeZone || browser,
      };
    }
    this.state.error = null;
    this.queuedOverride = overrideTimeZone;
    if (!this.activeFlush) {
      this.activeFlush = this.flushOverrides().finally(() => {
        this.activeFlush = null;
      });
    }
    return this.activeFlush;
  }

  ready(): Promise<void> {
    if (this.activeFlush) return this.activeFlush;
    if (this.syncPending) return this.syncPending;
    if (
      !this.lifetime.signal.aborted &&
      this.browserTimeZone &&
      !this.state.error &&
      (this.confirmed ? this.confirmed.browserTimeZone : this.reportedBrowserTimeZone?.read()) !== this.browserTimeZone
    ) {
      return this.sync();
    }
    return Promise.resolve();
  }

  dispose(): void {
    this.queuedOverride = null;
    this.lifetime.abort();
  }

  private confirm(settings: AssistantTimeZoneSettings): void {
    this.confirmed = settings;
    this.reportedBrowserTimeZone?.write(settings.browserTimeZone ?? "");
  }

  private async flushOverrides(): Promise<void> {
    const signal = this.lifetime.signal;
    this.state.busy = true;
    const fallback = t("assistant.documents.timeZone.saveFailed");
    try {
      while (this.queuedOverride !== null && !signal.aborted) {
        const overrideTimeZone = this.queuedOverride;
        this.queuedOverride = null;
        if (this.confirmed && this.confirmed.overrideTimeZone === overrideTimeZone) {
          if (this.queuedOverride === null) {
            this.state.settings = { ...this.confirmed };
          }
          continue;
        }
        try {
          const saved = await this.api.update({ overrideTimeZone }, signal);
          if (signal.aborted) return;
          this.confirm(saved);
          if (this.queuedOverride === null) {
            this.state.settings = saved;
          } else {
            const queued = this.queuedOverride;
            this.state.settings = {
              ...saved,
              overrideTimeZone: queued,
              effectiveTimeZone: queued || saved.browserTimeZone || this.browserTimeZone || "UTC",
            };
          }
        } catch (error) {
          if (signal.aborted) return;
          if (this.queuedOverride !== null) continue;
          const uncertain = !(error instanceof DokodRequestError && !error.uncertain);
          if (uncertain) {
            try {
              const latest = await this.api.get(signal);
              if (signal.aborted || this.queuedOverride !== null) continue;
              this.confirm(latest);
              if (latest.overrideTimeZone === overrideTimeZone) {
                this.state.settings = latest;
                this.state.error = null;
              } else {
                const err = settingsError(error, fallback);
                this.state.settings = latest;
                this.state.error = err;
                toast.error(err.message);
              }
              continue;
            } catch {
              if (signal.aborted || this.queuedOverride !== null) continue;
            }
          }
          if (this.confirmed) this.state.settings = { ...this.confirmed };
          const err = settingsError(error, fallback);
          this.state.error = err;
          toast.error(err.message);
        }
      }
    } finally {
      if (!signal.aborted) this.state.busy = this.syncPending !== null;
    }
  }
}

function settingsError(error: unknown, fallback: string): SettingsError {
  if (error instanceof DokodServerError) {
    if (error.reason === "UNAUTHENTICATED") return { message: t("assistant.errors.unauthenticated"), retryable: false };
  }
  return { message: fallback, retryable: true };
}
