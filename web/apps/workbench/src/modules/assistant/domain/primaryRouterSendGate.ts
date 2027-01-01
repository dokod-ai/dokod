import type {
  Assistant,
  AssistantRouterProfile,
  AssistantRouterProfileStatus,
} from "../contract";
import {
  evaluateRouterSlotAvailability,
  isComputerUsable,
  routerBackupComputerId,
  type RouterSlotAgentSnapshot,
  type RouterSlotComputerSnapshot,
  type RouterSlotTarget,
} from "./routerSlotAvailability";
import { retainedTargetUnavailable, setupBlocker } from "./setup";

export type PrimaryRouterBlockReason = "needs_auth" | "unconfigured" | "unavailable";

export interface PrimaryRouterFocusTarget {
  readonly computerId: string;
  readonly agentKey: string;
}

export interface PrimaryRouterSendBlock {
  readonly reason: PrimaryRouterBlockReason;
  readonly focusTarget: PrimaryRouterFocusTarget | null;
  readonly hasReadyAgent: boolean;
}

export interface PrimaryRouterGuidanceTurn {
  readonly id: string;
  readonly userText: string;
  readonly attachmentNames: readonly string[];
  readonly reason: PrimaryRouterBlockReason;
  readonly createdAtMs: number;
}

export interface PrimaryRouterGuidanceConversation {
  readonly scopeKey: string;
  readonly turns: readonly PrimaryRouterGuidanceTurn[];
}

export interface PrimaryRouterManagedAgentSnapshot {
  readonly management: {
    readonly state: string;
    readonly account: "unknown" | "signed_in" | "signed_out";
  };
  readonly availability: {
    readonly status: "available" | "unavailable";
  };
  readonly sourceSummary: readonly {
    readonly modelSourceId: string;
    readonly kind?: string;
  }[];
}

export interface EvaluatePrimaryRouterSendBlockInput {
  readonly directoryReady: boolean;
  readonly installation: "unknown" | "empty" | "installing" | "installed";
  readonly computers: readonly RouterSlotComputerSnapshot[];
  readonly agentsByComputer: Readonly<
    Record<string, Readonly<Record<string, PrimaryRouterManagedAgentSnapshot>> | undefined>
  >;
  readonly agentState: Pick<
    Assistant,
    "mainRouterConversationId" | "setupState" | "setupAvailable" | "routers" | "routerProfile" | "routerProfileState"
  > | null;
  readonly target: RouterSlotTarget | null;
  readonly isInitialDraft?: boolean;
  readonly hasSavedRouterProfile?: boolean;
  readonly savedRouterProfile?: RouterSlotTarget | null;
  readonly routerProfileReady?: boolean;
  readonly routerProfileState?: AssistantRouterProfileStatus | null;
  readonly primarySources?: RouterSlotAgentSnapshot["sources"];
  readonly primaryAccountStatus?: "unknown" | "signed_in" | "signed_out";
  readonly backupAvailable?: boolean;
}

export interface RouterProfileBackupSnapshot {
  readonly computerId: string;
  readonly modelSourceId: string;
  readonly backup?: {
    /** Empty when the backup runs on the profile's computer. */
    readonly computerId?: string;
    readonly agentKey: string;
    readonly modelSourceId: string;
    readonly model: string;
  } | null;
}

const MAX_GUIDANCE_TURNS = 3;

function agentHasUsableModelSource(
  agent: PrimaryRouterManagedAgentSnapshot,
): boolean {
  if (agent.management.state !== "installed") return false;
  if (agent.availability.status !== "available") return false;
  if (agent.management.account === "signed_in") return true;
  if (agent.sourceSummary.some((source) => source.kind === "api")) return true;
  if (
    agent.management.account !== "signed_out" &&
    agent.sourceSummary.some((source) => source.kind === "official_subscription")
  ) {
    return true;
  }
  return false;
}

export function hasAnyUsableInstalledAgent(
  computers: readonly RouterSlotComputerSnapshot[],
  agentsByComputer: Readonly<
    Record<string, Readonly<Record<string, PrimaryRouterManagedAgentSnapshot>> | undefined>
  >,
): boolean {
  return computers.some(
    (computer) =>
      isComputerUsable(computer) &&
      Object.values(agentsByComputer[computer.computerId] ?? {}).some(agentHasUsableModelSource),
  );
}

