import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { AgentWorkbenchService } from "../../agent/contract";
import {
  agentDisplayName,
  agentSetupProgress,
  isInstalled,
} from "../../agent-management/contract";
import {
  accountAgentInstallation,
  type ComputersService,
  type FirstInstallContinuation,
} from "../../computers/contract";
import {
  InstallAgentDialogGate,
  preloadInstallAgentDialog,
} from "../../computers/presentation";
import type {
  AssistantTimeZoneController,
  IAssistantService,
  RouterConversationsController,
} from "../contract";
import {
  matchesLightTrialDraftBinding,
  type LightTrialDraftBinding,
} from "../domain/lightTrialConversation";
import { AssistantSetupHint } from "./AssistantSetupHint";
import { nextComputerName } from "../../computer-directory/contract";

export interface OpenInstallAgentDialogOptions {
  readonly routerId?: string;
  readonly starterText?: string;
  readonly skipContinuation?: boolean;
  readonly draftBinding?: LightTrialDraftBinding;
}

export interface InterceptSendOptions {
  readonly starterText?: string;
  readonly draftBinding?: LightTrialDraftBinding;
  readonly onEmptyAgentLightTrial?: () => void;
  readonly onSettled?: (
    outcome: "light-trial" | "sent" | "dialog" | "blocked",
  ) => void;
}

export interface AssistantAgentInstallOptions {
  readonly resolveCurrentDraft?: (
    routerId: string,
  ) => LightTrialDraftBinding | null;
  readonly resolveLightTrialOpenOptions?: () => OpenInstallAgentDialogOptions | null;
}

