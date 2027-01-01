import { DokodClientError, DokodServerError, unconfirmedCode, type Thread } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type { AgentWorkbenchService } from "../../agent/contract";
import type {
  AssistantRouterBackup,
  AssistantRouterProfile,
  AssistantRouterProfilePort,
  AssistantRouterProfileState,
  AssistantRouterProfileStatus,
  SaveAssistantRouterProfileInput,
} from "../ports/router-profile";
import { routerBackupComputerId } from "../domain/routerSlotAvailability";

export type AssistantRouterProfilePhase = "idle" | "loading" | "ready" | "error";

export type RouterProfileErrorScope = "primary" | "backup";

/** Shortest spacing between two settings reads that realtime hints asked for. */
export const hintRefreshMinIntervalMs = 1_000;

interface RouterProfileUsageLimits {
  readonly computerId: string;
  /** Present when the backup's hold was read on another computer than the primary's. */
  readonly backupComputerId?: string;
  readonly untilBySource: Readonly<Record<string, number | undefined>>;
}

type RouterProfileExecution = Pick<Thread, "agentComputerId" | "modelSourceId" | "origin" | "latestRunModel">;

export interface AssistantRouterProfileSnapshot {
  readonly profile: AssistantRouterProfile | null;
  readonly profileState: AssistantRouterProfileStatus | null;
  readonly usageLimits: RouterProfileUsageLimits | null;
  readonly phase: AssistantRouterProfilePhase;
  readonly refreshing: boolean;
  readonly saving: boolean;
  readonly error: string;
  readonly errorScope: RouterProfileErrorScope | null;
}

export interface SaveRouterProfileResult {
  readonly ok: boolean;
  readonly superseded?: boolean;
  readonly primarySettingsSaved?: boolean;
  readonly state?: AssistantRouterProfileState;
  readonly error?: string;
}

export interface OptimisticRouterProfilePatch {
  readonly modelSourceId?: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
  readonly speed?: string;
  readonly compactThreshold?: string;
  readonly backup?: AssistantRouterBackup | null;
}

function sameSaveInput(a: SaveAssistantRouterProfileInput, b: SaveAssistantRouterProfileInput): boolean {
  return (
    a.computerId === b.computerId &&
    a.agentKey === b.agentKey &&
    a.modelSourceId === b.modelSourceId &&
    a.model === b.model &&
    (a.reasoningEffort || "") === (b.reasoningEffort || "") &&
    (a.speed || "") === (b.speed || "") &&
    (a.compactThreshold || "0") === (b.compactThreshold || "0") &&
    sameBackup(a.backup ?? null, b.backup ?? null)
  );
}

function sameProfile(a: AssistantRouterProfile | null, b: SaveAssistantRouterProfileInput): boolean {
  return Boolean(a && sameSaveInput(a, b));
}

function primarySettingsChanged(before: AssistantRouterProfile | null, after: AssistantRouterProfile | null): boolean {
  return Boolean(before && after && (
    before.modelSourceId !== after.modelSourceId ||
    before.model !== after.model
  ));
}

function sameBackup(a: AssistantRouterBackup | null, b: AssistantRouterBackup | null): boolean {
  if (!a || !b) return !a && !b;
  return (a.computerId || "") === (b.computerId || "") &&
    a.agentKey === b.agentKey && a.modelSourceId === b.modelSourceId && a.model === b.model &&
    a.reasoningEffort === b.reasoningEffort && a.speed === b.speed;
}

function optimisticErrorScopeFor(
  before: AssistantRouterProfile | null,
  desired: AssistantRouterProfile,
): RouterProfileErrorScope {
  if (
    before &&
    before.computerId === desired.computerId &&
    before.agentKey === desired.agentKey &&
    before.modelSourceId === desired.modelSourceId &&
    before.model === desired.model &&
    (before.reasoningEffort || "") === (desired.reasoningEffort || "") &&
    (before.speed || "") === (desired.speed || "") &&
    (before.compactThreshold || "0") === (desired.compactThreshold || "0") &&
    !sameBackup(before.backup, desired.backup)
  ) {
    return "backup";
  }
  return "primary";
}

/**
 * The backup a save keeps: the given one, else the saved one. A backup on the
 * profile's own model source is dropped, and so is one that stores no computer
 * when the profile it follows changes computer.
 */
