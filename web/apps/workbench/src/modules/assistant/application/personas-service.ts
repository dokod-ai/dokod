import { DokodRequestError, DokodServerError } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import type {
  AssistantPersonasPort,
  AssistantPersonasState,
  SaveCustomPersonaInput,
} from "../ports/personas";

const EMPTY_PERSONAS_STATE: AssistantPersonasState = {
  activePersonaId: "",
  presets: [],
  customPersonas: [],
};

export interface PersonaMutationResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly uncertain?: boolean;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof DokodServerError) {
    if (error.reason === "UNAUTHENTICATED") return t("assistant.errors.unauthenticated");
    if (error.reason === "INVALID_ARGUMENT") return t("assistant.personas.errors.invalidArgument");
    if (error.reason === "NOT_FOUND") return t("assistant.personas.errors.notFound");
  }
  return fallback;
}

export class AssistantPersonasService {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy({
    data: { ...EMPTY_PERSONAS_STATE } as AssistantPersonasState,
    loaded: false,
    loading: false,
    selectingId: "",
    saving: false,
    deletingId: "",
    error: "",
  });
  readonly store = this.state;
  private readonly lifetime = new AbortController();
  private loadPending: Promise<void> | null = null;
  private loadSilent = false;
  private mutationGeneration = 0;
  private localeReads = 0;
  private selectGeneration = 0;
  private writePending: Promise<void> | null = null;

  private readonly api: AssistantPersonasPort;

  constructor(api: AssistantPersonasPort) {
    this.api = api;
  }

  refresh(options?: {
    readonly silent?: boolean;
    readonly load?: Promise<AssistantPersonasState | undefined>;
  }): Promise<void> {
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
    const generation = this.mutationGeneration;
    this.loadSilent = silent;
    this.state.loading = true;
    if (!silent) this.state.error = "";
    const loader = options?.load
      ? options.load.then((snapshot) => snapshot ?? this.api.get(signal))
      : this.api.get(signal);
    this.loadPending = loader
      .then((next) => {
        if (signal.aborted || this.mutationGeneration !== generation) return;
        this.state.data = next;
        this.state.loaded = true;
        this.state.error = "";
      })
      .catch((error: unknown) => {
        if (signal.aborted || this.loadSilent || this.mutationGeneration !== generation) return;
        this.state.error = errorMessage(error, t("assistant.personas.errors.loadFailed"));
      })
      .finally(() => {
        this.state.loading = false;
        this.loadPending = null;
        this.loadSilent = false;
      });
    return this.loadPending;
  }

  /** The account has another language, and the server writes the official personas in it. */
  async localeChanged(): Promise<void> {
    const signal = this.lifetime.signal;
    const read = ++this.localeReads;
    // A read already under way may still answer in the old language.
    await this.loadPending;
    if (signal.aborted || !this.state.loaded || read !== this.localeReads) return;
    try {
      const { presets } = await this.api.get(signal);
      // Only the official texts: a choice or an edit made meanwhile stays as it is.
      if (!signal.aborted && read === this.localeReads) this.state.data = { ...this.state.data, presets };
    } catch {
      // The settings dialog reads them again when it is next opened.
    }
  }

  /**
   * Switches the persona once the server confirms it. Until then `data` keeps the last
   * acknowledged persona, and `selectingId` names the one being applied.
   */
  async select(personaId: string): Promise<PersonaMutationResult> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return { ok: false };
    if (!personaId || this.state.selectingId === personaId) return { ok: false };
    if (!this.state.selectingId && this.state.data.activePersonaId === personaId) {
      return { ok: true };
    }

    const selection = ++this.selectGeneration;
    let uncertain = false;
    this.state.selectingId = personaId;
    this.state.error = "";
    try {
      const saved = await this.write(async () => {
        // A newer switch replaces one that has not been sent yet.
        if (this.selectGeneration !== selection) return undefined;
        try {
          return await this.api.select(personaId, signal);
        } catch (error) {
          if (signal.aborted || !(error instanceof DokodRequestError && error.uncertain)) throw error;
          // The reply was lost, so ask once which persona is saved.
          const current = await this.api.get(signal).catch(() => undefined);
          if (current?.activePersonaId === personaId) return current;
          if (current && !signal.aborted) this.acknowledge(current);
          else uncertain = true;
          throw error;
        }
      });
      if (signal.aborted || !saved) return { ok: false };
      this.acknowledge(saved);
      return { ok: true };
    } catch (error) {
      if (signal.aborted || this.selectGeneration !== selection) return { ok: false };
      return {
        ok: false,
        error: errorMessage(error, t("assistant.personas.errors.selectFailed")),
        ...(uncertain ? { uncertain: true } : {}),
      };
    } finally {
      if (this.selectGeneration === selection) this.state.selectingId = "";
    }
  }

  async saveCustom(input: SaveCustomPersonaInput): Promise<PersonaMutationResult> {
    const signal = this.lifetime.signal;
    if (signal.aborted || this.state.saving) return { ok: false };
    this.state.saving = true;
    this.state.error = "";
    try {
      const saved = await this.write(() =>
        this.api.saveCustom(
          {
            ...(input.id ? { id: input.id.trim() } : {}),
            name: input.name.trim(),
            prompt: input.prompt.replace(/\r\n?/g, "\n").trim(),
          },
          signal,
        ),
      );
      if (signal.aborted) return { ok: false };
      this.acknowledge(saved);
      return { ok: true };
    } catch (error) {
      if (signal.aborted) return { ok: false };
      if (error instanceof DokodRequestError && error.uncertain) {
        void this.refresh({ silent: true });
      }
      const message = errorMessage(error, t("assistant.personas.errors.saveFailed"));
      return { ok: false, error: message };
    } finally {
      this.state.saving = false;
    }
  }

  async deleteCustom(personaId: string): Promise<PersonaMutationResult> {
    const signal = this.lifetime.signal;
    if (signal.aborted || this.state.deletingId) return { ok: false };
    this.state.deletingId = personaId;
    this.state.error = "";
    try {
      const saved = await this.write(() => this.api.deleteCustom(personaId, signal));
      if (signal.aborted) return { ok: false };
      this.acknowledge(saved);
      return { ok: true };
    } catch (error) {
      if (signal.aborted) return { ok: false };
      if (error instanceof DokodRequestError && error.uncertain) {
        void this.refresh({ silent: true });
      }
      const message = errorMessage(error, t("assistant.personas.errors.deleteFailed"));
      this.state.error = message;
      return { ok: false, error: message };
    } finally {
      this.state.deletingId = "";
    }
  }

  /** Takes a server reply as the current state. A read started earlier no longer counts. */
  private acknowledge(next: AssistantPersonasState): void {
    this.mutationGeneration++;
    this.state.data = next;
    this.state.loaded = true;
  }

  /**
   * The server rewrites the whole persona config on every change, so changes are sent one at
   * a time; overlapping requests would overwrite each other.
   */
  private write<T>(run: () => Promise<T>): Promise<T> {
    this.mutationGeneration++;
    const signal = this.lifetime.signal;
    const request = this.writePending
      ? this.writePending.then(() => {
          signal.throwIfAborted();
          return run();
        })
      : run();
    const settled = request.then(
      () => undefined,
      () => undefined,
    );
    this.writePending = settled;
    void settled.then(() => {
      if (this.writePending === settled) this.writePending = null;
    });
    return request;
  }

  dispose(): void {
    this.lifetime.abort();
  }
}
