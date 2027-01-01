import type { AssistantSettings, DokodClient } from "@dokod/sdk";
import type { IAssistantService } from "../contract";
import { documentKinds } from "../domain/documents";
import type { AssistantAgentPreferenceService } from "./agent-preference-service";
import type { AssistantDocumentsService } from "./documents-service";
import type { AssistantPersonasService } from "./personas-service";
import type { AssistantRouterProfileService } from "./router-profile-service";
import type { AssistantTimeZoneService } from "./time-zone-service";
import type { ComputerPreferenceService } from "./computer-preference-service";

export const ASSISTANT_SETTINGS_FRESHNESS_MS = 5_000;

export interface AssistantSettingsTargets {
  readonly routerProfile: Pick<AssistantRouterProfileService, "store" | "refresh">;
  readonly computerPreference: Pick<ComputerPreferenceService, "store" | "refresh">;
  readonly agentPreference: Pick<AssistantAgentPreferenceService, "store" | "refresh">;
  readonly timeZone: Pick<AssistantTimeZoneService, "store" | "preload">;
  readonly personas?: Pick<AssistantPersonasService, "store" | "refresh">;
  readonly documents: Pick<AssistantDocumentsService, "store" | "refresh" | "lastRefreshedAt">;
}

function derive<T>(
  request: Promise<AssistantSettings>,
  select: (settings: AssistantSettings) => T,
): Promise<T> {
  const projected = request.then(select);
  void projected.catch(() => undefined);
  return projected;
}

/**
 * Coordinates read-only Assistant settings preloading and dialog refresh via
 * two domain-aligned snapshot calls: `GET /v1/assistant/settings` (4 configs)
 * and `GET /v1/memories/file?...&includeManifest=true` (core docs + file list).
 * Strictly metadata-only: never wakes any sandbox.
 */
export class AssistantSettingsService {
  declare readonly _serviceBrand: undefined;
  private readonly lifetime = new AbortController();
  private settingsPending: Promise<void> | null = null;
  private settingsRequest: Promise<AssistantSettings> | null = null;
  private lastSettingsLoadedAt = 0;

  constructor(
    private readonly api: Pick<DokodClient["assistant"], "settings">,
    private readonly targets: AssistantSettingsTargets,
    private readonly now: () => number = Date.now,
  ) {}

  private get hasAllSettings(): boolean {
    const { routerProfile, computerPreference, agentPreference, timeZone, personas } = this.targets;
    return Boolean(
      routerProfile.store.phase === "ready" &&
        computerPreference.store.saved &&
        agentPreference.store.loaded &&
        timeZone.store.settings &&
        (!personas || personas.store.loaded),
    );
  }

  private get hasMemorySnapshot(): boolean {
    const { documents } = this.targets;
    return (
      documentKinds.some((kind) => documents.store.drafts[kind].base !== null) &&
      documents.store.memoryFilesLoaded
    );
  }

  private isFresh(loadedAt: number): boolean {
    return loadedAt > 0 && this.now() - loadedAt < ASSISTANT_SETTINGS_FRESHNESS_MS;
  }

  /** Silent hover/focus/pointerdown warmup (no-op once already loaded). */
  preload(assistant?: Pick<IAssistantService, "store" | "preloadBindings">): void {
    this.load(true, assistant);
  }

  /** Cold-open load; upgrades any in-flight silent preload so failures surface. */
  loadOnOpen(assistant?: Pick<IAssistantService, "store" | "preloadBindings">): void {
    this.load(false, assistant);
  }

  private load(
    silent: boolean,
    assistant?: Pick<IAssistantService, "store" | "preloadBindings">,
  ): void {
    if (this.lifetime.signal.aborted) return;
    if (!this.hasAllSettings) void this.refreshSettings(silent);
    if (!this.hasMemorySnapshot) void this.targets.documents.refresh({ silent });
    if (assistant && !assistant.store.agent && assistant.store.phase !== "signed_out") {
      void assistant.preloadBindings();
    }
  }

  /** Deferred background refresh after entrance animation settles; skips fresh data. */
  revalidateIfStale(assistant?: Pick<IAssistantService, "refreshBindings">): void {
    if (this.lifetime.signal.aborted) return;
    if (!this.isFresh(this.lastSettingsLoadedAt) && !this.settingsPending) {
      void this.refreshSettings(true);
      if (assistant) void assistant.refreshBindings();
    }
    const { documents } = this.targets;
    if (!this.isFresh(documents.lastRefreshedAt) && !documents.store.loading) {
      void documents.refresh({ silent: true });
    }
  }

  private fanOut(request: Promise<AssistantSettings>, silent: boolean): Promise<unknown> {
    const { routerProfile, computerPreference, agentPreference, timeZone, personas } = this.targets;
    const tasks: Promise<unknown>[] = [
      routerProfile.refresh({ silent, load: derive(request, (r) => r.routerProfile) }),
      computerPreference.refresh({ silent, load: derive(request, (r) => r.computerPreference) }),
      agentPreference.refresh({ silent, load: derive(request, (r) => r.agentPreference) }),
      timeZone.preload(derive(request, (r) => r.timeZone)),
    ];
    if (personas) {
      tasks.push(personas.refresh({ silent, load: derive(request, (r) => r.personas) }));
    }
    return Promise.all(tasks);
  }

  private refreshSettings(silent: boolean): Promise<void> {
    const signal = this.lifetime.signal;
    if (signal.aborted) return Promise.resolve();
    if (this.settingsPending && this.settingsRequest) {
      if (!silent) void this.fanOut(this.settingsRequest, false);
      return this.settingsPending;
    }
    const request = this.api.settings(signal);
    const recordLoaded = request.then(
      () => {
        if (!signal.aborted) this.lastSettingsLoadedAt = this.now();
      },
      () => undefined,
    );
    this.settingsRequest = request;
    const run = Promise.all([recordLoaded, this.fanOut(request, silent)])
      .then(() => undefined)
      .finally(() => {
        if (this.settingsPending === run) {
          this.settingsPending = null;
          this.settingsRequest = null;
        }
      });
    this.settingsPending = run;
    return run;
  }

  dispose(): void {
    this.lifetime.abort();
  }
}