/**
 * Returns true only when the blocked unavailable primary's target Agent itself
 * needs official sign-in (installed and signed out / lacking a usable source),
 * avoiding a misleading "Sign in" CTA when the user already signed into another
 * Agent or the old computer was deleted.
 */
export function doesUnavailableTargetNeedLogin({
  focusTarget,
  computers,
  agentsByComputer,
}: {
  readonly focusTarget: PrimaryRouterFocusTarget | null;
  readonly computers: readonly RouterSlotComputerSnapshot[];
  readonly agentsByComputer: Readonly<
    Record<string, Readonly<Record<string, PrimaryRouterManagedAgentSnapshot>> | undefined>
  >;
}): boolean {
  if (!focusTarget?.computerId || !focusTarget.agentKey) return false;
  const computer = computers.find((item) => item.computerId === focusTarget.computerId);
  if (!computer || !isComputerUsable(computer)) return false;
  const agent = agentsByComputer[focusTarget.computerId]?.[focusTarget.agentKey];
  if (!agent || agent.management.state !== "installed") return false;
  return !agentHasUsableModelSource(agent);
}

function resolveFocusTarget(
  computers: readonly RouterSlotComputerSnapshot[],
  agentsByComputer: Readonly<
    Record<string, Readonly<Record<string, PrimaryRouterManagedAgentSnapshot>> | undefined>
  >,
  preferredTarget: RouterSlotTarget | null,
  mainRouterTarget: RouterSlotTarget | null,
): PrimaryRouterFocusTarget | null {
  const candidates = [preferredTarget, mainRouterTarget];
  for (const candidate of candidates) {
    if (!candidate?.computerId || !candidate.agentKey) continue;
    const state = agentsByComputer[candidate.computerId]?.[candidate.agentKey];
    if (state?.management.state === "installed") {
      return { computerId: candidate.computerId, agentKey: candidate.agentKey };
    }
  }
  for (const computer of computers) {
    const agents = agentsByComputer[computer.computerId];
    if (!agents) continue;
    for (const [agentKey, state] of Object.entries(agents)) {
      if (state.management.state === "installed") {
        return { computerId: computer.computerId, agentKey };
      }
    }
  }
  return null;
}

export function hasConfiguredRouterSlotTarget(
  target: RouterSlotTarget | null | undefined,
): target is RouterSlotTarget {
  return Boolean(target && (target.computerId || target.agentKey || target.modelSourceId || target.model));
}

function hasCompleteRouterSlotTarget(
  target: RouterSlotTarget | null | undefined,
): target is RouterSlotTarget {
  return Boolean(target && target.computerId && target.agentKey && target.modelSourceId && target.model);
}

export function resolveConfirmedRouterProfile(
  routerProfileState: {
    readonly phase: string;
    readonly profile: AssistantRouterProfile | null;
    readonly profileState?: AssistantRouterProfileStatus | null;
  },
  agentState: Pick<Assistant, "routerProfile" | "routerProfileState"> | null | undefined,
): {
  readonly profileReady: boolean;
  readonly profileStatus: AssistantRouterProfileStatus | null;
  readonly confirmedProfile: AssistantRouterProfile | null;
} {
  const profileReady = routerProfileState.phase === "ready";
  const profileStatus = profileReady
    ? (routerProfileState.profileState ?? null)
    : (agentState?.routerProfileState ?? null);
  const confirmedProfile =
    profileStatus === "cleared"
      ? null
      : profileReady
        ? routerProfileState.profile
        : (agentState?.routerProfile ?? null);
  return { profileReady, profileStatus, confirmedProfile };
}

export function resolveEffectivePrimaryTarget(
  target: RouterSlotTarget | null | undefined,
  accountProfile?: RouterSlotTarget | null,
  profileState?: AssistantRouterProfileStatus | null,
  options?: { readonly preferCompleteAccountProfile?: boolean },
): RouterSlotTarget | null {
  if (profileState === "cleared") return null;
  // Only a saved account-level RouterProfile ("configured") overrides an active
  // Thread's binding on next Turn. Legacy "inherited" accounts keep each active
  // Thread's own binding, using the inherited profile only when no target exists
  // (or, on the initial draft slot, when draftSelection is still partial).
  if (profileState !== "inherited" && hasConfiguredRouterSlotTarget(accountProfile)) {
    return accountProfile;
  }
  if (options?.preferCompleteAccountProfile) {
    if (hasCompleteRouterSlotTarget(target)) return target;
    if (hasCompleteRouterSlotTarget(accountProfile)) return accountProfile;
  }
  if (hasConfiguredRouterSlotTarget(target)) return target;
  if (hasConfiguredRouterSlotTarget(accountProfile)) return accountProfile;
  return accountProfile ?? target ?? null;
}

