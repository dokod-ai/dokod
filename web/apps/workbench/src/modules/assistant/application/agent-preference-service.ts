import { DokodRequestError, DokodServerError } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type {
  AssistantAgentPreference,
  AssistantAgentPreferencePort,
} from "../ports/agent-preference";

type SavedAgentPreference = Pick<AssistantAgentPreference, "note" | "usageLimitRelayPolicy">;

const EMPTY_PREFERENCE: AssistantAgentPreference = {
  note: "",
  usageLimitRelayPolicy: "ask",
  resolved: null,
};

function samePreference(a: SavedAgentPreference, b: SavedAgentPreference): boolean {
  return a.note === b.note && a.usageLimitRelayPolicy === b.usageLimitRelayPolicy;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof DokodServerError) {
    if (error.reason === "UNAUTHENTICATED") return t("assistant.errors.unauthenticated");
    if (error.reason === "INVALID_ARGUMENT") return t("assistant.taskPreference.errors.invalidArgument");
  }
  return fallback;
}

export class AssistantAgentPreferenceService {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy({
    preference: { ...EMPTY_PREFERENCE } as AssistantAgentPreference,
    loaded: false,
    loading: false,
    saving: false,
    error: "",
  });
  readonly store = this.state;
  private readonly lifetime = new AbortController();
  private loadPending: Promise<void> | null = null;
  private loadSilent = false;
  private savePending: Promise<boolean> | null = null;
  private saveGeneration = 0;

  constructor(private readonly api: AssistantAgentPreferencePort) {}

  refresh(options?: { readonly silent?: boolean; readonly load?: Promise<AssistantAgentPreference> }): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return Promise.resolve();
    const silent = options?.silent === true;
    if (this.loadPending) {
      if (!silent) {
        this.loadSilent = false;
        this.state.error = "";
      }
      return this.loadPending;
    }
    const generation = this.saveGeneration;
    this.loadSilent = silent;
    this.state.loading = true;
    if (!silent) this.state.error = "";
    this.loadPending = (options?.load ?? this.api.get(signal))
      .then((pref) => {
        if (signal.aborted || this.savePending || this.saveGeneration !== generation) return;
        this.state.preference = pref;
        this.state.loaded = true;
        this.state.error = "";
      })
      .catch((error: unknown) => {
        if (signal.aborted || this.loadSilent || this.saveGeneration !== generation) return;
        this.state.error = errorMessage(error, t("assistant.taskPreference.errors.loadFailed"));
      })
      .finally(() => {
        this.state.loading = false;
        this.loadPending = null;
        this.loadSilent = false;
      });
    return this.loadPending;
  }

  save(input: Partial<SavedAgentPreference>): Promise<boolean> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return Promise.resolve(false);
    if (this.savePending) return this.savePending;
    this.saveGeneration += 1;
    const normalized: SavedAgentPreference = {
      note: (input.note ?? this.state.preference.note).replace(/\r\n/g, "\n"),
      usageLimitRelayPolicy:
        input.usageLimitRelayPolicy ?? this.state.preference.usageLimitRelayPolicy,
    };
    this.state.saving = true;
    this.state.error = "";
    this.savePending = (async () => {
      try {
        const saved = await this.api.save(normalized, signal);
        if (signal.aborted) return false;
        this.state.preference = saved;
        this.state.loaded = true;
        return true;
      } catch (error) {
        if (signal.aborted) return false;
        if (error instanceof DokodRequestError && !error.uncertain) {
          this.state.error = errorMessage(error, t("assistant.taskPreference.errors.saveFailed"));
          return false;
        }
        try {
          const latest = await this.api.get(signal);
          if (signal.aborted) return false;
          this.state.preference = latest;
          this.state.loaded = true;
          if (samePreference(latest, normalized)) {
            return true;
          }
        } catch {
          // Fall through to definite save failure below.
        }
        this.state.error = errorMessage(error, t("assistant.taskPreference.errors.saveFailed"));
        return false;
      } finally {
        this.state.saving = false;
        this.savePending = null;
      }
    })();
    return this.savePending;
  }

  dispose(): void {
    this.lifetime.abort();
  }
}
