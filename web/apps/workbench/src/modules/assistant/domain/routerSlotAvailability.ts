import { retainedTargetUnavailable } from "./setup";

export type RouterSlotAvailability = "available" | "usage_limited" | "unavailable" | "unconfigured";

export type RouterSlotKind = "primary" | "backup";

export type RouterSlotHeaderStatusTone = "red" | "blue" | "amber";

export type RouterSlotHeaderStatusLabelKey =
  | "assistant.settings.modelConfig.statusError"
  | "assistant.settings.modelConfig.statusSaving"
  | "assistant.settings.modelConfig.statusUsageLimited"
  | "assistant.settings.modelConfig.primaryUnavailable"
  | "assistant.settings.modelConfig.backupUnavailable";

export interface RouterSlotHeaderStatus {
  readonly tone: RouterSlotHeaderStatusTone;
  readonly pulse: boolean;
  readonly labelKey: RouterSlotHeaderStatusLabelKey;
}

export interface BackupAgentDraftState {
  /** The saved backup's computer; the primary computer without a saved backup. */
  readonly computerId: string;
  readonly savedAgentKey: string;
  readonly draftComputerId: string;
  readonly draftAgentKey: string;
}

export interface BackupCatalogRequestState {
  readonly computerId: string;
  readonly agentKey: string;
  readonly pending: boolean;
}

export interface RouterSlotTarget {
  readonly computerId: string;
  readonly agentKey: string;
  readonly modelSourceId: string;
  readonly model: string;
}

export interface RouterSlotComputerSnapshot {
  readonly computerId: string;
  readonly status: string;
  readonly startupErrorCode?: string;
}

export interface RouterSlotSourceSummary {
  readonly modelSourceId: string;
  readonly kind?: string;
}

export interface RouterSlotModelCatalogSnapshot {
  readonly refreshing?: boolean;
  readonly errorCode?: string;
  readonly models?: readonly { readonly id: string }[];
  readonly phase: "loading" | "ready" | "error";
  readonly error: string;
}

export interface RouterSlotAgentSnapshot {
  readonly availability: { readonly status: "available" | "unavailable" };
  readonly accountStatus: "unknown" | "signed_in" | "signed_out";
  readonly sourceSummary: readonly RouterSlotSourceSummary[];
  readonly sources?: {
    readonly phase: "idle" | "loading" | "ready" | "error";
    readonly sources: readonly {
      readonly modelSourceId: string;
      readonly agentKey?: string;
      readonly kind?: string;
    }[];
    readonly modelCatalogs: Readonly<Record<string, RouterSlotModelCatalogSnapshot | undefined>>;
  };
}

export interface EvaluateRouterSlotAvailabilityInput {
  readonly target: RouterSlotTarget | null;
  readonly directoryReady: boolean;
  readonly computer: RouterSlotComputerSnapshot | null;
  readonly agent: RouterSlotAgentSnapshot | null;
  readonly usageLimited?: boolean;
  /** Primary slot only: assistant setup state reported by Server (e.g. retained_target_unavailable). */
  readonly setupState?: string;
  /** Backup slot only: primary model source ID; backup cannot share the primary's model source. */
  readonly conflictModelSourceId?: string;
}

const UNAVAILABLE_COMPUTER_STATUSES = new Set(["deleted", "failed", "error"]);
/** Startup failures another start does not get past. */
const LASTING_STARTUP_ERRORS = new Set(["START_COMPUTER_LOST", "START_REGION_NO_CAPACITY", "START_UNSUPPORTED"]);

/**
 * Whether a send can run on this computer, waking it if needed. Any other
 * startup failure (interrupted, timed out) is over: the next wake starts the
 * computer again, and a send is what wakes it, so refusing the send would leave
 * the computer unusable for good.
 */
export function isComputerUsable(computer: RouterSlotComputerSnapshot): boolean {
  return (
    !UNAVAILABLE_COMPUTER_STATUSES.has(computer.status) &&
    !LASTING_STARTUP_ERRORS.has(computer.startupErrorCode ?? "")
  );
}

/**
 * Whether a model list proves the model unusable. Sending never needs the list,
 * so one that could not be read proves nothing unless the source refused its
 * credentials. API sources also accept typed model IDs because relays may return
 * an incomplete list; official sources offer only listed models.
 */
