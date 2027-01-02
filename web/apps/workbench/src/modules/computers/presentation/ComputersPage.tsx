import { NoticeBanner } from "../../../shared/NoticeBanner";
import "../../agent/presentation/environment.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router";
import { useService } from "@dokod/infra/di";
import { cloudComputerAccessStore } from "../../../shared/cloudComputerAccess";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import { Button } from "@dokod/ui-system/components/button";
import { planUpgradeLabel, preloadPlanUpgrade, requestPlanUpgrade } from "../../../shared/planUpgrade";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { AddIcon } from "@dokod/ui-system/icons/system-icons";
import {
  useAssistantDispatchPreferencesDialog,
} from "../../../shared/AssistantRoutingInlineLink";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import {
  preferenceOrder,
  SortableGrid,
} from "../../../shared/SortableRail";
import { IWorkRegion } from "../../work-region/contract";
import {
  actionPending,
  agentDisplayName,
  agentRefKey,
  compareAgentKeys,
  isInstalled,
  sameAgentRef,
  resolveAssistantAgentRole,
  type AgentManagementService,
  type AgentRef,
  computerOnline,
  computerStarting,
  type Computer,
  type AssistantRouterAgents,
  type ManagedAgent,
} from "../../agent-management/contract";
import {
  AgentCard,
  AgentConfigDrawer,
} from "../../agent-management/presentation";
import { InstallationStatusIndicator } from "../../agent-management/presentation/InstallationStatus";
import { IAgentWorkbench } from "../../agent/contract";
import { IWorkspaceCatalog, type Computer as WorkspaceComputer } from "../../workspaces/contract";
import { useCreateWorkspaceDialog } from "../../workspaces/presentation/createWorkspaceDialogContext";
import {
  agentSpotlightStore,
  clearAgentSpotlight,
  requestAgentSpotlight,
} from "../../../shared/agentSpotlight";
import { requestWorkspaceSpotlight } from "../../../shared/workspaceSpotlight";
import { isDesktopShell } from "../../../shared/desktopShell";
import { startOfficialLoginWithAutoOpen } from "../../../shared/openAuthUrl";
import { IComputers } from "../contract";
import {
  computerBooting,
  countReadyAgents,
} from "../domain/computer";
import { sharedAgents } from "../domain/sharedAgents";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { formatEntityDocumentTitle, useSurfaceDocumentTitle } from "../../../host/documentTitle";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import { InstallAgentDialogGate, preloadInstallAgentDialog } from "./InstallAgentDialogGate";
import { InstallAgentFlatCard } from "./InstallAgentFlatCard";
import { NewComputerDialogGate, preloadNewComputerDialog } from "./NewComputerDialogGate";
import { SharedAgentsBar } from "./SharedAgentsBar";
import { computerAgentStatus, installableAgentKinds } from "./agentCatalog";
import { useComputersOnboardingStrip } from "./useComputersOnboardingStrip";
import {
  computerTitle,
  IComputerDirectory,
  isCloudComputer,
  isLocalComputer,
  nextComputerName as pickNextComputerName,
} from "../../computer-directory/contract";
import "./computersPage.css";

export interface UnifiedComputerAgentsController {
  readonly topAlerts: ReactNode;
  readonly hasAnyComputerOrPending: boolean;
  /** The account has an Agent it can use from any reachable computer. */
  readonly hasSharedAgents: boolean;
  /** Agents panel (with trailing dashed install card) for a computer; null when it has nothing to show. */
  renderComputerAgents(computer: Computer): ReactNode;
  /** Header install button of a computer without Agents that can already use the ones installed elsewhere. */
  renderInstallAction(computer: Computer): ReactNode;
  /** Agents panel (with dashed install card) for a computer that runs no Agents (e.g. local computer). */
  renderWorkspaceAgents(workspace: WorkspaceComputer, displayName: string): ReactNode;
  /** Cloud Computers not yet in the listed computer directory, with their Agents. */
  renderUnlistedComputerUnits(listedComputerIds: ReadonlySet<string>): ReactNode;
}

/** An Agent queued for a computer that is still being created. */
function WaitingAgentCard({
  agentKey,
  label,
  listItem,
}: {
  agentKey: string;
  label: string;
  listItem: boolean;
}) {
  const { t } = useDokodI18n();
  return (
    <div role={listItem ? "listitem" : undefined} className="min-w-0">
      <article
        data-agent={agentKey.trim().toLowerCase().replace(/[_\s]+/gu, "-")}
        data-installing="true"
        aria-label={label}
        className="dokod-agent-card flex h-full w-full max-w-full min-w-0 select-none flex-col justify-start"
      >
        <div
          className="dokod-agent-head relative flex min-w-0 items-center gap-2"
        >
          <span className="dokod-agent-avatar-ring shrink-0">
            <AgentTileAvatar agentKey={agentKey} label={label} size={22} />
          </span>
          <div
              className="dokod-agent-title-group flex min-w-0 flex-1 flex-col justify-center"
          >
            <div className="dokod-agent-title-row flex min-w-0 items-center gap-1.5">
              <h3 className="dokod-agent-title m-0 min-w-0 flex-1 truncate">
                {label}
              </h3>
              <span
                role="status"
                data-tone="running"
                className="dokod-agent-quiet-status shrink-0"
              >
                <StatusDot tone="brand" size="xs" pulse />
                <span>{t("computers.management.card.waitingShort")}</span>
              </span>
            </div>
          </div>
        </div>
        <div className="dokod-agent-brain-bar">
          <InstallationStatusIndicator
            layout="card"
            phase="waking"
            label={t("computers.computer.page.waitingForComputer")}
            meta="1/3"
          />
        </div>
      </article>
    </div>
  );
}