export function useAssistantAgentInstall(
  service: IAssistantService,
  workbench: AgentWorkbenchService,
  computersService: ComputersService,
  timeZone: AssistantTimeZoneController,
  tabs: RouterConversationsController,
  options?: AssistantAgentInstallOptions,
) {
  const { t } = useDokodI18n();
  const { firstInstallSendPending } = usePaneSnapshot(service.store);
  const management = workbench.management;
  const directoryState = usePaneSnapshot(workbench.computers.store);
  const managementState = usePaneSnapshot(management.store);
  const computers = directoryState.directory.computers;
  const {
    createError: computersCreateError,
    pendingComputer,
    firstInstallInstalling,
    firstInstallError,
    firstInstallLogin,
  } = usePaneSnapshot(computersService.store);
  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [creatingComputer, setCreatingComputer] = useState(false);
  const createError = computersCreateError || directoryState.activity.createError;
  const installation = accountAgentInstallation(computers, managementState);
  const { agentReady: setupAgentReady } = agentSetupProgress(computers, managementState);
  const agentReady =
    installation === "installed" && setupAgentReady && !firstInstallLogin;
  const queued = useRef<FirstInstallContinuation | undefined>(undefined);
  const activeDialogOptions = useRef<OpenInstallAgentDialogOptions | undefined>(
    undefined,
  );
  const lastAttemptOptions = useRef<OpenInstallAgentDialogOptions | undefined>(
    undefined,
  );
  const installDialogOpenRef = useRef(installDialogOpen);
  installDialogOpenRef.current = installDialogOpen;
  const resolveCurrentDraftRef = useRef(options?.resolveCurrentDraft);
  resolveCurrentDraftRef.current = options?.resolveCurrentDraft;
  const resolveLightTrialOpenOptionsRef = useRef(
    options?.resolveLightTrialOpenOptions,
  );
  resolveLightTrialOpenOptionsRef.current =
    options?.resolveLightTrialOpenOptions;
  const checkingDirectory = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queued.current?.cancel();
      queued.current = undefined;
    };
  }, []);
  const [installGuideRevealed, setInstallGuideRevealed] = useState(false);
  const activeTabId = usePaneSnapshot(tabs.store).activeTabId;
  useEffect(() => {
    if (installation === "installed") {
      activeDialogOptions.current = undefined;
      lastAttemptOptions.current = undefined;
      setInstallGuideRevealed(false);
    }
  }, [installation]);
  useEffect(() => {
    activeDialogOptions.current = undefined;
    lastAttemptOptions.current = undefined;
  }, [activeTabId, service.account?.id]);
  useEffect(() => {
    setInstallGuideRevealed(false);
  }, [service.account?.id]);

  const invalidateRetryOptions = useCallback(() => {
    lastAttemptOptions.current = undefined;
  }, []);

  const defaultNewComputerName = useMemo(
    () =>
      nextComputerName(
        new Set(computers.map((computer) => computer.name)),
        (number) => t("common.computer.name", { number }),
      ),
    [computers, t],
  );
  const labelOfAgent = useCallback(
    (agentKey: string) =>
      agentDisplayName(agentKey, undefined, managementState.directory.catalog),
    [managementState.directory.catalog],
  );
  const captureContinuationForOptions = useCallback(
    (openOptions?: OpenInstallAgentDialogOptions) => {
      if (openOptions?.skipContinuation) return undefined;
      if (openOptions?.draftBinding) {
        const liveDraft = resolveCurrentDraftRef.current?.(
          openOptions.routerId ?? "",
        );
        if (
          !liveDraft ||
          !matchesLightTrialDraftBinding(openOptions.draftBinding, liveDraft)
        ) {
          return undefined;
        }
      }
      const starterText = openOptions?.starterText?.trim();
      return service.captureFirstInstallDraft?.(
        () => timeZone.ready(),
        openOptions?.routerId,
        starterText ? { starterText } : undefined,
      );
    },
    [service, timeZone],
  );
  const showInstallDialog = useCallback(
    (
      continuation?: FirstInstallContinuation,
      openOptions?: OpenInstallAgentDialogOptions,
    ) => {
      queued.current?.cancel();
      queued.current = continuation;
      activeDialogOptions.current = openOptions;
      lastAttemptOptions.current = openOptions;
      computersService.prepareCreate();
      setInstallDialogOpen(true);
    },
    [computersService],
  );
  const openInstallAgentDialog = useCallback(
    (openOptions?: OpenInstallAgentDialogOptions) => {
      if (creatingComputer || installation !== "empty") return;
      const continuation = captureContinuationForOptions(openOptions);
      showInstallDialog(continuation, openOptions);
    },
    [
      captureContinuationForOptions,
      creatingComputer,
      installation,
      showInstallDialog,
    ],
  );
  const retryInstall = useCallback(() => {
    const liveLightTrialOptions = resolveLightTrialOpenOptionsRef.current?.();
    const nextOptions = liveLightTrialOptions ?? lastAttemptOptions.current;
    openInstallAgentDialog(nextOptions);
  }, [openInstallAgentDialog]);

  const openAgentAuthSetup = useCallback(() => {
    const targetFromLogin = computersService.store.firstInstallLogin;
    let target = targetFromLogin ?? null;
    if (!target) {
      for (const computer of workbench.computers.store.directory.computers) {
        const agents = management.store.agentsByComputer[computer.computerId];
        if (!agents) continue;
        for (const [agentKey, agent] of Object.entries(agents)) {
          if (isInstalled(agent.management.state)) {
            target = { computerId: computer.computerId, agentKey };
            break;
          }
        }
        if (target) break;
      }
    }
    if (target) {
      computersService.select?.(target.computerId);
      management.focus?.(target, { tab: "official" });
    }
    workbench.navigate?.("computers");
  }, [computersService, management, workbench]);

  const handleInstallDialogOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        queued.current?.cancel();
        queued.current = undefined;
        activeDialogOptions.current = undefined;
        const installInProgress =
          creatingComputer ||
          computersService.store.firstInstallInstalling ||
          accountAgentInstallation(workbench.computers.store.directory.computers, management.store) !== "empty";
        if (!installInProgress) {
          lastAttemptOptions.current = undefined;
        }
      }
      setInstallDialogOpen(open);
    },
    [computersService.store, creatingComputer, management.store, workbench.computers],
  );
  useEffect(() => {
    if (installDialogOpen && !creatingComputer && installation !== "empty") {
      handleInstallDialogOpenChange(false);
    }
  }, [
    creatingComputer,
    handleInstallDialogOpenChange,
    installDialogOpen,
    installation,
  ]);
  const takeContinuation = () => {
    const continuation = queued.current;
    queued.current = undefined;
    if (!continuation) return undefined;
    if (continuation.signal.aborted) {
      continuation.cancel();
      return undefined;
    }
    return continuation;
  };
  const rebindDialogContinuationAfterFailure = useCallback(() => {
    if (!mounted.current || !installDialogOpenRef.current) return;
    const retryOptions =
      resolveLightTrialOpenOptionsRef.current?.() ?? activeDialogOptions.current;
    activeDialogOptions.current = retryOptions;
    lastAttemptOptions.current = retryOptions;
    queued.current?.cancel();
    queued.current = captureContinuationForOptions(retryOptions);
  }, [captureContinuationForOptions]);
  const interceptSend = useCallback(
    (
      hasContent: boolean,
      routerId: string,
      sendWhenReady?: () => void,
      interceptOptions?: InterceptSendOptions,
    ) => {
      if (installation === "installed") {
        if (
          tabs.store.activeTabId === routerId &&
          !creatingComputer &&
          !firstInstallInstalling
        )
          return false;
        interceptOptions?.onSettled?.("blocked");
        return true;
      }
      if (
        tabs.store.activeTabId !== routerId ||
        creatingComputer ||
        installation === "installing" ||
        firstInstallInstalling ||
        !hasContent ||
        checkingDirectory.current
      ) {
        interceptOptions?.onSettled?.("blocked");
        return true;
      }
      const onLightTrial = interceptOptions?.onEmptyAgentLightTrial;
      const directOptions: OpenInstallAgentDialogOptions = {
        routerId,
        ...(interceptOptions?.starterText
          ? { starterText: interceptOptions.starterText }
          : {}),
        ...(interceptOptions?.draftBinding
          ? { draftBinding: interceptOptions.draftBinding }
          : {}),
      };
      const capture = () => captureContinuationForOptions(directOptions);
      const handleEmpty = (continuation?: FirstInstallContinuation) => {
        if (onLightTrial) {
          onLightTrial();
          interceptOptions?.onSettled?.("light-trial");
        } else {
          setInstallGuideRevealed(true);
          showInstallDialog(continuation, directOptions);
          interceptOptions?.onSettled?.("dialog");
        }
      };
      if (installation === "empty") {
        handleEmpty(onLightTrial ? undefined : capture());
      } else {
        const continuation = onLightTrial ? undefined : capture();
        checkingDirectory.current = true;
        const tabRevision = tabs.activeTabRevision;
        const tabId = tabs.store.activeTabId;
        void management
          .start()
          .then(() => {
            if (
              !mounted.current ||
              continuation?.signal.aborted ||
              tabs.store.activeTabId !== tabId ||
              tabs.activeTabRevision !== tabRevision
            ) {
              continuation?.cancel();
              interceptOptions?.onSettled?.("blocked");
              return;
            }
            const status = accountAgentInstallation(workbench.computers.store.directory.computers, management.store);
            if (status === "empty") handleEmpty(continuation);
            else {
              continuation?.cancel();
              if (status === "installed") {
                sendWhenReady?.();
                interceptOptions?.onSettled?.("sent");
              } else {
                interceptOptions?.onSettled?.("blocked");
              }
            }
          })
          .finally(() => {
            checkingDirectory.current = false;
          });
      }
      return true;
    },
    [
      captureContinuationForOptions,
      creatingComputer,
      firstInstallInstalling,
      installation,
      management,
      showInstallDialog,
      tabs,
    ],
  );

  const cancelAutoContinuation = useCallback(
    () => service.cancelFirstInstallDraft?.(),
    [service],
  );
  const handleCreateComputer = async (
    agentKey: string,
    firstInstall: boolean,
  ) => {
    const continuation = takeContinuation();
    setCreatingComputer(true);
    try {
      const created = await computersService.createComputerWithAgents(
        [agentKey],
        defaultNewComputerName,
        {
          openLoginAfterInstall: firstInstall,
          continuation: continuation ?? null,
        },
      );
      if (!created) {
        continuation?.cancel();
        rebindDialogContinuationAfterFailure();
      }
      return created;
    } finally {
      if (mounted.current) setCreatingComputer(false);
    }
  };
  const handleInstallAgent = (computerId: string, agentKey: string) => {
    const continuation = takeContinuation();
    const started = computersService.installAgent(
      { computerId, agentKey },
      continuation ?? null,
    );
    if (!started) {
      continuation?.cancel();
      rebindDialogContinuationAfterFailure();
    }
    return started;
  };
  const pendingComputerRecord = pendingComputer
    ? computers.find(
        (computer) =>
          !pendingComputer.existingComputerIds.includes(computer.computerId),
      )
    : undefined;
  const hasStartingCloudComputer = computers.some(
    (computer) =>
      computer.kind === "cloud" &&
      (computer.status === "pending" ||
        computer.status === "creating" ||
        computer.status === "starting"),
  );
  const creatingCloudComputer =
    creatingComputer ||
    directoryState.activity.creating ||
    (pendingComputer !== null &&
      (!pendingComputerRecord ||
        pendingComputerRecord.status === "pending" ||
        pendingComputerRecord.status === "creating" ||
        pendingComputerRecord.status === "starting")) ||
    (installation !== "installed" && hasStartingCloudComputer);
  const installing = installation === "installing" || firstInstallInstalling;
  const computerSetupStage = creatingCloudComputer
    ? "creating"
    : installing
      ? "installing"
      : "idle";

  const dialog = (
    <InstallAgentDialogGate
      open={installDialogOpen}
      description={
        installation === "empty"
          ? t("assistant.opening.trial.setupDialogNote")
          : undefined
      }
      onOpenChange={handleInstallDialogOpenChange}
      management={management}
      computers={computers}
      labelOf={labelOfAgent}
      createDisabled={
        creatingComputer ||
        installation === "installing" ||
        directoryState.activity.creating ||
        !!directoryState.activity.deletingId ||
        !!pendingComputer
      }
      createError={createError}
      onInstall={handleInstallAgent}
      onCreateForAgent={handleCreateComputer}
    />
  );

  const install = useMemo(() => ({
    installation,
    installGuideRevealed,
    agentReady,
    creatingComputer: creatingCloudComputer,
    computerSetupStage,
    installing,
    openInstallAgentDialog,
    openAgentAuthSetup,
    invalidateRetryOptions,
    interceptSend,
    cancelAutoContinuation,
    installError: firstInstallError,
    retryInstall,
    firstInstallSendPending,
    preloadInstallDialog: preloadInstallAgentDialog,
    newComputerName: defaultNewComputerName,
    labelOfAgent,
    captureContinuation: captureContinuationForOptions,
  } as const), [
    installation, installGuideRevealed, agentReady, creatingCloudComputer, computerSetupStage,
    installing, openInstallAgentDialog, openAgentAuthSetup, invalidateRetryOptions, interceptSend,
    cancelAutoContinuation, firstInstallError, retryInstall, firstInstallSendPending,
    defaultNewComputerName, labelOfAgent, captureContinuationForOptions,
  ]);
  return { install, dialog };
}

