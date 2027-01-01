import {
  DokodClientError,
  DokodServerError,
  unconfirmedCode,
  type ProactiveSuggestionsSettings,
  type SaveProactiveSuggestionsInput,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import {
  DEFAULT_PROACTIVE_SETTINGS,
  hasSelectedProactiveChannel,
  isProactiveSettingsDirty,
  toProactiveSaveInput,
} from "../domain/proactiveSuggestions.ts";

export interface ProactiveSuggestionsPort {
  proactiveSuggestions(signal: AbortSignal): Promise<ProactiveSuggestionsSettings>;
  saveProactiveSuggestions(
    input: SaveProactiveSuggestionsInput,
    signal: AbortSignal,
  ): Promise<ProactiveSuggestionsSettings>;
  runProactiveSuggestionsNow(signal: AbortSignal): Promise<void>;
}

export interface ProactiveSuggestionsStoreState {
  loaded: boolean;
  loading: boolean;
  saving: boolean;
  pendingToggle: ProactiveSuggestionsSettings | null;
  runningNow: boolean;
  settings: ProactiveSuggestionsSettings;
  error: string;
  errorCode: string;
}

function isUncertainWriteError(error: unknown): boolean {
  if (error instanceof DokodClientError) {
    return error.uncertain || error.kind === "REQUEST_TIMEOUT" || error.kind === "NETWORK_UNCONFIRMED";
  }
  if (error instanceof DokodServerError) {
    return error.uncertain || unconfirmedCode(error.reason);
  }
  return false;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

function errorReason(error: unknown): string {
  if (error instanceof DokodServerError && error.reason.trim()) return error.reason.trim();
  return "";
}

/**
 * Owns the account's Proactive Suggestions settings state (zero-wake read/save).
 */
export class AssistantProactiveSuggestionsService {
  readonly _serviceBrand: undefined;
  readonly store: ProactiveSuggestionsStoreState = proxy({
    loaded: false,
    loading: false,
    saving: false,
    pendingToggle: null,
    runningNow: false,
    settings: DEFAULT_PROACTIVE_SETTINGS,
    error: "",
    errorCode: "",
  });

  private readonly api: ProactiveSuggestionsPort;
  private activeController: AbortController | null = null;
  private toggleTask: Promise<boolean> | null = null;
  private disposed = false;

  constructor(api: ProactiveSuggestionsPort) {
    this.api = api;
  }

  async refresh(): Promise<boolean> {
    if (this.disposed) return false;
    this.activeController?.abort();
    const controller = new AbortController();
    this.activeController = controller;
    this.store.loading = true;
    this.store.error = "";
    this.store.errorCode = "";
    try {
      const settings = await this.api.proactiveSuggestions(controller.signal);
      if (this.disposed || controller.signal.aborted) return false;
      this.store.settings = settings;
      this.store.loaded = true;
      return true;
    } catch (error) {
      if (this.disposed || controller.signal.aborted) return false;
      this.store.error = errorMessage(error, "load_failed");
      this.store.errorCode = errorReason(error);
      return false;
    } finally {
      if (!this.disposed && this.activeController === controller) {
        this.store.loading = false;
      }
    }
  }

  async setEnabled(enabled: boolean) {
    if (this.disposed || !this.store.loaded || this.store.saving) return;
    const saved = toProactiveSaveInput(this.store.settings);
    const input = {
      ...saved,
      enabled,
      deliverWeb: enabled && !hasSelectedProactiveChannel(saved)
        ? DEFAULT_PROACTIVE_SETTINGS.deliverWeb
        : saved.deliverWeb,
    };
    // Keep confirmed settings for rollback. Only the newest click clears the optimistic view.
    this.store.pendingToggle = { ...(this.store.pendingToggle ?? this.store.settings), ...input };
    const task = (this.toggleTask ?? Promise.resolve()).then(() => this.writeSettings(input));
    this.toggleTask = task;
    const ok = await task;
    if (this.disposed || this.toggleTask !== task) return;
    this.toggleTask = null;
    this.store.pendingToggle = null;
    return { ok, enabled: this.store.settings.enabled, errorCode: ok ? "" : this.store.errorCode };
  }

  async save(input: SaveProactiveSuggestionsInput): Promise<boolean> {
    if (this.disposed || this.store.saving) return false;
    this.store.saving = true;
    try {
      // An edit made while enabling must not turn the feature back on after a failed toggle.
      if (this.toggleTask) {
        await this.toggleTask;
        if (this.store.settings.enabled !== input.enabled) return false;
      }
      return await this.writeSettings(input);
    } finally {
      if (!this.disposed) this.store.saving = false;
    }
  }

  private async writeSettings(input: SaveProactiveSuggestionsInput): Promise<boolean> {
    if (this.disposed) return false;
    const controller = new AbortController();
    this.store.error = "";
    this.store.errorCode = "";
    try {
      const saved = await this.api.saveProactiveSuggestions(input, controller.signal);
      if (this.disposed) return false;
      this.store.settings = saved;
      this.store.loaded = true;
      return true;
    } catch (error) {
      if (this.disposed) return false;
      // Silently verify server truth on uncertain transport errors before reporting failure.
      if (isUncertainWriteError(error)) {
        try {
          const latest = await this.api.proactiveSuggestions(new AbortController().signal);
          if (!this.disposed) {
            this.store.settings = latest;
            this.store.loaded = true;
            if (!isProactiveSettingsDirty(input, latest)) {
              return true;
            }
          }
        } catch {
          // Fall through to explicit error reporting below.
        }
      }
      this.store.error = errorMessage(error, "save_failed");
      this.store.errorCode = errorReason(error);
      return false;
    }
  }

  async runNow(): Promise<boolean> {
    if (this.disposed || this.store.runningNow) return false;
    const controller = new AbortController();
    this.store.runningNow = true;
    this.store.error = "";
    this.store.errorCode = "";
    try {
      await this.api.runProactiveSuggestionsNow(controller.signal);
      return !this.disposed;
    } catch (error) {
      if (!this.disposed) {
        this.store.error = errorMessage(error, "run_failed");
        this.store.errorCode = errorReason(error);
      }
      return false;
    } finally {
      if (!this.disposed) {
        this.store.runningNow = false;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.activeController?.abort();
    this.activeController = null;
  }
}