export function catalogRulesOutModel(
  catalog: RouterSlotModelCatalogSnapshot | undefined,
  sourceKind: string | undefined,
  model: string,
): boolean {
  if (catalog?.phase === "error") return catalog.errorCode === "MODEL_SOURCE_CREDENTIALS_REJECTED";
  return (
    sourceKind === "official_subscription" &&
    catalog?.phase === "ready" &&
    Boolean(catalog.models) &&
    !catalog.models?.some((item) => item.id === model)
  );
}

/**
 * Evaluates whether a saved primary or backup Router configuration slot is
 * currently usable, using only zero-wake directory/store snapshots.
 */
export function evaluateRouterSlotAvailability({
  target,
  directoryReady,
  computer,
  agent,
  usageLimited,
  setupState,
  conflictModelSourceId,
}: EvaluateRouterSlotAvailabilityInput): RouterSlotAvailability {
  if (!target || !target.computerId || !target.agentKey || !target.modelSourceId || !target.model) {
    return "unconfigured";
  }

  if (usageLimited) return "usage_limited";

  if (setupState === retainedTargetUnavailable) {
    return "unavailable";
  }

  if (conflictModelSourceId && target.modelSourceId === conflictModelSourceId) {
    return "unavailable";
  }

  if (computer) {
    if (!isComputerUsable(computer)) {
      return "unavailable";
    }
  } else if (directoryReady) {
    return "unavailable";
  }

  if (!agent) {
    return directoryReady ? "unavailable" : "available";
  }

  if (agent.availability.status !== "available") {
    return "unavailable";
  }

  const sources = agent.sources;
  if (sources) {
    const sourceKind = [...sources.sources, ...agent.sourceSummary].find(
      (item) => item.modelSourceId === target.modelSourceId,
    )?.kind;
    if (catalogRulesOutModel(sources.modelCatalogs[target.modelSourceId], sourceKind, target.model)) {
      return "unavailable";
    }

    if (sources.phase === "ready") {
      const boundSource = sources.sources.find(
        (item) =>
          item.modelSourceId === target.modelSourceId &&
          (!item.agentKey || item.agentKey === target.agentKey),
      );
      if (!boundSource) {
        return "unavailable";
      }
      if (
        boundSource.kind === "official_subscription" &&
        agent.accountStatus === "signed_out"
      ) {
        return "unavailable";
      }
      return "available";
    }
  }

  if (directoryReady) {
    const summary = agent.sourceSummary.find(
      (item) => item.modelSourceId === target.modelSourceId,
    );
    if (!summary) {
      return "unavailable";
    }
    if (
      summary.kind === "official_subscription" &&
      agent.accountStatus === "signed_out"
    ) {
      return "unavailable";
    }
  }

  return "available";
}

/**
 * Resolves the header status indicator for a Primary or Backup Router slot.
 * Healthy (`available`), unconfigured, uncommitted target-switching, and
 * superseded backup states return `null` so headers stay quiet unless an
 * exception, active save, quota pause, or unavailable target needs attention.
 */
export function resolveRouterSlotHeaderStatus(input: {
  readonly slot: RouterSlotKind;
  readonly availability: RouterSlotAvailability;
  readonly hasError?: boolean;
  readonly saving?: boolean;
  readonly switchingTarget?: boolean;
  readonly supersededByPrimary?: boolean;
}): RouterSlotHeaderStatus | null {
  if (input.hasError) {
    return {
      tone: "red",
      pulse: false,
      labelKey: "assistant.settings.modelConfig.statusError",
    };
  }
  if (input.saving) {
    return {
      tone: "blue",
      pulse: true,
      labelKey: "assistant.settings.modelConfig.statusSaving",
    };
  }
  if (input.switchingTarget || input.supersededByPrimary) {
    return null;
  }
  if (input.availability === "usage_limited") {
    return {
      tone: "amber",
      pulse: false,
      labelKey: "assistant.settings.modelConfig.statusUsageLimited",
    };
  }
  if (input.availability === "unavailable") {
    return {
      tone: "amber",
      pulse: false,
      labelKey:
        input.slot === "primary"
          ? "assistant.settings.modelConfig.primaryUnavailable"
          : "assistant.settings.modelConfig.backupUnavailable",
    };
  }
  return null;
}