export function isRouterProfileBackupAvailable({
  profile,
  targetComputerId,
  directoryReady,
  computers,
  agentsByComputer,
  backupAccountStatus,
  backupSources,
}: {
  readonly profile: RouterProfileBackupSnapshot | null | undefined;
  readonly targetComputerId?: string;
  readonly directoryReady: boolean;
  readonly computers: readonly RouterSlotComputerSnapshot[];
  readonly agentsByComputer: Readonly<
    Record<string, Readonly<Record<string, PrimaryRouterManagedAgentSnapshot>> | undefined>
  >;
  readonly backupAccountStatus?: "unknown" | "signed_in" | "signed_out";
  readonly backupSources?: RouterSlotAgentSnapshot["sources"];
}): boolean {
  if (!directoryReady || !profile?.computerId || !profile.backup) return false;
  if (targetComputerId && targetComputerId !== profile.computerId) return false;
  const backupComputerId = routerBackupComputerId(profile);
  const computer = computers.find((item) => item.computerId === backupComputerId) ?? null;
  const managed = agentsByComputer[backupComputerId]?.[profile.backup.agentKey] ?? null;
  const accountStatus =
    backupAccountStatus && backupAccountStatus !== "unknown"
      ? backupAccountStatus
      : managed?.management.account ?? "unknown";
  return (
    evaluateRouterSlotAvailability({
      target: {
        computerId: backupComputerId,
        agentKey: profile.backup.agentKey,
        modelSourceId: profile.backup.modelSourceId,
        model: profile.backup.model,
      },
      directoryReady: true,
      computer,
      agent: managed
        ? { availability: managed.availability, accountStatus, sourceSummary: managed.sourceSummary, sources: backupSources }
        : null,
      conflictModelSourceId: profile.modelSourceId,
    }) === "available"
  );
}

/**
 * True when the account has never created its first main Router session and
 * has neither a saved account-level Router profile nor an inherited archived
 * profile. In this state, the server resolves the primary Agent on first
 * session creation using model routing rules rather than binding early on login.
 */
export function isUnconfiguredFirstSession({
  isInitialDraft,
  agentState,
  hasSavedRouterProfile = false,
  routerProfileState = null,
}: {
  readonly isInitialDraft: boolean;
  readonly agentState: Pick<
    Assistant,
    "mainRouterConversationId" | "setupState" | "routerProfile" | "routerProfileState"
  > | null;
  readonly hasSavedRouterProfile?: boolean;
  readonly routerProfileState?: AssistantRouterProfileStatus | null;
}): boolean {
  if (!isInitialDraft || !agentState) return false;
  if (hasSavedRouterProfile) return false;
  if (agentState.mainRouterConversationId) return false;
  const effectiveProfileState = routerProfileState ?? agentState.routerProfileState;
  if (effectiveProfileState === "cleared") return false;
  if (agentState.routerProfile) return false;
  if (agentState.setupState === retainedTargetUnavailable) return false;
  return true;
}

/**
 * Evaluates whether a Web send from doko Home should be intercepted locally
 * with an in-stream primary setup guide instead of waking/dispatching to an
 * unconfigured or unavailable primary Agent. Strictly zero-wake (snapshots only).
 */