function backupFor(input: SaveAssistantRouterProfileInput, saved: AssistantRouterProfile | null): AssistantRouterBackup | null {
  const backup = input.backup === undefined ? saved?.backup ?? null : input.backup;
  if (!backup) return null;
  if (!backup.computerId && saved && saved.computerId !== input.computerId.trim()) return null;
  if (backup.modelSourceId === input.modelSourceId.trim()) return null;
  return backup;
}

function isUncertainFailure(error: unknown): boolean {
  if (error instanceof DokodClientError) {
    return error.uncertain || ["REQUEST_TIMEOUT", "NETWORK_UNCONFIRMED", "INVALID_RESPONSE"].includes(error.kind);
  }
  return error instanceof DokodServerError && (unconfirmedCode(error.reason) || error.uncertain);
}

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof DokodServerError && error.reason === "INVALID_ARGUMENT") {
    return t("assistant.settings.modelConfig.invalidProfile");
  }
  return errorMessage(error, fallback);
}

export class AssistantRouterProfileService {
  declare readonly _serviceBrand: undefined;
  private readonly state = proxy({
    profile: null as AssistantRouterProfile | null,
    profileState: null as AssistantRouterProfileStatus | null,
    usageLimits: null as RouterProfileUsageLimits | null,
    phase: "idle" as AssistantRouterProfilePhase,
    refreshing: false,
    saving: false,
    error: "",
    errorScope: null as RouterProfileErrorScope | null,
  });
  private readonly lifetime = new AbortController();
  private usageExpiryTimer?: ReturnType<typeof setTimeout>;
  /** Incremented only on local writes (save / optimistic apply / rollback) so concurrent reads never cancel each other. */
  private writeVersion = 0;
  private refreshGeneration = 0;
  // Retain the last confirmed pair for rollback, never skipping an unverified write.
  private confirmationStale = false;
  private confirmedProfile: AssistantRouterProfile | null = null;
  private confirmedProfileState: AssistantRouterProfileStatus | null = null;
  private refreshPending: Promise<void> | null = null;
  private refreshSilent = false;
  /** The shown error when a save left it, which the owner's next choice drops; a failed read's stays. */
  private saveError = "";
  private savePending: Promise<SaveRouterProfileResult> | null = null;
  private pendingSaveInput: SaveAssistantRouterProfileInput | null = null;
  private optimisticGeneration = 0;
  private desiredOptimistic: AssistantRouterProfile | null = null;
  private optimisticFlush: Promise<void> | null = null;
  private optimisticWaiters: Array<{
    generation: number;
    resolve: (result: SaveRouterProfileResult) => void;
  }> = [];

  constructor(private readonly api: AssistantRouterProfilePort) {}

  get store(): AssistantRouterProfileSnapshot {
    return this.state;
  }

  captureVersion(): number {
    return this.writeVersion;
  }

  /**
   * Applies the account-level RouterProfile fact carried by an Assistant
   * snapshot (Home / reload / setup) without clobbering active writes, newer
   * local writes, in-flight usage-limit reads, or already-known usage-limit
   * holds for the same computer. Returns false when rejected as stale.
   */
  syncFromAssistant(
    profile: AssistantRouterProfile | null,
    profileState: AssistantRouterProfileStatus,
    capturedWriteVersion?: number,
  ): boolean {
    if (this.lifetime.signal.aborted) return false;
    if (this.savePending || this.optimisticFlush || this.desiredOptimistic) return false;
    if (capturedWriteVersion !== undefined && this.writeVersion !== capturedWriteVersion) return false;
    this.confirmationStale = false;
    this.confirmedProfile = profile;
    this.confirmedProfileState = profileState;
    if (this.state.usageLimits && this.state.usageLimits.computerId !== (profile?.computerId ?? "")) {
      this.updateUsageLimits("", {});
    }
    Object.assign(this.state, {
      profile,
      profileState,
      phase: "ready" as AssistantRouterProfilePhase,
      error: "",
      errorScope: null,
    });
    return true;
  }

  private applyState(
    next: AssistantRouterProfileState,
    explicitStatus?: AssistantRouterProfileStatus,
  ): void {
    this.confirmationStale = false;
    this.confirmedProfile = next.profile;
    const profile = next.profile;
    const nextProfileState: AssistantRouterProfileStatus =
      explicitStatus ??
      next.profileState ??
      (profile ? "configured" : "uninitialized");
    this.confirmedProfileState = nextProfileState;
    const untilBySource: Record<string, number> = {};
    if (profile && next.primaryUsageLimitedUntil) {
      untilBySource[profile.modelSourceId] = Date.parse(next.primaryUsageLimitedUntil);
    }
    if (profile?.backup && next.backupUsageLimitedUntil) {
      untilBySource[profile.backup.modelSourceId] = Date.parse(next.backupUsageLimitedUntil);
    }
    this.updateUsageLimits(profile?.computerId ?? "", untilBySource, profile ? routerBackupComputerId(profile) : "");
    Object.assign(this.state, {
      profile,
      profileState: nextProfileState,
      phase: "ready" as AssistantRouterProfilePhase,
      error: "",
      errorScope: null,
    });
  }

