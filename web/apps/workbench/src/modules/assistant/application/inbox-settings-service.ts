import {
  DokodRequestError, MEMORY_USER_DENOISE_PATH,
  type InboxClient, type InboxConnectorKind, type InboxDenoiseStrength,
  type InboxSettings, type InboxSettingsInput, type MemoryClient,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type { InboxService } from "./inbox-service";

function cloneSettings(settings: InboxSettings): InboxSettings {
  return {
    ...settings,
    connectedConnectors: [...settings.connectedConnectors],
    excludedConnectors: [...settings.excludedConnectors],
  };
}

function sameExcluded(a: readonly InboxConnectorKind[], b: readonly InboxConnectorKind[]): boolean {
  return a.length === b.length && a.every(kind => b.includes(kind));
}

export class InboxSettingsService {
  declare readonly _serviceBrand: undefined;
  readonly store = proxy({
    saved: null as InboxSettings | null,
    loading: false,
    saving: false,
    error: "",
    rules: null as { content: string; sha256: string } | null,
    rulesLoading: false,
    rulesError: "",
  });

  private readonly lifetime = new AbortController();
  private committed: InboxSettings | null = null;
  private pendingInput: InboxSettingsInput | null = null;
  private loadInFlight = false;
  private rulesLoadInFlight = false;
  private flushInFlight = false;
  private saveVersion = 0;

  constructor(
    private readonly client: InboxClient,
    private readonly memory: MemoryClient,
    private readonly inbox: InboxService,
  ) {}

  async load(): Promise<void> {
    const { signal } = this.lifetime;
    if (this.loadInFlight || this.flushInFlight) return;
    this.loadInFlight = true;
    const isInitialLoad = this.store.saved === null;
    if (isInitialLoad) this.store.loading = true;
    this.store.error = "";
    const versionAtStart = this.saveVersion;
    try {
      const value = await this.client.getSettings(signal);
      if (!signal.aborted && this.saveVersion === versionAtStart) {
        this.committed = cloneSettings(value);
        this.store.saved = value;
      }
    } catch (error) {
      if (!signal.aborted) this.store.error = errorMessage(error, t("assistant.inboxDenoise.loadFailed"));
    } finally {
      this.loadInFlight = false;
      if (!signal.aborted && isInitialLoad) this.store.loading = false;
    }
  }

  setEnabled(denoiseEnabled: boolean): void {
    const current = this.store.saved;
    if (!current || current.denoiseEnabled === denoiseEnabled) return;
    this.enqueueOptimisticSave({
      denoiseEnabled,
      denoiseStrength: current.denoiseStrength,
      excludedConnectors: [...current.excludedConnectors],
    });
  }

  setStrength(denoiseStrength: InboxDenoiseStrength): void {
    const current = this.store.saved;
    if (!current || current.denoiseStrength === denoiseStrength) return;
    this.enqueueOptimisticSave({
      denoiseEnabled: current.denoiseEnabled,
      denoiseStrength,
      excludedConnectors: [...current.excludedConnectors],
    });
  }

  setConnectorIncluded(kind: InboxConnectorKind, included: boolean): void {
    const current = this.store.saved;
    if (!current) return;
    const excludedConnectors = current.excludedConnectors.filter(value => value !== kind);
    if (!included) excludedConnectors.push(kind);
    if (sameExcluded(current.excludedConnectors, excludedConnectors)) return;
    this.enqueueOptimisticSave({
      denoiseEnabled: current.denoiseEnabled,
      denoiseStrength: current.denoiseStrength,
      excludedConnectors,
    });
  }

  private enqueueOptimisticSave(next: InboxSettingsInput): void {
    const current = this.store.saved;
    if (!current) return;
    if (!this.committed) {
      this.committed = cloneSettings(current);
    }
    this.saveVersion += 1;
    this.store.error = "";
    this.store.saved = {
      ...current,
      denoiseEnabled: next.denoiseEnabled,
      denoiseStrength: next.denoiseStrength,
      excludedConnectors: [...next.excludedConnectors],
    };
    this.pendingInput = {
      denoiseEnabled: next.denoiseEnabled,
      denoiseStrength: next.denoiseStrength,
      excludedConnectors: [...next.excludedConnectors],
    };
    if (!this.flushInFlight) {
      void this.flushSaves();
    }
  }

  private async flushSaves(): Promise<void> {
    const { signal } = this.lifetime;
    if (this.flushInFlight) return;
    this.flushInFlight = true;
    this.store.saving = true;
    try {
      while (this.pendingInput && !signal.aborted) {
        const input = this.pendingInput;
        this.pendingInput = null;
        const versionSent = this.saveVersion;
        try {
          const confirmed = await this.client.saveSettings(input, signal);
          if (signal.aborted) return;
          this.committed = cloneSettings(confirmed);
          if (this.saveVersion === versionSent) {
            this.store.saved = confirmed;
          }
          void this.inbox.reloadSilent();
        } catch (error) {
          if (signal.aborted) return;
          let resolved = false;
          if (error instanceof DokodRequestError && error.uncertain) {
            try {
              const latest = await this.client.getSettings(signal);
              if (signal.aborted) return;
              this.committed = cloneSettings(latest);
              if (this.saveVersion === versionSent) {
                this.store.saved = latest;
              }
              void this.inbox.reloadSilent();
              if (
                latest.denoiseEnabled === input.denoiseEnabled &&
                latest.denoiseStrength === input.denoiseStrength &&
                sameExcluded(latest.excludedConnectors, input.excludedConnectors)
              ) {
                resolved = true;
              }
            } catch {
              if (signal.aborted) return;
            }
          }
          if (!resolved && this.saveVersion === versionSent) {
            if (this.committed) {
              this.store.saved = cloneSettings(this.committed);
            }
            this.store.error = errorMessage(error, t("assistant.inboxDenoise.saveFailed"));
          }
        }
      }
    } finally {
      this.flushInFlight = false;
      if (!signal.aborted) this.store.saving = false;
    }
  }

  private async readRules(signal: AbortSignal) {
    const { files } = await this.memory.readFiles([MEMORY_USER_DENOISE_PATH], signal);
    const [file] = files;
    return { content: file?.content ?? "", sha256: file?.sha256 ?? "" };
  }

  async loadRules(): Promise<void> {
    const { signal } = this.lifetime;
    if (this.rulesLoadInFlight) return;
    this.rulesLoadInFlight = true;
    const isInitialLoad = this.store.rules === null;
    if (isInitialLoad) this.store.rulesLoading = true;
    this.store.rulesError = "";
    try {
      const file = await this.readRules(signal);
      if (signal.aborted) return;
      this.store.rules = file;
    } catch (error) {
      if (!signal.aborted) this.store.rulesError = errorMessage(error, t("assistant.inboxDenoise.loadRulesFailed"));
    } finally {
      this.rulesLoadInFlight = false;
      if (!signal.aborted && isInitialLoad) this.store.rulesLoading = false;
    }
  }

  get hasUnsavedRules(): boolean {
    return false;
  }

  /** Triggers a silent light refresh so Inbox detects the updated denoise_rules_digest and rescores items. */
  triggerDenoiseRescore(): void {
    if (this.lifetime.signal.aborted) return;
    void this.client
      .refresh("auto", this.lifetime.signal)
      .then(() => {
        if (!this.lifetime.signal.aborted) {
          void this.inbox.reloadSilent();
        }
      })
      .catch(() => undefined);
  }

  dispose(): void {
    this.lifetime.abort();
  }
}