export type AssistantAgentInstall = ReturnType<
  typeof useAssistantAgentInstall
>["install"];

export function useAssistantComposerSetup(
  install: AssistantAgentInstall,
  blocked: boolean,
  openSettings?: (section: "general") => void,
) {
  const { t } = useDokodI18n();
  if (install.installation === "empty") {
    return {
      label: t("common.chat.composer.connectAgent"),
      open: () => install.openInstallAgentDialog({ skipContinuation: true }),
    };
  }
  if (!blocked) return undefined;
  return {
    label: t("common.chat.composer.configureAgent"),
    open: openSettings ? () => openSettings("general") : install.openAgentAuthSetup,
  };
}

export function AssistantAgentInstallHint({
  install,
  ready,
  suppressIdleGuide = false,
}: {
  install: AssistantAgentInstall;
  ready: boolean;
  suppressIdleGuide?: boolean;
}) {
  return (
    <AssistantSetupHint
      ready={ready && install.installation === "installed"}
      needsAgentInstallation={ready && install.installation === "empty"}
      suppressIdleGuide={suppressIdleGuide}
      creatingComputer={install.computerSetupStage === "creating"}
      installingAgent={install.installing}
      onInstallAgent={() => install.openInstallAgentDialog()}
      onPreload={preloadInstallAgentDialog}
      onCancelAutoSend={
        install.firstInstallSendPending
          ? install.cancelAutoContinuation
          : undefined
      }
      installError={install.installError}
      onRetryInstall={install.retryInstall}
    />
  );
}