export function evaluatePrimaryRouterSendBlock({
  directoryReady,
  installation,
  computers,
  agentsByComputer,
  agentState,
  target,
  isInitialDraft = false,
  hasSavedRouterProfile = false,
  savedRouterProfile = null,
  routerProfileReady = false,
  routerProfileState = null,
  primarySources,
  primaryAccountStatus,
  backupAvailable = false,
}: EvaluatePrimaryRouterSendBlockInput): PrimaryRouterSendBlock | null {
  if (!directoryReady || installation !== "installed" || !agentState) return null;

  const effectiveProfileState = routerProfileState ?? agentState.routerProfileState;
  const accountProfile =
    effectiveProfileState === "cleared"
      ? null
      : routerProfileReady
        ? (savedRouterProfile ?? null)
        : (savedRouterProfile ?? agentState.routerProfile ?? null);
  const effectiveTarget = resolveEffectivePrimaryTarget(
    target,
    accountProfile,
    effectiveProfileState,
    { preferCompleteAccountProfile: isInitialDraft },
  );
  const focusTarget = resolveFocusTarget(
    computers,
    agentsByComputer,
    effectiveTarget,
    accountProfile,
  );
  const hasReadyAgent = hasAnyUsableInstalledAgent(computers, agentsByComputer);

  if (!hasReadyAgent) {
    return {
      reason: "needs_auth",
      focusTarget,
      hasReadyAgent: false,
    };
  }

  const effectiveHasSavedProfile =
    hasSavedRouterProfile || hasConfiguredRouterSlotTarget(accountProfile);
  const mainRouter = agentState.mainRouterConversationId
    ? agentState.routers.find(
        (router) => router.routerConversationId === agentState.mainRouterConversationId,
      )
    : undefined;
  const clearedProfile =
    effectiveProfileState === "cleared" ||
    (Boolean(agentState.mainRouterConversationId) &&
      !effectiveHasSavedProfile &&
      (routerProfileReady || mainRouter?.setupState === "setup_required"));
  if (clearedProfile) {
    return {
      reason: "unconfigured",
      focusTarget,
      hasReadyAgent: true,
    };
  }
  if (backupAvailable) return null;
  if (isInitialDraft) {
    if (setupBlocker(agentState) || !agentState.setupAvailable) {
      return {
        reason: "unconfigured",
        focusTarget,
        hasReadyAgent: true,
      };
    }
    if (
      isUnconfiguredFirstSession({
        isInitialDraft,
        agentState,
        hasSavedRouterProfile: effectiveHasSavedProfile,
        routerProfileState: effectiveProfileState,
      })
    ) {
      return null;
    }
  }

  if (agentState.mainRouterConversationId && !hasConfiguredRouterSlotTarget(effectiveTarget)) {
    return null;
  }

  const computer = effectiveTarget?.computerId
    ? computers.find((item) => item.computerId === effectiveTarget.computerId) ?? null
    : null;
  const managedState =
    effectiveTarget?.computerId && effectiveTarget.agentKey
      ? agentsByComputer[effectiveTarget.computerId]?.[effectiveTarget.agentKey] ?? null
      : null;

  const accountStatus =
    primaryAccountStatus && primaryAccountStatus !== "unknown"
      ? primaryAccountStatus
      : managedState?.management.account ?? "unknown";

  const availability = evaluateRouterSlotAvailability({
    target: effectiveTarget,
    directoryReady: true,
    computer,
    agent: managedState
      ? {
          availability: managedState.availability,
          accountStatus,
          sourceSummary: managedState.sourceSummary,
          sources: primarySources,
        }
      : null,
    setupState: isInitialDraft ? agentState.setupState : undefined,
  });

  if (availability === "available" || availability === "usage_limited") {
    return null;
  }

  return {
    reason: availability === "unconfigured" ? "unconfigured" : "unavailable",
    focusTarget,
    hasReadyAgent: true,
  };
}

export function appendPrimaryRouterGuidanceTurn(
  current: PrimaryRouterGuidanceConversation | null,
  input: {
    readonly scopeKey: string;
    readonly userText: string;
    readonly attachmentNames?: readonly string[];
    readonly reason: PrimaryRouterBlockReason;
    readonly now?: number;
  },
): PrimaryRouterGuidanceConversation {
  const now = input.now ?? Date.now();
  const baseTurns =
    current && current.scopeKey === input.scopeKey ? current.turns : [];
  const nextTurn: PrimaryRouterGuidanceTurn = {
    id: `primary-guide-${now}-${baseTurns.length + 1}`,
    userText: input.userText,
    attachmentNames: [...(input.attachmentNames ?? [])],
    reason: input.reason,
    createdAtMs: now,
  };
  return {
    scopeKey: input.scopeKey,
    turns: [...baseTurns, nextTurn].slice(-MAX_GUIDANCE_TURNS),
  };
}