  private updateUsageLimits(
    computerId: string,
    untilBySource: RouterProfileUsageLimits["untilBySource"],
    backupComputerId = computerId,
  ): void {
    clearTimeout(this.usageExpiryTimer);
    const now = Date.now();
    const active = Object.entries(untilBySource).filter(
      (entry): entry is [string, number] => entry[1] !== undefined && entry[1] > now,
    );
    this.state.usageLimits = active.length ? {
      computerId,
      ...(backupComputerId !== computerId ? { backupComputerId } : {}),
      untilBySource: Object.fromEntries(active),
    } : null;
    if (active.length) {
      const earliest = Math.min(...active.map(([, until]) => until));
      this.usageExpiryTimer = setTimeout(
        () => this.updateUsageLimits(computerId, this.state.usageLimits?.untilBySource ?? {}, backupComputerId),
        earliest - now,
      );
    }
  }

  /** Revalidate the settings read while a configuration card is on screen. */
  observeUsageLimits(
    realtime: Pick<AgentWorkbenchService, "onRealtimeHint">,
    executionForThread: (threadId: string) => RouterProfileExecution | undefined,
  ): () => void {
    let active = true;
    let refreshing = false;
    let invalidated = false;
    let lastHintRefreshAt = Number.NEGATIVE_INFINITY;
    const isActive = () => active && !this.lifetime.signal.aborted;
    const drain = async () => {
      refreshing = true;
      try {
        while (invalidated && isActive()) {
          const pending = this.savePending ?? this.optimisticFlush ?? this.refreshPending;
          if (pending) {
            await pending;
            continue;
          }
          // A burst of hints becomes at most one settings read per interval.
          const wait = lastHintRefreshAt + hintRefreshMinIntervalMs - Date.now();
          if (wait > 0) {
            await new Promise(resolve => setTimeout(resolve, wait));
            continue;
          }
          invalidated = false;
          lastHintRefreshAt = Date.now();
          await this.refresh({ silent: true });
        }
      } finally {
        refreshing = false;
      }
    };
    const reread = () => {
      if (!isActive()) return;
      invalidated = true;
      if (!refreshing) void drain();
    };
    const stopUsageHints = realtime.onRealtimeHint("dokod.agent.usage_limits.changed", {
      apply: ({ computerId, agentKey }) => {
        const profile = this.state.profile;
        if (!profile) return;
        if (
          (profile.computerId === computerId && profile.agentKey === agentKey) ||
          (routerBackupComputerId(profile) === computerId && profile.backup?.agentKey === agentKey)
        ) reread();
      },
      reread,
    });
    const stopThreadHints = realtime.onRealtimeHint("dokod.thread.changed", {
      apply: ({ threadId, threadState, currentRunState }) => {
        const profile = this.state.profile;
        if (!profile) return;
        const runsRouter = (computerId?: string) =>
          computerId === profile.computerId || computerId === routerBackupComputerId(profile);
        if (threadState?.origin === "router" && runsRouter(threadState.agentComputerId)) {
          reread();
          return;
        }
        if (currentRunState !== "failed" && currentRunState !== "completed") return;
        const execution = executionForThread(threadId);
        const sourceId = threadState?.latestRunModel?.modelSourceId ||
          execution?.latestRunModel?.modelSourceId || execution?.modelSourceId;
        if (
          (execution?.origin === "router" && runsRouter(execution.agentComputerId)) ||
          (sourceId && (sourceId === profile.modelSourceId || sourceId === profile.backup?.modelSourceId))
        ) reread();
      },
      reread,
    });
    const stopRouterStateHints = realtime.onRealtimeHint("dokod.router.state.changed", {
      apply: ({ resource, routerConversationId }) => {
        if (resource === "current" && !routerConversationId) reread();
      },
      reread,
    });
    return () => {
      active = false;
      stopUsageHints();
      stopThreadHints();
      stopRouterStateHints();
    };
  }