/** The computer the backup runs on: its own, or the primary's when it stores none. */
export function routerBackupComputerId(profile: {
  readonly computerId: string;
  readonly backup?: { readonly computerId?: string } | null;
}): string {
  return profile.backup?.computerId || profile.computerId;
}

/**
 * Returns true when an uncommitted Primary Agent/computer switch will clear the
 * Backup Agent once saved: Primary adopts the Backup's own model source, or
 * changes computer while the Backup stores none of its own.
 */
export function isBackupSupersededByPrimaryDraft(input: {
  readonly savedComputerId: string;
  /** The computer stored with the backup; empty when it follows the primary's. */
  readonly savedBackupComputerId?: string;
  readonly savedBackupModelSourceId: string;
  readonly switchingTarget: boolean;
  readonly activeComputerId: string;
  readonly activeModelSourceId: string;
}): boolean {
  if (!input.switchingTarget) return false;
  if (
    !input.savedBackupComputerId &&
    input.activeComputerId &&
    input.activeComputerId !== input.savedComputerId
  ) {
    return true;
  }
  return Boolean(
    input.savedBackupModelSourceId &&
      input.activeModelSourceId &&
      input.activeModelSourceId === input.savedBackupModelSourceId,
  );
}

/**
 * Reconciles local backup Agent draft selection when the saved backup's computer
 * or Agent changes, which discards an unsaved pick.
 */
export function reconcileBackupAgentDraft(
  prev: BackupAgentDraftState,
  nextSaved: { readonly computerId: string; readonly backupAgentKey: string },
): BackupAgentDraftState {
  if (
    prev.computerId !== nextSaved.computerId ||
    prev.savedAgentKey !== nextSaved.backupAgentKey
  ) {
    return {
      computerId: nextSaved.computerId,
      savedAgentKey: nextSaved.backupAgentKey,
      draftComputerId: nextSaved.computerId,
      draftAgentKey: nextSaved.backupAgentKey,
    };
  }
  return prev;
}

/**
 * Reconciles a deferred backup catalog load request when the computer or selected
 * backup Agent changes. Switching computer or Agent discards any stale pending
 * request from the previous target.
 */
export function reconcileBackupCatalogRequest(
  prev: BackupCatalogRequestState,
  target: { readonly computerId: string; readonly agentKey: string },
): BackupCatalogRequestState {
  if (prev.computerId !== target.computerId || prev.agentKey !== target.agentKey) {
    return {
      computerId: target.computerId,
      agentKey: target.agentKey,
      pending: false,
    };
  }
  return prev;
}

/**
 * Evaluates whether a deferred backup catalog request (opened before the
 * Agent directory produced a ManagedAgent handle) should replay now, and
 * whether backup pickers should show a loading state while waiting.
 */
export function evaluateBackupCatalogLoadState(input: {
  readonly pending: boolean;
  readonly hasManaged: boolean;
  readonly directoryLoading: boolean;
  readonly catalogBusy: boolean;
}): {
  readonly shouldReplayLoad: boolean;
  readonly loading: boolean;
} {
  const waitingForManaged = input.pending && !input.hasManaged && input.directoryLoading;
  const shouldReplayLoad = input.pending && input.hasManaged;
  return {
    shouldReplayLoad,
    loading: input.catalogBusy || waitingForManaged || shouldReplayLoad,
  };
}

/** The Router Thread's execution: its Agent computer, Agent, source and model. */
export interface RouterThreadExecution {
  readonly agentComputerId: string;
  readonly agentKey: string;
  readonly modelSourceId: string;
  readonly model: string;
}

/** A Router stays on the backup target when its reasoning effort is adjusted. */
export function routerUsesBackup(thread: RouterThreadExecution, computerId: string, backup: Omit<RouterSlotTarget, "computerId">): boolean {
  return thread.agentComputerId === computerId && thread.agentKey === backup.agentKey &&
    thread.modelSourceId === backup.modelSourceId && thread.model === backup.model;
}
