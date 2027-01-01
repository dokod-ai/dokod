import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { proxy } from "valtio/vanilla";
import { useService } from "@dokod/infra/di";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench, type ThreadService } from "../../agent/contract";
import type { ComputersService } from "../../computers/contract";
import { IAssistantRouterProfile, type Assistant } from "../contract";
import {
  appendPrimaryRouterGuidanceTurn,
  evaluatePrimaryRouterSendBlock,
  hasConfiguredRouterSlotTarget,
  isRouterProfileBackupAvailable,
  resolveConfirmedRouterProfile,
  resolveEffectivePrimaryTarget,
  type PrimaryRouterFocusTarget,
  type PrimaryRouterGuidanceConversation,
  type PrimaryRouterSendBlock,
} from "../domain/primaryRouterSendGate";
import { routerBackupComputerId, type RouterSlotTarget } from "../domain/routerSlotAvailability";

export function usePrimaryRouterSendBlock({
  installation,
  agentState,
  target,
  isInitialDraft = false,
  hasSavedRouterProfile = false,
}: {
  readonly installation: "unknown" | "empty" | "installing" | "installed";
  readonly agentState: Pick<
    Assistant,
    "mainRouterConversationId" | "setupState" | "setupAvailable" | "routers" | "routerProfile" | "routerProfileState"
  > | null;
  readonly target: RouterSlotTarget | null;
  readonly isInitialDraft?: boolean;
  readonly hasSavedRouterProfile?: boolean;
}): PrimaryRouterSendBlock | null {
  const routerProfileState = usePaneSnapshot(useService(IAssistantRouterProfile).store);
  const { profileReady, profileStatus, confirmedProfile } = resolveConfirmedRouterProfile(
    routerProfileState,
    agentState,
  );
  const effectiveTarget = resolveEffectivePrimaryTarget(target, confirmedProfile, profileStatus, {
    preferCompleteAccountProfile: isInitialDraft,
  });
  const snapshot = useRouterTargetSnapshot(effectiveTarget);
  const backupSnapshot = useRouterTargetSnapshot(
    confirmedProfile?.backup
      ? { ...confirmedProfile.backup, computerId: routerBackupComputerId(confirmedProfile) }
      : null,
  );
  return evaluatePrimaryRouterSendBlock({
    ...snapshot,
    installation,
    agentState,
    target,
    isInitialDraft,
    hasSavedRouterProfile: hasSavedRouterProfile || Boolean(confirmedProfile),
    savedRouterProfile: confirmedProfile,
    routerProfileReady: profileReady,
    routerProfileState: profileStatus,
    backupAvailable: isRouterProfileBackupAvailable({
      profile: confirmedProfile,
      targetComputerId: effectiveTarget?.computerId,
      directoryReady: snapshot.directoryReady,
      computers: snapshot.computers,
      agentsByComputer: snapshot.agentsByComputer,
      backupAccountStatus: backupSnapshot.primaryAccountStatus,
      backupSources: backupSnapshot.primarySources,
    }),
  });
}

export function useRouterTargetSnapshot(target: RouterSlotTarget | null) {
  const workbench = useService(IAgentWorkbench);
  const computersState = usePaneSnapshot(workbench.computers.store);
  const managementState = usePaneSnapshot(workbench.management.store);

  const managed =
    target?.computerId && target.agentKey
      ? workbench.management
          .agents(target.computerId)
          .find((item) => item.ref.agentKey === target.agentKey)
      : undefined;

  const details = usePaneSnapshot(useMemo(() => proxy({
    account: managed?.account.store,
    sources: managed?.sources.store,
  }), [managed]));
  return {
    directoryReady: managementState.directory.phase === "ready",
    computers: computersState.directory.computers,
    agentsByComputer: managementState.agentsByComputer,
    primaryAccountStatus: details.account?.status,
    primarySources: details.sources,
  };
}

export interface PrimarySetupGuidanceRecordInput {
  readonly scopeKey: string;
  readonly userText: string;
  readonly attachmentNames?: readonly string[];
  readonly reason: PrimaryRouterSendBlock["reason"];
}

