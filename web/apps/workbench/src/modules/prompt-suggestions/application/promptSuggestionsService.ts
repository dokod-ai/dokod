import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import {
  promptSuggestionKey,
  type PromptSuggestionEntry,
  type PromptSuggestionsService as PromptSuggestionsServiceContract,
  type PromptSuggestionsState,
} from "../contract";
import type {
  PromptSuggestionsPort,
  PromptSuggestionsSettings,
} from "../ports/promptSuggestionsPort";

const MAX_CACHED_ENTRIES = 30;

export class PromptSuggestionsService implements PromptSuggestionsServiceContract {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy<{
    loaded: boolean;
    enabled: boolean;
    saving: boolean;
    error: string;
    entries: Record<string, PromptSuggestionEntry>;
  }>({
    loaded: false,
    enabled: true,
    saving: false,
    error: "",
    entries: {},
  });
  readonly store: PromptSuggestionsState = this.state;
  private readonly lifetime = new AbortController();
  private loading: Promise<void> | null = null;
  private version = 0;
  private nextRequestId = 0;
  private readonly activeRequestIds = new Map<string, number>();
  private readonly lruOrder: string[] = [];

  private readonly port: PromptSuggestionsPort;

  constructor(port: PromptSuggestionsPort) {
    this.port = port;
  }

  load(): Promise<void> {
    if (this.lifetime.signal.aborted || this.state.saving) return Promise.resolve();
    this.loading ??= this.read().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  async save(enabled: boolean): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted || this.state.saving) return;
    this.version++;
    this.state.saving = true;
    this.state.error = "";
    try {
      const saved = await this.port.save(enabled, signal);
      if (signal.aborted) return;
      this.apply(saved);
      if (!saved.promptSuggestionsEnabled) {
        this.clearVisibleEntries();
      }
    } catch (error) {
      if (!signal.aborted) {
        this.state.error = errorMessage(error, t("settings.promptSuggestions.saveFailed"));
      }
    } finally {
      this.state.saving = false;
    }
  }

  requestForRun(threadId: string, runId: string): void {
    const signal = this.lifetime.signal;
    if (signal.aborted || !threadId || !runId) return;
    if (!this.state.loaded) {
      void this.load();
      return;
    }
    if (!this.state.enabled) return;

    const key = promptSuggestionKey(threadId, runId);
    const existing = this.state.entries[key];
    if (existing && existing.status !== "idle") {
      this.touchKey(key);
      return;
    }

    const requestId = ++this.nextRequestId;
    this.activeRequestIds.set(key, requestId);
    this.setEntry(key, { status: "pending", text: "" });
    // Switching threads/tabs never aborts an already-issued request so rapid
    // A<->B switches do not re-sample the backend. Only account sign-out aborts.
    void this.port
      .suggestPrompt(threadId, runId, signal)
      .then((reply) => {
        if (signal.aborted || this.activeRequestIds.get(key) !== requestId) return;
        this.activeRequestIds.delete(key);
        const current = this.state.entries[key];
        if (!current || current.status !== "pending") return;
        if (!this.state.enabled) {
          this.setEntry(key, { status: "empty", text: "" });
          return;
        }
        const text = typeof reply?.text === "string" ? reply.text.trim() : "";
        if (text) {
          this.setEntry(key, { status: "resolved", text });
        } else {
          this.setEntry(key, { status: "empty", text: "" });
        }
      })
      .catch(() => {
        if (signal.aborted || this.activeRequestIds.get(key) !== requestId) return;
        this.activeRequestIds.delete(key);
        const current = this.state.entries[key];
        if (current && current.status === "pending") {
          this.setEntry(key, { status: "empty", text: "" });
        }
      });
  }

  dismiss(threadId: string, runId: string): void {
    if (!threadId || !runId) return;
    const key = promptSuggestionKey(threadId, runId);
    this.activeRequestIds.delete(key);
    const current = this.state.entries[key];
    if (current?.status === "dismissed") return;
    this.setEntry(key, { status: "dismissed", text: "" });
  }

  dispose(): void {
    this.activeRequestIds.clear();
    this.lifetime.abort();
  }

  private async read(): Promise<void> {
    const version = this.version;
    try {
      const settings = await this.port.read(this.lifetime.signal);
      if (!this.lifetime.signal.aborted && version === this.version) {
        this.apply(settings);
      }
    } catch (error) {
      if (!this.lifetime.signal.aborted) {
        console.warn("[dokod] Failed to read prompt suggestions setting:", error);
      }
    }
  }

  private apply(settings: PromptSuggestionsSettings): void {
    this.state.loaded = true;
    this.state.enabled = settings.promptSuggestionsEnabled;
  }

  private setEntry(key: string, entry: PromptSuggestionEntry): void {
    this.state.entries[key] = entry;
    this.touchKey(key);
    while (this.lruOrder.length > MAX_CACHED_ENTRIES) {
      const oldest = this.lruOrder.shift();
      if (oldest) {
        delete this.state.entries[oldest];
        this.activeRequestIds.delete(oldest);
      }
    }
  }

  private touchKey(key: string): void {
    const idx = this.lruOrder.indexOf(key);
    if (idx >= 0) this.lruOrder.splice(idx, 1);
    this.lruOrder.push(key);
  }

  private clearVisibleEntries(): void {
    for (const key of Object.keys(this.state.entries)) {
      const entry = this.state.entries[key];
      if (entry && entry.status !== "dismissed") {
        delete this.state.entries[key];
        this.activeRequestIds.delete(key);
        const idx = this.lruOrder.indexOf(key);
        if (idx >= 0) this.lruOrder.splice(idx, 1);
      }
    }
  }
}
