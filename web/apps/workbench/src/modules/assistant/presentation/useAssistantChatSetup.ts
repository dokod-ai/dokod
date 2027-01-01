import { useCallback, useEffect, useMemo } from "react";
import { useService } from "@dokod/infra/di";
import { ensureI18nNamespaces } from "../../../i18n";
import { cloudComputerAccessStore } from "../../../shared/cloudComputerAccess";
import { isDesktopShell } from "../../../shared/desktopShell";
import { isMacPlatform } from "../../../shared/platformShortcut";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { AgentWorkbenchService } from "../../agent/contract";
import { compareAgentKeys, isInstalled } from "../../agent-management/contract";
import { freePlanTerms, IAccountCredits } from "../../account-credits/contract";
import { isLocalComputer } from "../../computer-directory/contract";
import { chatSetupRunning, type ChatSetupPlace, type ComputersService } from "../../computers/contract";
import {
  lightTrialRequestText,
  resolveChatSetupRequest,
  type LightTrialConversation,
  type LightTrialDraftBinding,
} from "../domain/lightTrialConversation";
import type { IAssistantService } from "../contract";
import type { AssistantAgentInstall } from "./AssistantAgentInstall";
import type { RecordLightTrialTurnInput } from "./AssistantLazySlots";

/** Only a Mac runs the dokod app; a phone or tablet reports the same platform but has a touch screen. */
function onMac(): boolean {
  return isMacPlatform() && navigator.maxTouchPoints <= 1;
}

/**
 * Walks a user with no computer from their first message in the main conversation to a running Agent. Accounts that
 * have a computer never enter it: in the dokod app, which adds this Mac on its own, a Mac without Agents still counts
 * as having none.
 */