function parseAgentRefKey(key: string): AgentRef | null {
  if (!key) return null;
  try {
    const parsed: unknown = JSON.parse(key);
    if (
      Array.isArray(parsed) &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string"
    ) {
      return { computerId: parsed[0], agentKey: parsed[1] };
    }
  } catch {
    return null;
  }
  return null;
}

interface VisibleAgentCard {
  readonly computer: Computer;
  readonly computerId: string;
  readonly agentKey: string;
}

function cardKey(entry: { computerId: string; agentKey: string }): string {
  return agentRefKey({ computerId: entry.computerId, agentKey: entry.agentKey });
}

/** Recovers in-progress installation actions for a running computer with no visible cards yet. */
function RunningComputerActionWatcher({
  management,
  computerId,
  directoryReady,
}: {
  management: AgentManagementService;
  computerId: string;
  directoryReady: boolean;
}) {
  useEffect(() => {
    if (!directoryReady) return;
    const first = management.agents(computerId)[0];
    if (!first) return;
    return first.watch();
  }, [management, computerId, directoryReady]);
  return null;
}

/**
 * Holds the Agent state of the Agents & Computers page (install dialog, config
 * drawer, per-computer Agent cards) and hands its children what they render.
 */
export function ComputersPage({
  management,
  onOpenAssistantSettings,
  assistantRouterAgents,
  children,
}: {
  management: AgentManagementService;
  onOpenAssistantSettings?: () => void;
  assistantRouterAgents?: AssistantRouterAgents | null;
  children: (controller: UnifiedComputerAgentsController) => ReactNode;
}) {
  const { t } = useDokodI18n();
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const state = usePaneSnapshot(management.store);
  const computersService = useService(IComputers);
  const computersState = usePaneSnapshot(computersService.store);
  const workbench = useService(IAgentWorkbench);
  const view = usePaneSnapshot(workbench.view.store);
  const workspaceCatalog = useService(IWorkspaceCatalog);
  const workspaceState = usePaneSnapshot(workspaceCatalog.store);
  const computerDirectory = useService(IComputerDirectory);
  const directoryState = usePaneSnapshot(computerDirectory.store);
  const workRegionService = useService(IWorkRegion);
  const routingDialog = useAssistantDispatchPreferencesDialog();

  const warmWorkRegion = useCallback(() => {
    void workRegionService.load();
  }, [workRegionService]);

  useEffect(() => {
    void workRegionService.load();
  }, [workRegionService]);

  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [installInitialLocalExpanded, setInstallInitialLocalExpanded] = useState(false);
  const [installPreferredComputerId, setInstallPreferredComputerId] = useState<string | undefined>(undefined);
  const [installTargetComputerName, setInstallTargetComputerName] = useState<string | undefined>(undefined);
  const [createOpen, setCreateOpen] = useState(false);
  const [createSession, setCreateSession] = useState(0);
  const [drawerRef, setDrawerRef] = useState<AgentRef | null>(null);
  const [spotlightCard, setSpotlightCard] = useState<{
    key: string;
    nonce: number;
  } | null>(null);
  const agentSpotlight = usePaneSnapshot(agentSpotlightStore);
  const [offlineLoginToken, setOfflineLoginToken] = useState<
    number | undefined
  >(undefined);
  const [officialTabToken, setOfficialTabToken] = useState<
    number | undefined
  >(undefined);
  const nextOfficialTabTokenRef = useRef(0);
  const openAgentConfig = useCallback(
    (
      managed: ManagedAgent,
      online: boolean,
      options?: {
        startOfficialLogin?: boolean;
        focusOfficial?: boolean;
        firstInstall?: boolean;
        userInitiated?: boolean;
      },
    ) => {
      const startOfficialLogin = Boolean(options?.startOfficialLogin);
      const focusOfficial = Boolean(options?.focusOfficial || startOfficialLogin);
      const firstInstall = Boolean(options?.firstInstall);
      const loginInProgress =
        managed.account.store.login?.state === "pending" ||
        managed.account.store.busy === "login";
      if (!firstInstall && !loginInProgress) computersService.cancelFirstInstallLogin();
      setInstallDialogOpen(false);
      workspaceCatalog.select("");
      computersService.select(managed.ref.computerId);
      management.focus(managed.ref);
      setDrawerRef(managed.ref);
      if (focusOfficial) {
        setOfficialTabToken(++nextOfficialTabTokenRef.current);
      } else {
        setOfficialTabToken(undefined);
      }
      setOfflineLoginToken(undefined);
      if (startOfficialLogin) {
        if (options?.userInitiated !== false || isDesktopShell()) {
          void startOfficialLoginWithAutoOpen(managed.account, { mode: "default", online }).catch(
            () => undefined,
          );
        } else if (online) {
          void managed.account.startDefaultLogin();
        } else if (managed.account.store.loginMethods.length === 1) {
          void managed.account.startLogin(managed.account.store.loginMethods[0]!.id);
        }
      }
    },
    [computersService, management, workspaceCatalog],
  );

  const computers = directoryState.directory.computers;
  const pendingComputer = computersState.pendingComputer;
  const directoryReady = state.directory.phase === "ready";
  const firstInstallLogin = computersState.firstInstallLogin;
  const firstInstallAgent = firstInstallLogin &&
    state.agentsByComputer[firstInstallLogin.computerId]?.[firstInstallLogin.agentKey];

  useEffect(() => {
    const normalizedPath = pathname.replace(/^\/workbench(?=\/|$)/, "").replace(/\/+$/, "");
    const onTargetRoute =
      normalizedPath === "/computers" || normalizedPath === "/workspaces";
    if (!onTargetRoute || !firstInstallLogin ||
        !directoryReady || !firstInstallAgent || !isInstalled(firstInstallAgent.management.state)) return;
    const computer = computers.find(({ computerId }) => computerId === firstInstallLogin.computerId);
    if (!computer) return;
    const target = computersService.consumeFirstInstallLogin();
    if (!target) return;
    const managed = management.agent(target);
    openAgentConfig(managed, computerOnline(computer), {
      startOfficialLogin: managed.account.store.login?.state !== "pending",
      focusOfficial: true,
      firstInstall: true,
      userInitiated: false,
    });
  }, [computers, computersService, firstInstallLogin, firstInstallAgent, directoryReady, management, openAgentConfig, pathname]);

  const computerTitleOf = useCallback(
    (computer: Computer) => computerTitle(computer, computers),
    [computers],
  );

  const agentsDirectoryLoading = !directoryReady && !state.directory.error;
  const routerProfileLoading = Boolean(assistantRouterAgents?.loading);
  const loading =
    (agentsDirectoryLoading && Object.keys(state.agentsByComputer).length === 0) ||
    routerProfileLoading;
  useSurfaceBootReady(!loading, !directoryReady && Boolean(state.directory.error));
  const createDisabled =
    !!pendingComputer ||
    directoryState.activity.creating ||
    !!directoryState.activity.deletingId;
  const createError = computersState.createError || directoryState.activity.createError;
  // A plan or usage limit is a warning, not a fault.
  const createLimited = directoryState.activity.createLimitReached || Boolean(directoryState.activity.createRefusal);
  const labelOf = useCallback(
    (agentKey: string) => {
      for (const computer of computers) {
        if (!state.agentsByComputer[computer.computerId]?.[agentKey]) continue;
        try {
          return management.agent({ computerId: computer.computerId, agentKey }).label;
        } catch {
          break;
        }
      }
      return agentDisplayName(agentKey, undefined, state.directory.catalog);
    },
    [computers, state.directory.catalog, state.agentsByComputer, management],
  );

  // Warm the account-level model source catalog (Server-authority read, never wakes sandboxes)
  // so opening any Agent detail drawer renders immediately without row insertion jitter.
  useEffect(() => {
    void management.refreshSourceCatalog({ force: false });
  }, [management]);

  // Sync deep-link focus (e.g. from /computers?computer=...&agent=...) and browser Back/Forward into the config drawer.
  useEffect(() => {
    if (!state.focusedAgentKey) {
      setDrawerRef(null);
      setOfflineLoginToken(undefined);
      setOfficialTabToken(undefined);
      return;
    }
    const parsed = parseAgentRefKey(state.focusedAgentKey);
    if (!parsed) return;
    const entry = state.agentsByComputer[parsed.computerId]?.[parsed.agentKey];
    if (!entry || !isInstalled(entry.management.state)) return;
    const computer = computers.find(({ computerId }) => computerId === parsed.computerId);
    const intent = computer ? (management.consumeFocusIntent?.(parsed) ?? null) : null;
    if (intent && computer) {
      openAgentConfig(management.agent(parsed), computerOnline(computer), {
        focusOfficial: intent.tab === "official",
        startOfficialLogin: Boolean(intent.startOfficialLogin),
        userInitiated: false,
      });
      return;
    }
    setDrawerRef(parsed);
  }, [
    state.focusedAgentKey,
    state.focusRevision,
    state.agentsByComputer,
    computers,
    management,
    openAgentConfig,
  ]);

  // Opening a Computer detail drawer always closes the Agent drawer.
  const selectedWorkspaceId = workspaceState.view?.computerId ?? "";
  useEffect(() => {
    if (selectedWorkspaceId) {
      setDrawerRef(null);
      setOfflineLoginToken(undefined);
      setOfficialTabToken(undefined);
    }
  }, [selectedWorkspaceId]);

  const visibleCards = useMemo<VisibleAgentCard[]>(() => {
    const cards: VisibleAgentCard[] = [];
    for (const computer of computers) {
      const agents = state.agentsByComputer[computer.computerId] ?? {};
      for (const [agentKey, entry] of Object.entries(agents)) {
        const active =
          isInstalled(entry.management.state) ||
          entry.management.state === "failed" ||
          // A refused install leaves nothing on the computer; its card says why.
          Boolean(entry.error) ||
          entry.operation.phase !== "idle" ||
          actionPending(entry.action);
        if (!active) continue;
        cards.push({ computer, computerId: computer.computerId, agentKey });
      }
    }
    return cards.sort((left, right) =>
      compareAgentKeys(left.agentKey, right.agentKey, state.directory.catalog),
    );
  }, [computers, state.agentsByComputer, state.directory.catalog]);

  const readyAgentCount = useMemo(
    () => countReadyAgents(computers, state.agentsByComputer),
    [computers, state.agentsByComputer],
  );

  const usableAgents = useMemo(
    () =>
      sharedAgents(computers, state.agentsByComputer, (left, right) =>
        compareAgentKeys(left, right, state.directory.catalog),
      ),
    [computers, state.agentsByComputer, state.directory.catalog],
  );

  const orderedCards = useMemo(() => {
    const ordered = preferenceOrder(visibleCards, view.agentOrder, cardKey);
    if (!assistantRouterAgents) return ordered;
    const primaryIndex = ordered.findIndex(
      (entry) => sameAgentRef(assistantRouterAgents.primary, entry),
    );
    if (primaryIndex <= 0) return ordered;
    return [
      ordered[primaryIndex]!,
      ...ordered.slice(0, primaryIndex),
      ...ordered.slice(primaryIndex + 1),
    ];
  }, [assistantRouterAgents, visibleCards, view.agentOrder]);

  const cardsByComputer = useMemo(() => {
    const map = new Map<string, VisibleAgentCard[]>();
    for (const entry of orderedCards) {
      const list = map.get(entry.computerId) ?? [];
      list.push(entry);
      map.set(entry.computerId, list);
    }
    return map;
  }, [orderedCards]);

  useEffect(() => {
    const targetKey = agentSpotlight.agentRefKey;
    const nonce = agentSpotlight.nonce;
    if (!targetKey) return;
    const exists = visibleCards.some((entry) => cardKey(entry) === targetKey);
    if (!exists) return;
    setSpotlightCard({ key: targetKey, nonce });
    clearAgentSpotlight(nonce);
  }, [agentSpotlight.agentRefKey, agentSpotlight.nonce, visibleCards]);

  // Running computers with 0 visible cards still recover any in-progress installation action.
  const unwatchedRunningComputers = useMemo(
    () =>
      computers.filter(
        (computer) =>
          (computerOnline(computer) || computerStarting(computer)) &&
          !cardsByComputer.has(computer.computerId),
      ),
    [computers, cardsByComputer],
  );

  const drawerTarget = useMemo(() => {
    if (!drawerRef) return null;
    const computer = computers.find((item) => item.computerId === drawerRef.computerId);
    if (!computer) return null;
    const entry = state.agentsByComputer[drawerRef.computerId]?.[drawerRef.agentKey];
    if (!entry || !isInstalled(entry.management.state)) return null;
    try {
      const managed = management.agent(drawerRef);
      return { computer, managed };
    } catch {
      return null;
    }
  }, [drawerRef, computers, state.agentsByComputer, management]);

  const [retainedDrawerTarget, setRetainedDrawerTarget] =
    useState<typeof drawerTarget>(drawerTarget);
  useEffect(() => {
    if (drawerTarget) {
      setRetainedDrawerTarget(drawerTarget);
      return;
    }
    if (retainedDrawerTarget) {
      const timer = window.setTimeout(() => {
        setRetainedDrawerTarget(null);
      }, 300);
      return () => window.clearTimeout(timer);
    }
  }, [drawerTarget, retainedDrawerTarget]);
  const activeDrawerTarget = drawerTarget ?? retainedDrawerTarget;

  useEffect(() => {
    if (!drawerRef || !computersState.firstInstallSignedIn || !sameAgentRef(drawerRef, computersState.firstInstallSignedIn)) return;
    computersService.consumeFirstInstallSignedIn();
    setDrawerRef(null);
    setOfflineLoginToken(undefined);
    management.focus();
  }, [computersService, computersState.firstInstallSignedIn, drawerRef, management]);

  // The conversation goes on by itself; the drawer must not still be open on the next visit.
  const resumedHome = useRef(computersState.firstInstallResumeHome);
  useEffect(() => {
    if (resumedHome.current === computersState.firstInstallResumeHome) return;
    resumedHome.current = computersState.firstInstallResumeHome;
    setDrawerRef(null);
    setOfflineLoginToken(undefined);
  }, [computersState.firstInstallResumeHome]);

  const focusedComputerFromQuery = useMemo(() => {
    const computerId = new URLSearchParams(search).get("computer")?.trim();
    if (!computerId) return null;
    return computers.find((item) => item.computerId === computerId) ?? null;
  }, [search, computers]);

  const sectionTitleForDoc = t("agent.navigation.labels.unifiedAgentComputers");

  useSurfaceDocumentTitle(
    drawerTarget
      ? formatEntityDocumentTitle(
          drawerTarget.managed.label,
          sectionTitleForDoc,
        )
      : focusedComputerFromQuery
        ? formatEntityDocumentTitle(
            computerTitleOf(focusedComputerFromQuery),
            sectionTitleForDoc,
          )
        : null,
  );

  // The computer being created is the first computer that was not there before.
  const pendingComputerId = pendingComputer
    ? (computers.find(
        (computer) => isCloudComputer(computer.kind) && !pendingComputer.existingComputerIds.includes(computer.computerId),
      )?.computerId ?? "")
    : "";

  useEffect(() => {
    if (!pendingComputer || !pendingComputerId) return;
    const visible = new Set(
      (cardsByComputer.get(pendingComputerId) ?? []).map((entry) => entry.agentKey),
    );
    if (
      pendingComputer.agentKeys.length > 0 &&
      pendingComputer.agentKeys.every((agentKey) => visible.has(agentKey))
    ) {
      computersService.clearPendingComputer();
    }
  }, [computersService, cardsByComputer, pendingComputer, pendingComputerId]);

  const nextComputerName = useMemo(
    () =>
      pickNextComputerName(
        new Set(computers.map(computerTitleOf)),
        (number) => t("computers.computer.name", { number }),
      ),
    [computers, computerTitleOf, t],
  );

  const createComputerWithAgents = useCallback(
    (agentKeys: readonly string[], name: string, openLoginAfterInstall = false) =>
      computersService.createComputerWithAgents(agentKeys, name, {
        openLoginAfterInstall,
      }),
    [computersService],
  );

  const openNewComputer = useCallback(
    () => {
      computersService.prepareCreate();
      setCreateSession((session) => session + 1);
      setCreateOpen(true);
    },
    [computersService],
  );
  // Loaded with the page, so that the first "New computer" click opens the dialog at once.
  useEffect(() => {
    void preloadNewComputerDialog().catch(() => undefined);
  }, []);
  // An account that may not create Cloud Computers is shown how to connect a local one instead.
  const { canCreate: cloudAllowed } = usePaneSnapshot(cloudComputerAccessStore);
  const addComputerDialog = useCreateWorkspaceDialog();
  useEffect(() => {
    if (cloudAllowed || !createOpen) return;
    setCreateOpen(false);
    addComputerDialog?.open("local");
  }, [addComputerDialog, cloudAllowed, createOpen]);

  useEffect(() => {
    const normalizedPath = pathname.replace(/^\/workbench(?=\/|$)/, "").replace(/\/+$/, "");
    const onTargetRoute =
      normalizedPath === "/computers" || normalizedPath === "/workspaces";
    if (!onTargetRoute) {
      // The page stays mounted behind the next one, where a dialog still loading would otherwise open.
      setCreateOpen(false);
      return;
    }
    const params = new URLSearchParams(search);
    const action = params.get("action");
    if (action === "create") {
      params.delete("action");
      openNewComputer();
      void navigate({ pathname: normalizedPath, search: params.toString(), hash }, { replace: true });
      return;
    }
    if (action === "install" || action === "install-local") {
      params.delete("action");
      computersService.prepareCreate();
      setInstallPreferredComputerId(undefined);
      setInstallInitialLocalExpanded(action === "install-local");
      setInstallDialogOpen(true);
      void navigate({ pathname, search: params.toString(), hash }, { replace: true });
    }
  }, [pathname, search, hash, navigate, openNewComputer, computersService]);

  const installOn = (computerId: string, agentKey: string) => {
    return computersService.installAgent({ computerId, agentKey });
  };

  const reorderComputerCards = (computerId: string, reorderedComputerItems: VisibleAgentCard[]) => {
    const nextKeys: string[] = [];
    let inserted = false;
    for (const item of orderedCards) {
      if (item.computerId === computerId) {
        if (!inserted) {
          inserted = true;
          for (const computerItem of reorderedComputerItems) {
            nextKeys.push(cardKey(computerItem));
          }
        }
      } else {
        nextKeys.push(cardKey(item));
      }
    }
    if (!inserted) {
      for (const computerItem of reorderedComputerItems) {
        nextKeys.push(cardKey(computerItem));
      }
    }
    workbench.view.setAgentOrder(nextKeys);
  };

  const handleReturnToDoko = useCallback(() => {
    workbench.navigate("home");
  }, [workbench]);

  const waitingAgents = useMemo(() => {
    if (!pendingComputer) return [];
    const visible = pendingComputerId
      ? new Set(
          (cardsByComputer.get(pendingComputerId) ?? []).map((entry) => entry.agentKey),
        )
      : new Set<string>();
    return pendingComputer.agentKeys
      .filter((agentKey) => !visible.has(agentKey))
      .map((agentKey) => ({ agentKey }));
  }, [cardsByComputer, pendingComputer, pendingComputerId]);

  const hasExistingAgents = orderedCards.length + waitingAgents.length > 0;

  const firstTimeOnboardingStrip = useComputersOnboardingStrip({
    workbench,
    computers,
    pendingComputer,
    orderedCards,
    agentsByComputer: state.agentsByComputer,
    directoryReady,
    readyAgentCount,
    chatSetup: computersState.chatSetup,
    t,
  });

  const preloadInstallAgent = useCallback(() => {
    void preloadInstallAgentDialog();
    warmWorkRegion();
  }, [warmWorkRegion]);

  const renderCard = (
    entry: VisibleAgentCard,
    wrapHandle: (content: ReactNode) => ReactNode,
    canReorderScope: boolean,
  ) => {
    const managed = management.agent({
      computerId: entry.computerId,
      agentKey: entry.agentKey,
    });
    const key = cardKey(entry);
    const focused =
      state.focusedAgentKey === key ||
      (drawerRef?.computerId === entry.computerId &&
        drawerRef.agentKey === entry.agentKey);
    const computerTitle = computerTitleOf(entry.computer);
    return (
      <AgentCard
        computer={entry.computer}
        computerName={computerTitle}
        dispatchable={usableAgents.hosts.some(
          (host) => host.computerId === entry.computerId && host.agentKeys.includes(entry.agentKey),
        )}
        managed={managed}
        directoryReady={directoryReady}
        focused={focused}
        canReorder={canReorderScope}
        spotlightNonce={
          spotlightCard?.key === key ? spotlightCard.nonce : undefined
        }
        assistantRole={resolveAssistantAgentRole(
          { computerId: entry.computerId, agentKey: entry.agentKey },
          assistantRouterAgents,
        )}
        suppressLoginToast={sameAgentRef(drawerRef, entry)}
        onOpenAssistantSettings={onOpenAssistantSettings}
        onReturnToDoko={handleReturnToDoko}
        onSwitchPrimaryAgent={
          routingDialog?.openPrimaryRouter
            ? () => routingDialog.openPrimaryRouter?.()
            : null
        }
        onPreloadPrimaryAgent={routingDialog?.preloadPrimaryRouter}
        wrapDragHandle={wrapHandle}
        onOpenConfig={(options) =>
          openAgentConfig(managed, computerOnline(entry.computer), {
            startOfficialLogin: options?.startOfficialLogin,
            focusOfficial: options?.focusOfficial,
          })
        }
      />
    );
  };

  const overlays = (
    <>
      {createSession > 0 ? (
        <NewComputerDialogGate
          key={createSession}
          open={createOpen && cloudAllowed}
          onOpenChange={setCreateOpen}
          management={management}
          labelOf={labelOf}
          nextComputerName={nextComputerName}
          createDisabled={createDisabled}
          onCreate={(agentKeys, name, workRegion) => void computersService.createComputerWithAgents(agentKeys, name, { workRegion })}
        />
      ) : null}

      {activeDrawerTarget ? (
        <AgentConfigDrawer
          open={drawerTarget !== null}
          onOpenChange={(open) => {
            if (!open) {
              const loginInProgress =
                activeDrawerTarget.managed.account.store.login?.state === "pending" ||
                activeDrawerTarget.managed.account.store.busy === "login";
              if (!loginInProgress) computersService.cancelFirstInstallLogin();
              setDrawerRef(null);
              setOfflineLoginToken(undefined);
              setOfficialTabToken(undefined);
              management.focus();
            }
          }}
          computer={activeDrawerTarget.computer}
          computerName={computerTitleOf(activeDrawerTarget.computer)}
          computerKind={activeDrawerTarget.computer.kind}
          computerWorkRegion={activeDrawerTarget.computer.workRegion}
          managed={activeDrawerTarget.managed}
          management={management}
          offlineLoginRequestToken={offlineLoginToken}
          officialTabRequestToken={officialTabToken}
          onSwitchToOfficial={
            routingDialog?.switchActiveModelToOfficial
              ? () => routingDialog.switchActiveModelToOfficial!(activeDrawerTarget.managed.ref)
              : undefined
          }
        />
      ) : null}
    </>
  );

  const openSharedInstallDialog = (options?: {
    preferredComputerId?: string;
    targetComputerName?: string;
    localExpanded?: boolean;
  }) => {
    preloadInstallAgent();
    computersService.prepareCreate();
    setInstallPreferredComputerId(options?.preferredComputerId);
    setInstallTargetComputerName(options?.targetComputerName);
    setInstallInitialLocalExpanded(Boolean(options?.localExpanded));
    setInstallDialogOpen(true);
  };

  const renderInstallFlatCardForComputer = (
    preferredComputerId: string | undefined,
    listItem: boolean,
    options?: {
      readonly hasExistingAgentsOnComputer?: boolean;
      readonly targetComputerName?: string;
      readonly localExpanded?: boolean;
      readonly testId?: string;
    },
  ) => (
    <InstallAgentFlatCard
      testId={options?.testId}
      onRequestOpen={() => {
        openSharedInstallDialog({
          preferredComputerId,
          targetComputerName: options?.targetComputerName,
          localExpanded: options?.localExpanded,
        });
      }}
      onPrepareCreate={() => {
        setInstallInitialLocalExpanded(false);
        computersService.prepareCreate();
      }}
      hasExistingAgents={options?.hasExistingAgentsOnComputer ?? hasExistingAgents}
      listItem={listItem}
      onWarmWorkRegion={warmWorkRegion}
    />
  );

  const installableKinds = installableAgentKinds(
    state.directory.catalog,
    computers,
    state.agentsByComputer,
    labelOf,
  );

  const renderAgentGridSkeleton = (count = 2) => (
    <div
      className="dokod-agent-grid"
      role="status"
      aria-busy="true"
      aria-label={t("computers.computer.page.loadingComputers")}
    >
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="dokod-agent-card flex w-full min-w-0 flex-col justify-start"
        >
          <div className="dokod-agent-head flex items-center gap-2.5">
            <Skeleton className="size-7 shrink-0 rounded-full" />
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="ml-auto h-3.5 w-10 rounded-sm" />
          </div>
          <div className="dokod-agent-brain-bar">
            <div className="flex min-h-[36px] flex-col justify-center gap-1.5">
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3.5 w-2/3" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );

  const renderWorkspaceAgents = (
    workspace: WorkspaceComputer,
    displayName: string,
  ): ReactNode => {
    const showSkeleton = agentsDirectoryLoading && workspace.kind !== "local";
    return (
      <div
        className="dokod-computer-unit__agents-panel"
        data-testid={`unified-workspace-agents-${workspace.computerId}`}
        data-agent-count={showSkeleton ? 2 : 1}
      >
        {showSkeleton ? (
          renderAgentGridSkeleton()
        ) : (
          <div className="dokod-agent-grid">
            {renderInstallFlatCardForComputer(undefined, false, {
              hasExistingAgentsOnComputer: false,
              targetComputerName: displayName,
              localExpanded: workspace.kind === "local",
              testId: `unified-workspace-install-agent-${workspace.computerId}`,
            })}
          </div>
        )}
      </div>
    );
  };

  // A computer without Agents can already use the shared ones, so installing is a small header action.
  const installsFromHeader = (computer: Computer) =>
    directoryReady &&
    usableAgents.agentKeys.length > 0 &&
    !cardsByComputer.has(computer.computerId) &&
    !(waitingAgents.length > 0 && computer.computerId === pendingComputerId);

  const stopCardEvent = (event: { stopPropagation(): void }) => event.stopPropagation();
  const renderInstallAction = (computer: Computer): ReactNode =>
    installsFromHeader(computer) ? (
      <Button
        type="button"
        variant="outline"
        size="xs"
        className="dokod-computer-unit__install"
        data-testid={`unified-computer-install-agent-${computer.computerId}`}
        onPointerEnter={preloadInstallAgent}
        onFocus={preloadInstallAgent}
        onPointerDown={stopCardEvent}
        onMouseDown={stopCardEvent}
        onTouchStart={stopCardEvent}
        onClick={(event) => {
          event.stopPropagation();
          openSharedInstallDialog({ preferredComputerId: computer.computerId });
        }}
      >
        <AddIcon aria-hidden size={13} />
        {t(
          isLocalComputer(computer.kind)
            ? "agent.unifiedPage.installOnMacAction"
            : "agent.unifiedPage.installHereAction",
        )}
      </Button>
    ) : null;

  const renderComputerAgents = (computer: Computer): ReactNode => {
    const computerCards = cardsByComputer.get(computer.computerId) ?? [];
    const computerWaiting =
      pendingComputer && computer.computerId === pendingComputerId ? waitingAgents : [];
    const computerCanReorder = computerCards.length >= 2;
    const computerTotalCount = computerCards.length + computerWaiting.length;
    const waitingKeys = new Set(computerWaiting.map((item) => item.agentKey));
    const hasRemainingInstallable =
      installableKinds.length === 0 ||
      installableKinds.some(
        (kind) =>
          !waitingKeys.has(kind.agentKey) &&
          computerAgentStatus(state.agentsByComputer, computer.computerId, kind.agentKey) ===
            "available",
      );
    const showSkeleton =
      (agentsDirectoryLoading && computerTotalCount === 0) ||
      (routerProfileLoading && computerCards.length > 0);
    const skeletonCount =
      computerCards.length > 0 ? Math.min(computerCards.length, 4) : 2;
    const gridTileCount = showSkeleton
      ? skeletonCount
      : computerTotalCount + (directoryReady && hasRemainingInstallable ? 1 : 0);
    const computerFault = computer.startupErrorCode === "START_REGION_NO_CAPACITY";
    const installInHeader = installsFromHeader(computer);
    if (installInHeader && !computerFault) return null;

    return (
      <div
        className="dokod-computer-unit__agents-panel"
        data-testid={`unified-computer-agents-${computer.computerId}`}
        data-agent-count={gridTileCount}
      >
        {computerFault ? (
          <div className="dokod-computer-unit__agents-head">
            <span
              role="alert"
              data-tone="error"
              data-testid={`computer-fault-notice-${computer.computerId}`}
              className="dokod-computer-unit__notice"
            >
              <StatusDot tone="amber" size="xs" />
              <span>{t("common.workRegion.noCapacity")}</span>
            </span>
          </div>
        ) : null}

        {showSkeleton ? (
          renderAgentGridSkeleton(skeletonCount)
        ) : computerTotalCount === 0 ? (
          directoryReady && hasRemainingInstallable && !installInHeader ? (
            <div
              className="dokod-agent-grid"
              data-testid={`unified-empty-agents-${computer.computerId}`}
            >
              {renderInstallFlatCardForComputer(computer.computerId, false, {
                hasExistingAgentsOnComputer: false,
                testId: `unified-computer-install-agent-${computer.computerId}`,
              })}
            </div>
          ) : null
        ) : (
          <SortableGrid<VisibleAgentCard>
            items={computerCards}
            getId={cardKey}
            label={`${computerTitleOf(computer)} - ${t("agent.unifiedPage.hostedAgentsLabel")}`}
            className="dokod-agent-grid"
            itemLabel={(entry) =>
              `${labelOf(entry.agentKey)} - ${computerTitleOf(entry.computer)}`
            }
            itemAsHandle={computerCanReorder}
            onChange={(items) => reorderComputerCards(computer.computerId, items)}
            footer={
              computerWaiting.length > 0 || hasRemainingInstallable ? (
                <>
                  {computerWaiting.map((item) => (
                    <WaitingAgentCard
                      key={`waiting-${item.agentKey}`}
                      agentKey={item.agentKey}
                      label={labelOf(item.agentKey)}
                      listItem={!computerCanReorder}
                    />
                  ))}
                  {hasRemainingInstallable
                    ? renderInstallFlatCardForComputer(computer.computerId, !computerCanReorder, {
                        hasExistingAgentsOnComputer: computerTotalCount > 0,
                        testId: `unified-computer-install-agent-${computer.computerId}`,
                      })
                    : null}
                </>
              ) : undefined
            }
            renderItem={(entry, wrapHandle) =>
              renderCard(entry, wrapHandle, computerCanReorder)
            }
          />
        )}
      </div>
    );
  };

  const renderUnlistedComputerUnits = (
    listedComputerIds: ReadonlySet<string>,
  ): ReactNode => {
    const unlisted = computers.filter(
      (computer) => !listedComputerIds.has(computer.computerId),
    );
    const showOptimisticBoot = Boolean(pendingComputer && !pendingComputerId);
    if (unlisted.length === 0 && !showOptimisticBoot) return null;

    return (
      <>
        {unlisted.map((computer) => {
          const agentsPanel = renderComputerAgents(computer);
          return (
            <div
              key={`unlisted-${computer.computerId}`}
              data-testid="unified-computer-unit"
              data-computer-id={computer.computerId}
              className="dokod-computer-unit"
            >
              <div className="dokod-computer-unit__unpaired-head">
                <span className="dokod-computer-unit__unpaired-title">
                  <StatusDot
                    tone="neutral"
                    emphasis={computerOnline(computer) ? "strong" : "default"}
                    size="xs"
                    pulse={computerBooting(computer)}
                  />
                  <span>
                    {computerBooting(computer)
                      ? t("computers.computer.page.creatingComputerAria", {
                          computer: computerTitleOf(computer),
                        })
                      : computerTitleOf(computer)}
                  </span>
                </span>
                {renderInstallAction(computer)}
              </div>
              {agentsPanel ? (
                <div className="dokod-computer-unit__agents">{agentsPanel}</div>
              ) : null}
            </div>
          );
        })}
        {showOptimisticBoot && pendingComputer ? (
          <div
            key={`boot-${pendingComputer.cardKey}`}
            data-testid="unified-computer-unit"
            className="dokod-computer-unit"
          >
            <div
              role="status"
              data-testid={`computer-boot-banner-${pendingComputer.cardKey}`}
              className="dokod-computer-unit__unpaired-head"
            >
              <span className="dokod-computer-unit__unpaired-title">
                <StatusDot tone="neutral" size="xs" pulse />
                <span>
                  {t("computers.computer.page.creatingComputerAria", {
                    computer: pendingComputer.name,
                  })}
                </span>
              </span>
            </div>
            <div className="dokod-computer-unit__agents">
              <div
                className="dokod-computer-unit__agents-panel"
                data-agent-count={waitingAgents.length}
              >
                <div className="dokod-agent-grid">
                  {waitingAgents.map((item) => (
                    <WaitingAgentCard
                      key={`waiting-${item.agentKey}`}
                      agentKey={item.agentKey}
                      label={labelOf(item.agentKey)}
                      listItem={false}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </>
    );
  };

  const topAlerts = (
    <>
      {firstTimeOnboardingStrip}
      {computers.length > 1 && usableAgents.agentKeys.length > 0 ? (
        <SharedAgentsBar
          agents={usableAgents}
          labelOf={labelOf}
          hostOf={(computerId) => {
            const host = computers.find((computer) => computer.computerId === computerId)!;
            return { name: computerTitleOf(host), local: isLocalComputer(host.kind) };
          }}
          planOf={(computerId, agentKey) => {
            const entry = state.agentsByComputer[computerId]?.[agentKey];
            return entry?.management.account === "signed_in"
              ? (entry.management.accountPlan ?? "")
              : "";
          }}
          onLocateHost={requestWorkspaceSpotlight}
          onLocateAgent={(computerId, agentKey) =>
            requestAgentSpotlight(cardKey({ computerId, agentKey }))
          }
        />
      ) : null}
      {state.directory.error ? (
        <NoticeBanner tone="danger" icon={null} required>
          <WorkbenchError
            layout="compact"
            className="flex-[1_1_180px]"
            message={state.directory.error}
            retryDisabled={state.directory.refreshing}
            onRetry={() => void management.refresh()}
          />
        </NoticeBanner>
      ) : null}
      {createError && !createLimited ? (
        <NoticeBanner key={createError} tone="danger" icon={null}>
          <WorkbenchError layout="compact" className="flex-[1_1_180px]" message={createError} />
        </NoticeBanner>
      ) : null}
      {createError && createLimited ? (
        <NoticeBanner key={createError} tone={directoryState.activity.createLimitReached ? "warning" : "danger"} role="alert">
          <span className="chat-recovery__text">{t(createError)}</span>
          {directoryState.activity.createRefusal ? (
            <Button type="button" variant="link" size="sm" className="ml-2 h-auto p-0" onPointerEnter={() => preloadPlanUpgrade(directoryState.activity.createRefusal)} onFocus={() => preloadPlanUpgrade(directoryState.activity.createRefusal)} onClick={() => requestPlanUpgrade("computers_page", directoryState.activity.createRefusal)}>
              {t(planUpgradeLabel(directoryState.activity.createRefusal))}
            </Button>
          ) : null}
        </NoticeBanner>
      ) : null}
    </>
  );

  return (
    <>
      {unwatchedRunningComputers.map((computer) => (
        <RunningComputerActionWatcher
          key={computer.computerId}
          management={management}
          computerId={computer.computerId}
          directoryReady={directoryReady}
        />
      ))}
      {children({
        topAlerts,
        hasAnyComputerOrPending: computers.length > 0 || Boolean(pendingComputer),
        hasSharedAgents: usableAgents.agentKeys.length > 0,
        renderComputerAgents,
        renderInstallAction,
        renderWorkspaceAgents,
        renderUnlistedComputerUnits,
      })}
      <InstallAgentDialogGate
        open={installDialogOpen}
        preferredComputerId={installPreferredComputerId}
        preferredComputerName={
          installPreferredComputerId
            ? (() => {
                const target = computers.find((computer) => computer.computerId === installPreferredComputerId);
                return target ? computerTitleOf(target) : undefined;
              })()
            : undefined
        }
        targetComputerName={installTargetComputerName}
        initialLocalExpanded={installInitialLocalExpanded}
        onOpenChange={(nextOpen) => {
          setInstallDialogOpen(nextOpen);
          if (!nextOpen) {
            setInstallInitialLocalExpanded(false);
            setInstallPreferredComputerId(undefined);
            setInstallTargetComputerName(undefined);
          }
        }}
        management={management}
        computers={computers}
        labelOf={labelOf}
        createDisabled={createDisabled}
        createError={computersState.createError}
        onInstall={installOn}
        onCreateForAgent={(agentKey, firstInstall) =>
          createComputerWithAgents([agentKey], nextComputerName, firstInstall)
        }
      />
      {overlays}
    </>
  );
}