  private async fetchLatest(): Promise<AssistantRouterProfileState | null> {
    try {
      const latest = await this.api.get(this.lifetime.signal);
      if (this.lifetime.signal.aborted) return null;
      this.applyState(latest);
      return latest;
    } catch {
      return null;
    }
  }

  private async fetchLatestForOptimistic(generation: number): Promise<AssistantRouterProfileState | null> {
    try {
      const latest = await this.api.get(this.lifetime.signal);
      if (this.lifetime.signal.aborted) return null;
      this.confirmationStale = false;
      this.confirmedProfile = latest.profile;
      this.confirmedProfileState = latest.profileState ?? (latest.profile ? "configured" : "uninitialized");
      if (generation === this.optimisticGeneration) {
        this.applyState(latest);
      }
      return latest;
    } catch {
      return null;
    }
  }

  refresh(options?: { readonly silent?: boolean; readonly load?: Promise<AssistantRouterProfileState> }): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    if (this.optimisticFlush || this.desiredOptimistic) return Promise.resolve();
    const silent = options?.silent === true;
    if (this.refreshPending && !options?.load) {
      if (!silent) {
        this.refreshSilent = false;
        if (this.state.profile === null) {
          this.state.phase = "loading";
          this.state.error = "";
          this.state.errorScope = null;
        }
      }
      return this.refreshPending;
    }
    const writeVer = this.writeVersion;
    const generation = ++this.refreshGeneration;
    // Never downgrade an existing foreground waiter to silent on replacement.
    this.refreshSilent = this.refreshPending ? (this.refreshSilent && silent) : silent;
    if (this.state.profile !== null) {
      this.state.refreshing = true;
    } else if (!this.refreshSilent) {
      this.state.phase = "loading";
      this.state.refreshing = false;
      this.state.error = "";
      this.state.errorScope = null;
    }
    const run = (options?.load ?? this.api.get(this.lifetime.signal)).then(
      (next) => {
        if (
          !this.lifetime.signal.aborted &&
          this.writeVersion === writeVer &&
          this.refreshGeneration === generation &&
          !this.desiredOptimistic &&
          !this.savePending
        ) {
          this.applyState(next);
        }
      },
      (error) => {
        if (
          !this.lifetime.signal.aborted &&
          this.writeVersion === writeVer &&
          this.refreshGeneration === generation &&
          !this.refreshSilent
        ) {
          const msg = messageOf(error, t("assistant.settings.modelConfig.loadFailed"));
          if (this.state.profile === null) {
            this.state.phase = "error";
          }
          this.state.error = msg;
          this.state.errorScope = "primary";
        }
      },
    ).finally(() => {
      if (this.refreshPending === run) {
        if (!this.lifetime.signal.aborted) this.state.refreshing = false;
        this.refreshPending = null;
        this.refreshSilent = false;
      }
    });
    this.refreshPending = run;
    return run;
  }

  applyOptimistic(patch: OptimisticRouterProfilePatch): Promise<SaveRouterProfileResult> {
    if (this.lifetime.signal.aborted || this.savePending) {
      return Promise.resolve({ ok: false });
    }
    const base = this.desiredOptimistic ?? this.state.profile;
    if (!base) {
      return Promise.resolve({ ok: false });
    }
    if (this.confirmedProfile === null) {
      this.confirmedProfile = this.state.profile;
      this.confirmedProfileState = this.state.profileState;
    }
    const modelSourceId = (patch.modelSourceId ?? base.modelSourceId).trim();
    const model = (patch.model ?? base.model).trim();
    if (!modelSourceId || !model) {
      return Promise.resolve({ ok: true });
    }
    const reasoningEffort =
      patch.reasoningEffort !== undefined ? patch.reasoningEffort.trim() : base.reasoningEffort;
    const speed = patch.speed !== undefined ? patch.speed.trim() : base.speed;
    const compactThreshold =
      patch.compactThreshold !== undefined
        ? patch.compactThreshold.trim() || "0"
        : base.compactThreshold || "0";
    const backup = backupFor(
      {
        computerId: base.computerId,
        agentKey: base.agentKey,
        modelSourceId,
        model,
        backup: patch.backup,
      },
      base,
    );
    const nextProfile: AssistantRouterProfile = {
      computerId: base.computerId,
      agentKey: base.agentKey,
      modelSourceId,
      model,
      reasoningEffort,
      speed,
      compactThreshold,
      backup,
    };

    this.writeVersion += 1;
    this.refreshGeneration += 1;
    const generation = ++this.optimisticGeneration;
    this.desiredOptimistic = nextProfile;
    this.state.profile = nextProfile;
    this.state.profileState = "configured";
    this.state.error = "";
    this.state.errorScope = null;

    const result = new Promise<SaveRouterProfileResult>((resolve) => {
      this.optimisticWaiters.push({ generation, resolve });
    });

    if (!this.optimisticFlush) {
      let run!: Promise<void>;
      run = this.flushOptimistic().finally(() => {
        if (this.optimisticFlush === run) {
          this.optimisticFlush = null;
          this.desiredOptimistic = null;
          this.resolveOptimisticWaiters(this.optimisticGeneration, { ok: true });
        }
      });
      if (this.desiredOptimistic) this.optimisticFlush = run;
    }

    return result;
  }

  private resolveOptimisticWaiters(
    upToGeneration: number,
    result: SaveRouterProfileResult,
  ): void {
    if (!this.optimisticWaiters.length) return;
    const remaining: Array<{
      generation: number;
      resolve: (result: SaveRouterProfileResult) => void;
    }> = [];
    const { primarySettingsSaved, ...resultWithoutSave } = result;
    for (const waiter of this.optimisticWaiters) {
      if (waiter.generation <= upToGeneration) {
        waiter.resolve(primarySettingsSaved && waiter.generation < upToGeneration ? resultWithoutSave : result);
      } else {
        remaining.push(waiter);
      }
    }
    this.optimisticWaiters = remaining;
  }

  private finishOptimisticFlush(generation: number, result: SaveRouterProfileResult): void {
    this.desiredOptimistic = null;
    this.optimisticFlush = null;
    this.resolveOptimisticWaiters(generation, result);
  }

  private async flushOptimistic(): Promise<void> {
    const beforeFlush = this.confirmedProfile;
    let lastSavedProfile: AssistantRouterProfile | null = null;
    while (!this.lifetime.signal.aborted && this.desiredOptimistic) {
      const generation = this.optimisticGeneration;
      const desired = this.desiredOptimistic;
      const normalized: SaveAssistantRouterProfileInput = {
        computerId: desired.computerId,
        agentKey: desired.agentKey,
        modelSourceId: desired.modelSourceId,
        model: desired.model,
        reasoningEffort: desired.reasoningEffort,
        speed: desired.speed,
        compactThreshold: desired.compactThreshold || "0",
        backup: desired.backup,
      };

      if (!this.confirmationStale && this.confirmedProfile && sameProfile(this.confirmedProfile, normalized)) {
        const confirmedState: AssistantRouterProfileState = {
          profile: this.confirmedProfile,
          profileState: this.confirmedProfileState ?? "configured",
        };
        if (generation === this.optimisticGeneration) {
          this.state.profile = this.confirmedProfile;
          this.state.profileState = this.confirmedProfileState ?? "configured";
          this.state.error = "";
          this.state.errorScope = null;
          this.finishOptimisticFlush(generation, {
            ok: true,
            primarySettingsSaved: lastSavedProfile !== null &&
              !primarySettingsChanged(lastSavedProfile, confirmedState.profile) &&
              primarySettingsChanged(beforeFlush, confirmedState.profile),
            state: confirmedState,
          });
          return;
        }
        this.resolveOptimisticWaiters(generation, { ok: true, superseded: true, state: confirmedState });
        continue;
      }

      const beforeWrite = this.confirmedProfile;
      try {
        const next = await this.api.save(normalized, this.lifetime.signal);
        if (this.lifetime.signal.aborted) return;
        lastSavedProfile = next.profile;
        this.confirmationStale = false;
        this.confirmedProfile = next.profile;
        this.confirmedProfileState = "configured";
        if (generation === this.optimisticGeneration) {
          this.writeVersion += 1;
          this.applyState(next, "configured");
          this.finishOptimisticFlush(generation, {
            ok: true,
            primarySettingsSaved: primarySettingsChanged(beforeFlush, next.profile) || primarySettingsChanged(beforeWrite, next.profile),
            state: next,
          });
          return;
        }
        this.resolveOptimisticWaiters(generation, { ok: true, superseded: true, state: next });
      } catch (error) {
        if (this.lifetime.signal.aborted) return;
        if (isUncertainFailure(error)) {
          this.confirmationStale = true;
          const verified = await this.fetchLatestForOptimistic(generation);
          if (this.lifetime.signal.aborted) return;
          const verifiedSave = verified && sameProfile(verified.profile, normalized) ? verified : null;
          if (verifiedSave) lastSavedProfile = verifiedSave.profile;
          if (generation !== this.optimisticGeneration) {
            this.resolveOptimisticWaiters(generation, { ok: true, superseded: true });
            continue;
          }
          if (verifiedSave) {
            this.finishOptimisticFlush(generation, {
              ok: true,
              primarySettingsSaved: primarySettingsChanged(beforeFlush, verifiedSave.profile) ||
                primarySettingsChanged(beforeWrite, verifiedSave.profile),
              state: verifiedSave,
            });
            return;
          }
        }
        const msg = messageOf(error, t("assistant.settings.modelConfig.saveFailed"));
        if (generation === this.optimisticGeneration) {
          this.writeVersion += 1;
          if (this.confirmedProfile) {
            this.state.profile = this.confirmedProfile;
            this.state.profileState = this.confirmedProfileState;
          }
          this.state.error = msg;
          this.state.errorScope = optimisticErrorScopeFor(beforeWrite, desired);
          this.saveError = msg;
          this.finishOptimisticFlush(generation, { ok: false, error: msg });
          return;
        }
        this.resolveOptimisticWaiters(generation, { ok: true, superseded: true });
      }
    }
  }

  /** Drops a failed save's error once the owner gives that choice up or makes another. */
  dismissSaveError(scope: RouterProfileErrorScope): void {
    if (!this.state.error || this.state.error !== this.saveError || this.state.errorScope !== scope) return;
    this.state.error = "";
    this.state.errorScope = null;
    this.saveError = "";
  }

  save(input: SaveAssistantRouterProfileInput): Promise<SaveRouterProfileResult> {
    if (this.lifetime.signal.aborted) return Promise.resolve({ ok: false });
    const normalized: SaveAssistantRouterProfileInput = {
      computerId: input.computerId.trim(),
      agentKey: input.agentKey.trim(),
      modelSourceId: input.modelSourceId.trim(),
      model: input.model.trim(),
      reasoningEffort: input.reasoningEffort?.trim() ?? "",
      speed: input.speed?.trim() ?? "",
      compactThreshold: input.compactThreshold?.trim() || "0",
      backup: backupFor(input, this.state.profile),
    };
    if (this.savePending) {
      if (this.pendingSaveInput && sameSaveInput(this.pendingSaveInput, normalized)) {
        return this.savePending;
      }
      // Serialize distinct saves so a caller targeting computer B never receives A's receipt.
      return this.savePending.then(() => this.save(input));
    }
    this.state.saving = true;
    this.state.error = "";
    this.state.errorScope = null;
    this.writeVersion += 1;
    this.refreshGeneration += 1;
    const pendingOptimistic = this.optimisticFlush;
    if (pendingOptimistic || this.desiredOptimistic) {
      this.desiredOptimistic = null;
      this.optimisticGeneration += 1;
      this.resolveOptimisticWaiters(this.optimisticGeneration, { ok: true, superseded: true });
    }
    const run = (async (): Promise<SaveRouterProfileResult> => {
      if (pendingOptimistic) {
        await pendingOptimistic;
        if (this.lifetime.signal.aborted) return { ok: false };
      }
      try {
        const next = await this.api.save(normalized, this.lifetime.signal);
        if (this.lifetime.signal.aborted) return { ok: false };
        this.writeVersion += 1;
        this.applyState(next, "configured");
        return { ok: true, state: next };
      } catch (error) {
        if (this.lifetime.signal.aborted) return { ok: false };
        if (isUncertainFailure(error)) {
          this.confirmationStale = true;
          const verified = await this.fetchLatest();
          if (this.lifetime.signal.aborted) return { ok: false };
          if (verified && sameProfile(verified.profile, normalized)) {
            this.writeVersion += 1;
            return { ok: true, state: verified };
          }
        }
        const msg = messageOf(error, t("assistant.settings.modelConfig.saveFailed"));
        this.writeVersion += 1;
        this.state.error = msg;
        this.state.errorScope = "primary";
        this.saveError = msg;
        return { ok: false, error: msg };
      }
    })().finally(() => {
      if (this.savePending === run) {
        if (!this.lifetime.signal.aborted) this.state.saving = false;
        this.savePending = null;
        this.pendingSaveInput = null;
      }
    });
    this.savePending = run;
    this.pendingSaveInput = normalized;
    return run;
  }

  dispose(): void {
    this.lifetime.abort();
    clearTimeout(this.usageExpiryTimer);
    this.desiredOptimistic = null;
    this.resolveOptimisticWaiters(this.optimisticGeneration, { ok: false });
  }
}