export function useAssistantChatSetup({
  service,
  workbench,
  computers: computersService,
  install,
  available,
  trial,
  resolveCurrentDraft,
  recordTurn,
}: {
  readonly service: IAssistantService;
  readonly workbench: AgentWorkbenchService;
  readonly computers: ComputersService;
  readonly install: AssistantAgentInstall;
  /** The account's main conversation has not started. */
  readonly available: boolean;
  readonly trial: LightTrialConversation | null;
  readonly resolveCurrentDraft: (routerId: string) => LightTrialDraftBinding | null;
  readonly recordTurn: (input: RecordLightTrialTurnInput) => void;
}) {
  const { chatSetup: setup, chatSetupDeclined: declined } = usePaneSnapshot(computersService.store);
  const { directory } = usePaneSnapshot(workbench.computers.store);
  const { directory: agents, agentsByComputer } = usePaneSnapshot(workbench.management.store);
  const credits = useService(IAccountCredits);
  const { machineMinutes, plans } = usePaneSnapshot(credits.store);
  const inMacApp = isDesktopShell();
  const { canCreate: cloudAllowed } = usePaneSnapshot(cloudComputerAccessStore);
  const running = chatSetupRunning(setup);
  // Another way of setting up an Agent takes over from a setup that is not running.
  const waiting = (setup?.phase === "choosing" || setup?.phase === "failed") && install.installation === "empty";
  const offered = available && install.installation === "empty" && install.computerSetupStage === "idle" &&
    directory.synced && directory.computers.every((computer) => inMacApp && isLocalComputer(computer.kind));
  /** Typed messages are answered in place. */
  const answers = available && (offered || waiting);
  const shown = answers || (available && (running || setup?.phase === "ready"));

  useEffect(() => {
    if (!answers && !running) return;
    void credits.loadPlans();
    // Errors of the computer and Agent actions are worded there.
    void ensureI18nNamespaces(["computers"]).catch(() => undefined);
  }, [answers, credits, running]);

  const returned = setup?.phase === "ready" && setup.requestReturned;
  useEffect(() => {
    if (!returned) return;
    const request = computersService.takeReturnedChatSetupRequest();
    const draft = service.draft.store.text;
    if (request) service.changeText(draft ? `${request}\n${draft}` : request);
  }, [computersService, returned, service]);

  const offersMac =
    !cloudAllowed || (inMacApp ? Boolean(workbench.computers.localMac) : onMac());

  const requestTurn = useCallback(
    (text: string, input?: Pick<RecordLightTrialTurnInput, "attachmentNames" | "draftBinding">) => {
      const offerSetup = !computersService.store.chatSetupDeclined;
      recordTurn({
        scopeKey: "initial",
        routerId: "",
        userText: text,
        source: "manual",
        offerSetup,
        ...(offerSetup ? { offersSetupPlace: offersMac ? "mac" : "cloud" } : {}),
        ...input,
      });
    },
    [computersService, offersMac, recordTurn],
  );

  /** Answers a typed message in place. Text leaves the composer; files stay in it until the setup sends them. */
  const send = useCallback((): boolean => {
    const { text, attachments } = service.draft.store;
    if (!answers || (!text.trim() && attachments.length === 0)) return false;
    if (attachments.length === 0) {
      requestTurn(text.trim());
      service.changeText("");
      return true;
    }
    const names = attachments.map((item) => item.name);
    const earlier = lightTrialRequestText(trial);
    if (earlier) service.changeText([earlier, text].filter(Boolean).join("\n"));
    requestTurn(text.trim(), { attachmentNames: names, draftBinding: resolveCurrentDraft("") ?? undefined });
    return false;
  }, [answers, requestTurn, resolveCurrentDraft, service, trial]);

  const start = useCallback(
    (agentKey: string, macId?: string, resume = false) => {
      const request = resolveChatSetupRequest(trial, resolveCurrentDraft(""));
      void computersService.startChatSetup(agentKey, {
        macId,
        resume,
        computerName: install.newComputerName,
        request: request.text,
        requestInComposer: Boolean(request.options.draftBinding),
        capture: () => install.captureContinuation(request.options),
      });
    },
    [computersService, install, resolveCurrentDraft, trial],
  );

  // An install reported as failed may still finish, e.g. when only its reply was lost; the user's pick then goes on.
  const finished = available && setup?.phase === "failed" && setup.failedStep === "install" &&
    isInstalled(agentsByComputer[setup.computerId]?.[setup.agentKey]?.management.state ?? "unknown");
  useEffect(() => {
    const { chatSetup } = computersService.store;
    if (finished && chatSetup?.phase === "failed") start(chatSetup.agentKey, undefined, true);
  }, [computersService, finished, start]);

  const catalog = useMemo(
    () => [...agents.catalog]
      .sort((left, right) => compareAgentKeys(left.agentKey, right.agentKey, agents.catalog))
      .map(({ agentKey }) => ({ agentKey, label: install.labelOfAgent(agentKey) })),
    [agents.catalog, install.labelOfAgent],
  );
  const freePlan = useMemo(() => freePlanTerms(machineMinutes, plans), [machineMinutes, plans]);
  const target = setup?.agentKey && setup.computerId && setup.phase !== "creating"
    ? workbench.management.agents(setup.computerId).find((agent) => agent.ref.agentKey === setup.agentKey) ?? null
    : null;

  return {
    answers,
    running,
    shown,
    setup,
    declined,
    agents: catalog,
    agentLabel: setup?.agentKey ? install.labelOfAgent(setup.agentKey) : "",
    account: target?.account ?? null,
    macs: directory.computers.filter((computer) => isLocalComputer(computer.kind)),
    localMac: workbench.computers.localMac ?? null,
    cloudAllowed,
    // Without Cloud Computers a Mac is the only place, wherever this page runs.
    offersMac,
    freePlan,
    send,
    start,
    /** Reads whether a Mac was connected, in case its push was missed. */
    readComputers: () => void workbench.computers.refresh(),
    choose: (place: ChatSetupPlace | null) => computersService.chooseChatSetupPlace(place),
    decline: (value: boolean) => computersService.declineChatSetup(value),
    openLogin: () => computersService.openChatSetupLogin(),
  } as const;
}

export type AssistantChatSetup = ReturnType<typeof useAssistantChatSetup>;