export function usePrimarySetupGuidanceController({
  accountId,
  computers,
  openAgentAuthSetup,
}: {
  readonly accountId: string;
  readonly computers: ComputersService;
  readonly openAgentAuthSetup: () => void;
}) {
  const workbench = useService(IAgentWorkbench);
  const routerProfile = useService(IAssistantRouterProfile);
  const [guidance, setGuidance] =
    useState<PrimaryRouterGuidanceConversation | null>(null);

  useEffect(() => {
    setGuidance(null);
  }, [accountId]);

  const record = useCallback((input: PrimarySetupGuidanceRecordInput) => {
    setGuidance((prev) => appendPrimaryRouterGuidanceTurn(prev, input));
  }, []);

  const clear = useCallback((scopeKey?: string) => {
    setGuidance((prev) => {
      if (!prev) return null;
      if (scopeKey && prev.scopeKey !== scopeKey) return prev;
      return null;
    });
  }, []);

  const openAuth = useCallback(
    (target: PrimaryRouterFocusTarget | null) => {
      if (target?.computerId && target.agentKey) {
        computers.select(target.computerId);
        computers.showTab("agents");
        workbench.management.focus(target, { tab: "official" });
        workbench.navigate("computers");
        return;
      }
      openAgentAuthSetup();
    },
    [computers, openAgentAuthSetup, workbench],
  );

  const evaluateSnapshot = useCallback(
    (input: {
      readonly installation: "unknown" | "empty" | "installing" | "installed";
      readonly agentState: Assistant | null;
      readonly thread: ThreadService | null;
      readonly targetRouterId: string;
      readonly draftSelection: RouterSlotTarget;
    }) => {
      const threadTarget = input.thread
        ? {
            computerId: input.thread.store.thread.agentComputerId,
            agentKey: input.thread.store.thread.agentKey,
            modelSourceId: input.thread.store.thread.modelSourceId,
            model: input.thread.store.thread.model,
          }
        : null;
      const { profileReady, profileStatus, confirmedProfile } = resolveConfirmedRouterProfile(
        routerProfile.store,
        input.agentState,
      );
      const target = hasConfiguredRouterSlotTarget(threadTarget)
        ? threadTarget
        : input.targetRouterId
          ? confirmedProfile
          : input.draftSelection;
      const isInitialDraft =
        !input.thread &&
        !input.targetRouterId &&
        !input.agentState?.mainRouterConversationId;
      const effectiveTarget = resolveEffectivePrimaryTarget(target, confirmedProfile, profileStatus, {
        preferCompleteAccountProfile: isInitialDraft,
      });
      const directoryReady = workbench.management.store.directory.phase === "ready";
      const computers = workbench.computers.store.directory.computers;
      const agentsByComputer = workbench.management.store.agentsByComputer;
      const backupManaged = confirmedProfile?.backup
        ? workbench.management.agents(routerBackupComputerId(confirmedProfile)).find((item) => item.ref.agentKey === confirmedProfile.backup?.agentKey)
        : undefined;
      return evaluatePrimaryRouterSendBlock({
        directoryReady,
        installation: input.installation,
        computers,
        agentsByComputer,
        agentState: input.agentState,
        target,
        isInitialDraft,
        hasSavedRouterProfile: Boolean(confirmedProfile),
        savedRouterProfile: confirmedProfile,
        routerProfileReady: profileReady,
        routerProfileState: profileStatus,
        backupAvailable: isRouterProfileBackupAvailable({
          profile: confirmedProfile,
          targetComputerId: effectiveTarget?.computerId,
          directoryReady,
          computers,
          agentsByComputer,
          backupAccountStatus: backupManaged?.account.store.status,
          backupSources: backupManaged?.sources.store,
        }),
      });
    },
    [routerProfile, workbench],
  );

  const openSetupStarter = useCallback(
    (input: {
      readonly installation: "unknown" | "empty" | "installing" | "installed";
      readonly agentReady: boolean;
      readonly openAddComputer?: () => void;
      readonly openInstallAgent: () => void;
    }) => {
      if (input.installation !== "installed") {
        const hasAnyComputer =
          workbench.computers.store.directory.computers.length > 0;
        if (!hasAnyComputer && input.openAddComputer) {
          input.openAddComputer();
          return;
        }
        input.openInstallAgent();
        return;
      }
      if (!input.agentReady) {
        openAgentAuthSetup();
        return;
      }
      workbench.navigate("computers");
    },
    [openAgentAuthSetup, workbench],
  );

  return {
    guidance,
    record,
    clear,
    openAuth,
    openSetupStarter,
    evaluateSnapshot,
  };
}

export function usePrimaryGuidanceThreadAutoClear({
  active,
  scopeKey,
  messageCount,
  runCount,
  onClear,
}: {
  readonly active: boolean;
  readonly scopeKey: string;
  readonly messageCount: number;
  readonly runCount: number;
  readonly onClear: (scopeKey?: string) => void;
}) {
  const baselineRef = useRef<{ messages: number; runs: number } | null>(null);
  useEffect(() => {
    if (!active) {
      baselineRef.current = null;
      return;
    }
    if (!baselineRef.current) {
      baselineRef.current = { messages: messageCount, runs: runCount };
      return;
    }
    if (
      messageCount > baselineRef.current.messages ||
      runCount > baselineRef.current.runs
    ) {
      baselineRef.current = null;
      onClear(scopeKey);
    }
  }, [active, messageCount, onClear, runCount, scopeKey]);
}
