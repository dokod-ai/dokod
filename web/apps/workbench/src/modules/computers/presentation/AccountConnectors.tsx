import "./extensionsSurface.css";
import { memo, startTransition, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { useLocation, useNavigate } from "react-router";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { Empty } from "@dokod/ui-system/components/empty";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { UnderlineTabs } from "@dokod/ui-system/components/underline-tabs";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  ArrowLeftIcon,
  ConnectorLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { PaneVisibilityProvider, usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  ConnectorSolidIcon,
  ConnectorsNavigationIcon,
  SparklesSolidIcon,
} from "../../../shared/WorkbenchSurfaceIcons";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { ICustomMCP } from "../../custom-mcp/contract";
import { CustomMCPAddDialog, CustomMCPServersPanel } from "../../custom-mcp/presentation";
import { IComputers, type ComputersService, type FeishuIntegrations } from "../contract";
import {
  matchesConnector,
  matchesConnectorGuidanceQuery,
  type ConnectorReference,
} from "../domain/connectorGuidance";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import {
  accountConnectorRows,
  enabledConnectorKeys,
  featuredConnectorOrder,
  isFeaturedConnectorKey,
  isNoAuthConnector,
  isTokenAuthorization,
  needsOAuthAuthorization,
  type AccountConnectorRow,
  type ConnectorAccount,
  type ConnectorDirectoryItem,
} from "../domain/connector";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import {
  GitHubConnectionConnectorCard,
  HostedBuiltInConnectorCard,
  HostedBuiltInConnectorList,
} from "./connectors/BuiltInConnectorCards";
import {
  connectorDescription,
  connectorDisplayName,
  feishuDisplayName,
  FEISHU_SEARCH_TEXT,
  GITHUB_DISPLAY_NAME,
  GITHUB_CONNECTION_SEARCH_TEXT,
  LARK_DISPLAY_NAME,
  LARK_SEARCH_TEXT,
  SECTION_PREVIEW_LIMIT,
  formatCategoryLabel,
  isMainCategory,
  mainCategory,
  matchesSearchText,
  selectManagedHostedBuiltIns,
  selectVisibleHostedBuiltIns,
  type HostedBuiltInKind,
} from "./connectors/builtInConnectors";
import { compareLocaleStrings, useDokodI18n } from "../../../i18n";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import { CategoryFilterBar } from "./connectors/CategoryFilterBar";
import {
  ConnectorModals,
  emptyModalState,
  type SharedModalState,
} from "./connectors/ConnectorModals";
import {
  CONNECTOR_ACTION_CLASS,
  CONNECTOR_PRIMARY_ACTION_CLASS,
} from "../../../shared/ConnectorActions";
import { ConnectorRowShell } from "./connectors/ConnectorRowShell";
import { EnabledConnectorRow } from "./connectors/EnabledConnectorRow";
import {
  buildExtensionsPath,
  readExtensionsRoute,
  resolveExtensionsRouteState,
  type ConnectorSegment,
  type ExtensionsRouteState,
  type ExtensionsTab,
} from "./extensionsRoute";

export { GitHubConnectionConnectorCard };

function hasHostedCard(key: string, hasFeishuIntegrations: boolean): boolean {
  return key === "github-connection" || ((key === "feishu" || key === "lark") && hasFeishuIntegrations);
}

/** Top-level `/workbench/extensions` page: Connectors (in-place segments) + Account Skills tabs. */
const LazyAccountSkillsTab = preloadableLazy(() =>
  import("./AccountSkillsTab").then(({ AccountSkillsTab }) => ({ default: AccountSkillsTab })),
);

export function ConnectorsPage({
  feishuIntegrations,
  onAskAssistant,
}: {
  feishuIntegrations?: FeishuIntegrations;
  onAskAssistant?: (prompt: string, target?: "main") => void;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const customMCP = useService(ICustomMCP);
  const shared = usePaneSnapshot(computers.store);
  const skillsState = usePaneSnapshot(computers.accountSkills.store);
  const mcpState = usePaneSnapshot(customMCP.store);
  const location = useLocation();
  const navigate = useNavigate();

  const route = useMemo(
    () => readExtensionsRoute(location.pathname, location.search),
    [location.pathname, location.search],
  );
  const [preservedRoute, setPreservedRoute] = useState<ExtensionsRouteState>(() =>
    resolveExtensionsRouteState(route, { tab: "connectors", segment: "discover" }),
  );
  const routeState = resolveExtensionsRouteState(route, preservedRoute);
  if (routeState !== preservedRoute) {
    setPreservedRoute(routeState);
  }
  const { tab, segment } = routeState;
  const [mountedTabs, setMountedTabs] = useState<ReadonlySet<ExtensionsTab>>(
    () => new Set([tab]),
  );
  useEffect(() => {
    setMountedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, [tab]);

  const [addMCPOpen, setAddMCPOpen] = useState(false);
  const [connectedQuery, setConnectedQuery] = useState("");
  const [customMCPQuery, setCustomMCPQuery] = useState("");
  const scrollRef = useRef<HTMLElement>(null);
  const paneVisible = usePaneVisibility();
  const extensionsActive = paneVisible && route !== null;
  const connectorsVisible = extensionsActive && tab === "connectors";
  const skillsVisible = extensionsActive && tab === "skills";
  const customMCPVisible = connectorsVisible && segment === "custom-mcp";
  const showAddMCPDialog = addMCPOpen && customMCPVisible;

  useEffect(() => {
    if (!customMCPVisible && addMCPOpen) {
      setAddMCPOpen(false);
    }
  }, [addMCPOpen, customMCPVisible]);

  useEffect(() => {
    if (extensionsActive) void LazyAccountSkillsTab.preload().catch(() => undefined);
  }, [extensionsActive]);

  useEffect(() => {
    void computers.openConnectors();
    void customMCP.loadServers();
  }, [computers, customMCP]);

  const githubStatus = shared.githubConnection.connection?.status;
  useEffect(() => {
    if (connectorsVisible && githubStatus === "connected") {
      void computers.verifyGitHubConnection();
    }
  }, [computers, connectorsVisible, githubStatus]);

  useEffect(() => {
    if (!skillsVisible) return;
    computers.accountSkills.setListActive(true);
    return () => computers.accountSkills.setListActive(false);
  }, [computers, skillsVisible]);

  const listPhase =
    tab === "skills"
      ? skillsState.phase
      : segment === "custom-mcp"
        ? mcpState.phase
        : shared.accountConnectors.phase;
  useSurfaceBootReady(listPhase !== "idle" && listPhase !== "loading", listPhase === "error");

  const scrollToTop = useCallback(() => {
    scrollRef.current?.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, []);

  const enabledRows = useMemo(() => {
    const rows = accountConnectorRows({
      directoryItems: shared.directory.items,
      accountConnectors: shared.accountConnectors.items,
    });
    return rows.filter((row) => !hasHostedCard(row.key, Boolean(feishuIntegrations)));
  }, [shared.directory.items, shared.accountConnectors.items, feishuIntegrations]);

  const githubConnection = shared.githubConnection.connection;
  const githubManaged = Boolean(
    githubConnection?.status === "connected" ||
      githubConnection?.status === "reauth_required" ||
      shared.githubConnection.busy === "authorize",
  );
  const managedHostedBuiltIns = useMemo(
    () => selectManagedHostedBuiltIns({ githubManaged, feishuIntegrations }),
    [githubManaged, feishuIntegrations],
  );

  const connectedSegmentCount =
    managedHostedBuiltIns.length + enabledRows.length;

  const connectorSegmentTabs = useMemo(
    () => [
      {
        value: "discover" as const,
        label: t("computers.connectors.extensions.segmentDiscover"),
      },
      {
        value: "connected" as const,
        label: t("computers.connectors.extensions.segmentConnected"),
        count: connectedSegmentCount > 0 ? connectedSegmentCount : undefined,
      },
      {
        value: "custom-mcp" as const,
        label: t("computers.connectors.extensions.segmentCustomMcp"),
        count: mcpState.servers.length > 0 ? mcpState.servers.length : undefined,
      },
    ],
    [connectedSegmentCount, mcpState.servers.length, t],
  );

  const setTab = (next: ExtensionsTab) => {
    void navigate(buildExtensionsPath(next, segment));
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const setSegment = (next: ConnectorSegment) => {
    void navigate(buildExtensionsPath("connectors", next));
  };

  const activeSearchValue =
    segment === "discover"
      ? shared.directory.q
      : segment === "connected"
        ? connectedQuery
        : customMCPQuery;

  const activeSearchPlaceholder =
    segment === "discover"
      ? t("computers.connectors.extensions.searchDiscoverPlaceholder")
      : segment === "connected"
        ? t("computers.connectors.extensions.searchConnectedPlaceholder")
        : t("computers.connectors.extensions.searchCustomMcpPlaceholder");

  const handleSearchChange = (value: string, immediate = false) => {
    if (segment === "discover") {
      computers.setDirectoryQuery(value, { immediate });
    } else if (segment === "connected") {
      startTransition(() => {
        setConnectedQuery(value);
      });
    } else {
      startTransition(() => {
        setCustomMCPQuery(value);
      });
    }
  };

  return (
    <section
      ref={scrollRef}
      className="dokod-page-surface dokod-surface-extensions h-full overflow-y-auto [scrollbar-gutter:stable]"
      aria-label={t("computers.connectors.extensions.title")}
    >
      <div className="dokod-grid-page">
        <PageHeader
          variant="editorial"
          icon={<ConnectorsNavigationIcon size={18} filled />}
          title={t("computers.connectors.extensions.title")}
          subtitle={t("computers.connectors.extensions.subtitle")}
          actions={
            <SegmentBar<ExtensionsTab>
              ariaLabel={t("computers.connectors.extensions.tabsAria")}
              width="auto"
              value={tab}
              segments={[
                {
                  value: "connectors",
                  icon: <ConnectorLinedIcon size={14} />,
                  activeIcon: <ConnectorSolidIcon size={14} />,
                  label: t("computers.connectors.extensions.connectorsTab"),
                },
                {
                  value: "skills",
                  icon: <SparklesLinedIcon size={14} />,
                  activeIcon: <SparklesSolidIcon size={14} />,
                  label: t("computers.connectors.extensions.skillsTab"),
                  onPointerEnter: () => computers.accountSkills.open(),
                  onPointerDown: () => computers.accountSkills.open(),
                  onFocus: () => computers.accountSkills.open(),
                },
              ]}
              onValueChange={setTab}
            />
          }
        />

        <div className="flex flex-col gap-4">
          {mountedTabs.has("connectors") || tab === "connectors" ? (
            <div
              className={tab === "connectors" ? "dokod-page-content" : "hidden"}
              hidden={tab !== "connectors"}
              aria-hidden={tab !== "connectors" || undefined}
              inert={tab !== "connectors" || undefined}
            >
              <PaneVisibilityProvider visible={paneVisible && tab === "connectors"}>
              <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-1)]">
                <UnderlineTabs<ConnectorSegment>
                  ariaLabel={t("computers.connectors.extensions.viewsAria")}
                  scrollLeftLabel={t("common.actions.scrollLeft")}
                  scrollRightLabel={t("common.actions.scrollRight")}
                  className="-mb-px flex-1 border-b-0 px-0"
                  value={segment}
                  tabs={connectorSegmentTabs}
                  onValueChange={setSegment}
                />

                <div className="mb-2 w-full sm:w-[var(--page-search-width,240px)]">
                  <SearchInput
                    key={segment}
                    value={activeSearchValue}
                    onValueChange={(next) => handleSearchChange(next, next === "")}
                    placeholder={activeSearchPlaceholder}
                    aria-label={activeSearchPlaceholder}
                    clearLabel={t("computers.connectors.extensions.clearSearchAria")}
                  />
                </div>
              </div>

              {connectorsVisible ? (
                segment === "discover" ? (
                  <AccountConnectorsPanel
                    hideSearch
                    feishuIntegrations={feishuIntegrations}
                    scrollContainerRef={scrollRef}
                    onScrollTop={scrollToTop}
                  />
                ) : segment === "connected" ? (
                  <ConnectedConnectorsSection
                    query={connectedQuery}
                    enabledRows={enabledRows}
                    directoryItems={shared.directory.items}
                    managedHostedBuiltIns={managedHostedBuiltIns}
                    feishuIntegrations={feishuIntegrations}
                  />
                ) : (
                  <CustomMCPServersPanel
                    query={customMCPQuery}
                    onRequestAdd={() => setAddMCPOpen(true)}
                  />
                )
              ) : null}
              </PaneVisibilityProvider>
            </div>
          ) : null}
          {mountedTabs.has("skills") || tab === "skills" ? (
            <div
              className={tab === "skills" ? "flex flex-col gap-4" : "hidden"}
              hidden={tab !== "skills"}
              aria-hidden={tab !== "skills" || undefined}
              inert={tab !== "skills" || undefined}
            >
              <PaneVisibilityProvider visible={skillsVisible}>
                <SurfaceErrorBoundary>
                  <Suspense fallback={<PanelLoadingSkeleton />}>
                    <LazyAccountSkillsTab.Component
                      service={computers.accountSkills}
                      onAskAssistant={onAskAssistant}
                    />
                  </Suspense>
                </SurfaceErrorBoundary>
              </PaneVisibilityProvider>
            </div>
          ) : null}
        </div>
      </div>

      {showAddMCPDialog ? (
        <CustomMCPAddDialog
          open={showAddMCPDialog}
          onOpenChange={setAddMCPOpen}
          onCreated={() => setSegment("custom-mcp")}
        />
      ) : null}
    </section>
  );
}

const INITIAL_CATEGORY_SECTIONS = 5;
const CATEGORY_SECTION_BATCH = 5;
const INITIAL_FILTERED_ITEMS = 24;
const FILTERED_ITEMS_BATCH = 24;

const DirectoryConnectorCard = memo(function DirectoryConnectorCard({
  item,
  category,
  focused,
  busy,
  intentError,
  authError,
  onConnect,
}: {
  item: ConnectorDirectoryItem;
  category?: string;
  focused: boolean;
  busy: boolean;
  intentError?: string;
  authError?: string;
  onConnect(item: ConnectorDirectoryItem): void;
}) {
  const { t } = useDokodI18n();
  const missingPkg = item.implementation === "managed_stdio" && !item.hasHostPackage;
  const rowError = missingPkg
    ? t("computers.connectors.panel.noLinuxPackage")
    : intentError || authError || "";

  const displayName = connectorDisplayName(item.key, item.displayName);
  const description = connectorDescription(item.key, item.description).trim();

  return (
    <ConnectorRowShell
      name={displayName}
      category={category}
      iconUrl={item.iconUrl}
      subtitle={description}
      error={rowError}
      spanClassName={focused ? "" : "md:col-span-6"}
      actions={
        <button
          type="button"
          aria-label={t("computers.connectors.panel.connectAria", { name: displayName })}
          disabled={busy || missingPkg}
          onClick={() => onConnect(item)}
          className={focused ? CONNECTOR_PRIMARY_ACTION_CLASS : CONNECTOR_ACTION_CLASS}
        >
          {focused ? <ConnectorLinedIcon aria-hidden size={13} /> : null}
          {busy ? t("computers.connectors.panel.connecting") : t("common.actions.connect")}
        </button>
      }
    />
  );
});

/** Shared account-level connector list used by ConnectorsPage (discover) and ConnectorGuidanceDialog. */
export const AccountConnectorsPanel = memo(function AccountConnectorsPanel({
  guidance,
  hideSearch = false,
  prepareSetup,
  onCompleted,
  feishuIntegrations,
  scrollContainerRef,
  onScrollTop,
}: {
  guidance?: ConnectorReference;
  hideSearch?: boolean;
  prepareSetup?(key: string): Promise<boolean>;
  onCompleted?(): void;
  feishuIntegrations?: FeishuIntegrations;
  scrollContainerRef?: RefObject<HTMLElement | null>;
  onScrollTop?(): void;
}) {
  const { t, locale } = useDokodI18n();
  const computers = useService(IComputers);
  const shared = usePaneSnapshot(computers.store);
  const [modals, setModals] = useState<SharedModalState>(emptyModalState);
  const [renderedSectionCount, setRenderedSectionCount] = useState(INITIAL_CATEGORY_SECTIONS);
  const [renderedFilteredCount, setRenderedFilteredCount] = useState(INITIAL_FILTERED_ITEMS);
  const [guidanceUserEdited, setGuidanceUserEdited] = useState(false);
  const guidanceScrollRef = useRef<HTMLDivElement>(null);
  const revealSectionsSentinelRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);

  const guidanceInitialQuery = guidance ? guidance.key || guidance.query : "";
  useEffect(() => {
    setGuidanceUserEdited(false);
    if (guidance) {
      void computers.openGuidanceConnectors(guidanceInitialQuery);
    } else if (shared.directory.phase === "idle") {
      void computers.openConnectors();
    }
  }, [computers, guidance ? guidanceInitialQuery : null]);

  const directoryState = guidance ? shared.guidanceDirectory : shared.directory;
  const guidanceSynced =
    !guidance || guidanceUserEdited || directoryState.q === guidanceInitialQuery;
  const effectiveQuery =
    guidance && !guidanceSynced ? guidanceInitialQuery : directoryState.q;
  const deferredQuery = useDeferredValue(effectiveQuery);
  const accountState = shared.accountConnectors;
  const hasFeishuIntegrations = Boolean(feishuIntegrations);

  const guidanceEdited = Boolean(
    guidance &&
      guidanceUserEdited &&
      deferredQuery.trim() !== guidanceInitialQuery.trim(),
  );

  // In guidance mode, immediately filter already-loaded directory items before
  // the guidance search finishes so reopening or opening from chat never
  // flashes an empty skeleton when local catalog data is already warm.
  const localGuidanceFallbackItems = useMemo<readonly ConnectorDirectoryItem[]>(() => {
    if (!guidance || shared.directory.items.length === 0) return [];
    const needsFallback =
      !guidanceSynced ||
      directoryState.phase === "idle" ||
      directoryState.phase === "loading";
    if (!needsFallback) return [];
    if (!guidanceEdited && guidance.key) {
      const exact = shared.directory.items.filter((item) => item.key === guidance.key);
      if (exact.length > 0) return exact;
    }
    const queryText = guidanceEdited ? deferredQuery : guidanceInitialQuery;
    if (!queryText.trim()) return shared.directory.items;
    return shared.directory.items.filter((item) =>
      matchesConnectorGuidanceQuery(
        queryText,
        item.key,
        connectorDisplayName(item.key, item.displayName),
        connectorDescription(item.key, item.description),
      ),
    );
  }, [
    guidance,
    guidanceSynced,
    guidanceEdited,
    guidanceInitialQuery,
    deferredQuery,
    directoryState.phase,
    shared.directory.items,
  ]);
  const hasLocalGuidancePreview = localGuidanceFallbackItems.length > 0;
  const effectiveDirectoryItems = hasLocalGuidancePreview
    ? localGuidanceFallbackItems
    : directoryState.items;

  const enabledRows = useMemo(() => {
    const all = accountConnectorRows({
      directoryItems: effectiveDirectoryItems,
      accountConnectors: accountState.items,
    });
    return all.filter((row) => !hasHostedCard(row.key, hasFeishuIntegrations));
  }, [effectiveDirectoryItems, accountState.items, hasFeishuIntegrations]);

  const enabledByKey = useMemo(
    () => new Map(enabledRows.map((row) => [row.key, row])),
    [enabledRows],
  );
  const enabledSet = useMemo(
    () => enabledConnectorKeys(accountState.items),
    [accountState.items],
  );

  const filteredEnabled = useMemo(() => {
    if (!guidance) return [] as AccountConnectorRow[];
    return guidanceEdited
      ? enabledRows.filter((row) =>
          matchesSearchText(
            deferredQuery,
            row.key,
            connectorDisplayName(row.key, row.name),
            connectorDescription(row.key, row.description),
          ),
        )
      : enabledRows.filter((row) =>
          matchesConnector(guidance, row.key, connectorDisplayName(row.key, row.name)),
        );
  }, [guidance, guidanceEdited, enabledRows, deferredQuery]);

  const isFilteredBrowse = Boolean(
    !guidance && (deferredQuery.trim() || directoryState.category),
  );

  const rawDirectoryItems = useMemo(
    () => effectiveDirectoryItems.filter((item) => !hasHostedCard(item.key, hasFeishuIntegrations)),
    [effectiveDirectoryItems, hasFeishuIntegrations],
  );

  const discoverItems = useMemo<readonly ConnectorDirectoryItem[]>(() => {
    if (guidance) {
      const unenabled = rawDirectoryItems.filter((item) => !enabledSet.has(item.key));
      if (!guidanceEdited && guidance.key) {
        const exactEnabled = filteredEnabled.some((row) => row.key === guidance.key);
        const exactDiscover = unenabled.filter((item) => item.key === guidance.key);
        if (exactEnabled) return [];
        if (exactDiscover.length > 0) return exactDiscover;
        return unenabled;
      }
      return unenabled;
    }
    if (isFilteredBrowse) {
      // Client-side filter the stale items while the server query refreshes,
      // so switching category never flashes the previous unfiltered list.
      const hasQuery = Boolean(deferredQuery.trim());
      return rawDirectoryItems.filter((item) => {
        if (directoryState.category && !item.categories.includes(directoryState.category)) {
          return false;
        }
        if (
          hasQuery &&
          !matchesSearchText(
            deferredQuery,
            item.key,
            connectorDisplayName(item.key, item.displayName),
            connectorDescription(item.key, item.description),
          )
        ) {
          return false;
        }
        return true;
      });
    }
    return rawDirectoryItems;
  }, [
    guidance,
    guidanceEdited,
    rawDirectoryItems,
    enabledSet,
    filteredEnabled,
    isFilteredBrowse,
    directoryState.category,
    deferredQuery,
  ]);

  const githubConnection = shared.githubConnection.connection;
  const githubAvailable =
    shared.githubConnection.phase !== "ready" || !githubConnection || githubConnection.enabled;

  const visibleHostedBuiltIns = useMemo(
    () =>
      selectVisibleHostedBuiltIns({
        githubAvailable,
        hasFeishuIntegrations,
        locale,
        guidance,
        guidanceEdited,
        query: deferredQuery,
        category: directoryState.category,
      }),
    [
      githubAvailable,
      hasFeishuIntegrations,
      locale,
      guidance,
      guidanceEdited,
      deferredQuery,
      directoryState.category,
    ],
  );

  const featuredEntries = useMemo(() => {
    if (guidance || isFilteredBrowse) {
      return [] as Array<
        | { readonly kind: "hosted"; readonly entry: HostedBuiltInKind; readonly sortKey: string }
        | { readonly kind: "directory"; readonly item: ConnectorDirectoryItem; readonly sortKey: string }
      >;
    }
    const order = featuredConnectorOrder(locale);
    const rankOf = (key: string) => {
      const idx = order.indexOf(key);
      return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
    };
    const entries: Array<
      | { readonly kind: "hosted"; readonly entry: HostedBuiltInKind; readonly sortKey: string }
      | { readonly kind: "directory"; readonly item: ConnectorDirectoryItem; readonly sortKey: string }
    > = [
      ...visibleHostedBuiltIns.map((entry) => ({
        kind: "hosted" as const,
        entry,
        sortKey: entry,
      })),
      ...discoverItems
        .filter((item) => isFeaturedConnectorKey(item.key))
        .map((item) => ({
          kind: "directory" as const,
          item,
          sortKey: item.key,
        })),
    ];
    return entries.sort((a, b) => rankOf(a.sortKey) - rankOf(b.sortKey));
  }, [guidance, isFilteredBrowse, locale, visibleHostedBuiltIns, discoverItems]);

  const dynamicDiscoverItems = useMemo(
    () =>
      !guidance && !isFilteredBrowse
        ? discoverItems.filter((item) => !isFeaturedConnectorKey(item.key))
        : [],
    [guidance, isFilteredBrowse, discoverItems],
  );

  const filterCategories = useMemo(
    () => directoryState.categories.filter(isMainCategory),
    [directoryState.categories],
  );
  const otherAppsLabel = t("computers.connectors.panel.otherApps");
  const categorySections = useMemo(() => {
    if (guidance || isFilteredBrowse) {
      return [] as { name: string; items: ConnectorDirectoryItem[]; isOther?: boolean }[];
    }
    const byCategory = new Map<string, ConnectorDirectoryItem[]>();
    const uncategorized: ConnectorDirectoryItem[] = [];
    for (const item of dynamicDiscoverItems) {
      const primary = mainCategory(item.categories);
      if (primary) {
        const list = byCategory.get(primary);
        if (list) list.push(item);
        else byCategory.set(primary, [item]);
      } else {
        uncategorized.push(item);
      }
    }
    const categoryRank = new Map(directoryState.categories.map((c, idx) => [c, idx]));
    const sections: { name: string; items: ConnectorDirectoryItem[]; isOther?: boolean }[] = Array.from(
      byCategory.entries(),
    )
      .sort((a, b) => {
        const ra = categoryRank.get(a[0]) ?? Number.MAX_SAFE_INTEGER;
        const rb = categoryRank.get(b[0]) ?? Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        if (b[1].length !== a[1].length) return b[1].length - a[1].length;
        return compareLocaleStrings(a[0], b[0]);
      })
      .map(([name, items]) => ({ name, items }));
    if (uncategorized.length > 0) {
      sections.push({
        name: otherAppsLabel,
        items: uncategorized,
        isOther: true,
      });
    }
    return sections;
  }, [guidance, isFilteredBrowse, dynamicDiscoverItems, directoryState.categories, otherAppsLabel]);

  const awaitingFilteredResults =
    (isFilteredBrowse || Boolean(guidance)) &&
    directoryState.refreshing &&
    discoverItems.length === 0 &&
    visibleHostedBuiltIns.length === 0;
  const directoryLoading =
    !hasLocalGuidancePreview &&
    (directoryState.phase === "idle" ||
      directoryState.phase === "loading" ||
      awaitingFilteredResults);
  const initialPanelLoading =
    !hasLocalGuidancePreview &&
    (directoryState.phase === "idle" || directoryState.phase === "loading") &&
    (accountState.phase === "idle" || accountState.phase === "loading");
  const nonGuidanceAccountLoading =
    !guidance && (accountState.phase === "idle" || accountState.phase === "loading");
  const showDirectoryLoading = useDelayedLoading(directoryLoading, 120);
  const showPanelLoading = useDelayedLoading(
    initialPanelLoading || nonGuidanceAccountLoading,
    120,
  );

  const hasUnrevealedCategorySections =
    !guidance &&
    !isFilteredBrowse &&
    !directoryLoading &&
    renderedSectionCount < categorySections.length;
  const hasUnrevealedFilteredItems =
    !guidance &&
    isFilteredBrowse &&
    !directoryLoading &&
    renderedFilteredCount < discoverItems.length;
  const hasUnrevealedItems =
    hasUnrevealedCategorySections || hasUnrevealedFilteredItems;

  // Reset rendered slices when switching filter modes or search criteria.
  useEffect(() => {
    if (guidance || isFilteredBrowse) {
      setRenderedSectionCount(INITIAL_CATEGORY_SECTIONS);
    }
  }, [guidance, isFilteredBrowse]);

  useEffect(() => {
    setRenderedFilteredCount(INITIAL_FILTERED_ITEMS);
  }, [guidance, deferredQuery, directoryState.category]);

  // Mount below-the-fold Discover sections / filtered items on demand as the user scrolls
  // instead of eagerly mounting every category section or 100+ filtered cards in one commit.
  useEffect(() => {
    if (!hasUnrevealedItems) return;
    const sentinel = revealSectionsSentinelRef.current;
    if (!sentinel) return;
    if (typeof IntersectionObserver === "undefined") {
      startTransition(() => {
        if (hasUnrevealedCategorySections) {
          setRenderedSectionCount(categorySections.length);
        }
        if (hasUnrevealedFilteredItems) {
          setRenderedFilteredCount(discoverItems.length);
        }
      });
      return;
    }
    const root = scrollContainerRef?.current ?? null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          startTransition(() => {
            if (hasUnrevealedCategorySections) {
              setRenderedSectionCount((current) =>
                Math.min(categorySections.length, current + CATEGORY_SECTION_BATCH),
              );
            }
            if (hasUnrevealedFilteredItems) {
              setRenderedFilteredCount((current) =>
                Math.min(discoverItems.length, current + FILTERED_ITEMS_BATCH),
              );
            }
          });
        }
      },
      { root, rootMargin: "600px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    hasUnrevealedItems,
    hasUnrevealedCategorySections,
    hasUnrevealedFilteredItems,
    categorySections.length,
    discoverItems.length,
    renderedSectionCount,
    renderedFilteredCount,
    scrollContainerRef,
  ]);

  const enableAndOptionallyConnect = useCallback(
    async (item: ConnectorDirectoryItem) => {
      if (isTokenAuthorization(item.authorizationKind)) {
        if (prepareSetup && !(await prepareSetup(item.key))) return;
        setModals((prev) => ({
          ...prev,
          tokenAuth: { key: item.key, name: item.displayName },
        }));
        return;
      }
      if (prepareSetup && !(await prepareSetup(item.key))) return;
      const saved = await computers.setConnectorEnabled(item.key, true);
      if (!saved) return;
      if (isNoAuthConnector(item)) {
        if (item.key !== "feishu" && item.key !== "lark") onCompleted?.();
        return;
      }
      if (needsOAuthAuthorization(item.authorizationKind)) {
        setModals((prev) => ({ ...prev, authorizing: { key: item.key, name: item.displayName } }));
        await computers.authorize(item.key);
        return;
      }
      if (item.authorizationKind === "github_connection") {
        if (computers.store.githubConnection.connection?.status !== "connected") {
          await computers.authorizeGitHubConnection({ onConnected: onCompleted });
        } else {
          onCompleted?.();
        }
        return;
      }
      if (item.key !== "feishu" && item.key !== "lark") onCompleted?.();
    },
    [computers, prepareSetup, onCompleted],
  );

  const handleConnectDirectoryItem = useCallback(
    (item: ConnectorDirectoryItem) => {
      void enableAndOptionallyConnect(item);
    },
    [enableAndOptionallyConnect],
  );

  const handleSelectCategory = useCallback(
    (category: string) => {
      computers.setDirectoryFilter({ category });
    },
    [computers],
  );

  const openCategoryView = useCallback(
    (filter: { category?: string }) => {
      computers.setDirectoryFilter(filter);
      onScrollTop?.();
    },
    [computers, onScrollTop],
  );

  const handleLoadMore = useCallback(() => {
    if (guidance) void computers.loadMoreGuidanceDirectory();
    else void computers.loadMoreDirectory();
  }, [computers, guidance]);

  useEffect(() => {
    if (
      typeof IntersectionObserver === "undefined" ||
      hasUnrevealedItems ||
      !directoryState.nextCursor ||
      directoryState.loadingMore ||
      directoryState.refreshing ||
      directoryState.loadMoreError
    ) {
      return;
    }
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;
    const root = guidance ? guidanceScrollRef.current : (scrollContainerRef?.current ?? null);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          handleLoadMore();
        }
      },
      { root, rootMargin: "400px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    guidance,
    hasUnrevealedItems,
    scrollContainerRef,
    directoryState.nextCursor,
    directoryState.loadingMore,
    directoryState.refreshing,
    directoryState.loadMoreError,
    directoryState.items.length,
    handleLoadMore,
  ]);

  const openAuthForRow = useCallback(
    async (row: AccountConnectorRow) => {
      if (prepareSetup && !(await prepareSetup(row.key))) return;
      openConnectorAuthModal(computers, setModals, row);
    },
    [computers, prepareSetup],
  );

  const openAddAccountModal = useCallback(
    (row: AccountConnectorRow) => openConnectorAddAccountModal(setModals, row),
    [],
  );

  const renderEnabledRow = useCallback(
    (row: AccountConnectorRow, focused: boolean, category?: string) => (
      <EnabledConnectorRow
        key={row.key}
        row={row}
        category={category}
        spanClassName={focused ? "" : "md:col-span-6"}
        focused={focused}
        accountView={focused ? undefined : "discover"}
        onAuthorize={() => void openAuthForRow(row)}
        onAddAccount={() => openAddAccountModal(row)}
        onConnectGitHub={() =>
          void computers.authorizeGitHubConnection({
            beforeSelect: prepareSetup ? () => prepareSetup(row.key) : undefined,
            onConnected: onCompleted,
          })
        }
        {...createAccountRowActions(computers, setModals, row)}
      />
    ),
    [computers, onCompleted, openAddAccountModal, openAuthForRow, prepareSetup],
  );

  const renderDirectoryItem = useCallback(
    (item: ConnectorDirectoryItem) => {
      const category = mainCategory(item.categories);
      const primaryCategory = category && formatCategoryLabel(category);

      const enabledRow = enabledByKey.get(item.key);
      if (enabledRow) {
        return renderEnabledRow(enabledRow, !!guidance, primaryCategory);
      }

      const intent = shared.connectorIntents[item.key];
      const authEntry = shared.authorizations[item.key];
      const busy = !!intent?.busy || authEntry?.busy === "begin";

      return (
        <DirectoryConnectorCard
          key={item.key}
          item={item}
          category={primaryCategory}
          focused={!!guidance}
          busy={busy}
          intentError={intent?.error}
          authError={authEntry?.error}
          onConnect={handleConnectDirectoryItem}
        />
      );
    },
    [
      enabledByKey,
      guidance,
      handleConnectDirectoryItem,
      renderEnabledRow,
      shared.authorizations,
      shared.connectorIntents,
    ],
  );

  const gridClass = guidance
    ? "m-0 grid list-none grid-cols-1 gap-2 p-0"
    : "dokod-connector-grid m-0 grid list-none grid-cols-1 gap-[var(--grid-gutter,16px)] p-0 md:grid-cols-12";

  const hasHostedBuiltIns = visibleHostedBuiltIns.length > 0;
  const modalLayer = guidance ? "nested" : "default";
  const directoryCategory = directoryState.category;
  const directoryCategoryCounts = directoryState.categoryCounts;
  const directoryNextCursor = directoryState.nextCursor;
  const directoryLoadingMore = directoryState.loadingMore;
  const directoryRefreshing = directoryState.refreshing;
  const directoryLoadMoreError = directoryState.loadMoreError;
  const directoryTotal = directoryState.total;

  // Memoize results on `deferredQuery` (never `directoryState.q`) so urgent keystroke
  // updates in `<SearchInput>` bail out in O(1) before paint and defer list reconciliation.
  const resultsContent = useMemo(
    () => (
      <>
        {guidance && filteredEnabled.length > 0 ? (
          <ul
            aria-label={t("computers.connectors.panel.enabledConnectorsAria")}
            className={gridClass}
          >
            {filteredEnabled.map((row) => renderEnabledRow(row, true))}
          </ul>
        ) : null}

        {directoryLoading ? (
          showDirectoryLoading ? (
            <PanelLoadingSkeleton label={t("computers.connectors.panel.loadingDirectory")} rows={3} />
          ) : null
        ) : !guidance && !isFilteredBrowse ? (
          <div className="flex flex-col gap-8">
            {featuredEntries.length > 0 ? (
              <section
                aria-label={t("computers.connectors.panel.featured")}
                className="dokod-connector-section flex flex-col"
              >
                <div className="dokod-redbox-section-head">
                  <h2 className="dokod-redbox-section-title">
                    {t("computers.connectors.panel.featured")}
                  </h2>
                </div>
                <ul className={gridClass}>
                  {featuredEntries.map((entry) =>
                    entry.kind === "hosted" ? (
                      <HostedBuiltInConnectorCard
                        key={`hosted:${entry.entry}`}
                        kind={entry.entry}
                        feishuIntegrations={feishuIntegrations}
                        focused={false}
                        modalLayer={modalLayer}
                        prepareSetup={prepareSetup}
                        onCompleted={onCompleted}
                      />
                    ) : (
                      renderDirectoryItem(entry.item)
                    ),
                  )}
                </ul>
              </section>
            ) : null}

            {categorySections.slice(0, renderedSectionCount).map((section) => {
              const shownItems = section.items.slice(0, SECTION_PREVIEW_LIMIT);
              const totalInCategory = directoryCategoryCounts[section.name] ?? 0;
              const hasMore =
                !section.isOther &&
                (section.items.length > SECTION_PREVIEW_LIMIT ||
                  totalInCategory > shownItems.length);
              return (
                <section
                  key={section.name}
                  aria-label={section.isOther ? section.name : formatCategoryLabel(section.name)}
                  className="dokod-connector-section flex flex-col"
                >
                  <div className="dokod-redbox-section-head">
                    <h2 className="dokod-redbox-section-title">
                      {section.isOther ? section.name : formatCategoryLabel(section.name)}
                    </h2>
                    {hasMore ? (
                      <button
                        type="button"
                        onClick={() => openCategoryView({ category: section.name })}
                        className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-[var(--surface-ink-3)] transition-colors hover:text-[var(--surface-ink)]"
                      >
                        {t("computers.connectors.panel.viewAll")}
                      </button>
                    ) : null}
                  </div>
                  <ul className={gridClass}>{shownItems.map(renderDirectoryItem)}</ul>
                </section>
              );
            })}

            {hasUnrevealedCategorySections ? (
              <div ref={revealSectionsSentinelRef} className="h-px w-full" aria-hidden="true" />
            ) : null}

            {featuredEntries.length === 0 &&
            categorySections.length === 0 ? (
              <Empty variant="boxed">
                <p className="m-0 type-small text-[var(--text-secondary)]">
                  {t("computers.connectors.panel.noMoreConnectors")}
                </p>
              </Empty>
            ) : null}
          </div>
        ) : discoverItems.length === 0 && !hasHostedBuiltIns ? (
          filteredEnabled.length === 0 ? (
            <Empty variant="boxed">
              <p className="m-0 type-small text-[var(--text-secondary)]">
                {t("computers.connectors.panel.noMatchingConnectors")}
              </p>
              {!guidance && (directoryCategory || deferredQuery.trim()) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    computers.setDirectoryFilter({ category: "" });
                    computers.setDirectoryQuery("", { immediate: true });
                  }}
                >
                  {t("computers.connectors.panel.resetFilter")}
                </Button>
              ) : null}
            </Empty>
          ) : null
        ) : (
          <section className="flex flex-col">
            {!guidance && directoryCategory ? (
              <div className="dokod-redbox-section-head">
                <h2 className="dokod-redbox-section-title">
                  {formatCategoryLabel(directoryCategory)}
                </h2>
                <button
                  type="button"
                  onClick={() => openCategoryView({ category: "" })}
                  className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[12px] text-[var(--surface-ink-3)] transition-colors hover:text-[var(--surface-ink)]"
                >
                  <ArrowLeftIcon aria-hidden size={13} />
                  <span>{t("computers.connectors.panel.backToAllCategories")}</span>
                </button>
              </div>
            ) : null}
            <ul
              aria-label={
                guidance
                  ? t("computers.connectors.panel.matchedConnectorsAria")
                  : t("computers.connectors.panel.connectorsListAria")
              }
              className={gridClass}
            >
              <HostedBuiltInConnectorList
                entries={visibleHostedBuiltIns}
                feishuIntegrations={feishuIntegrations}
                focused={!!guidance}
                guidance={guidance}
                modalLayer={modalLayer}
                prepareSetup={prepareSetup}
                onCompleted={onCompleted}
              />
              {(guidance ? discoverItems : discoverItems.slice(0, renderedFilteredCount)).map(
                renderDirectoryItem,
              )}
            </ul>
            {hasUnrevealedFilteredItems ? (
              <div ref={revealSectionsSentinelRef} className="h-px w-full" aria-hidden="true" />
            ) : null}
          </section>
        )}

        {!hasUnrevealedItems && directoryNextCursor ? (
          <div ref={loadMoreSentinelRef} className="flex flex-col items-center gap-2 pt-2">
            {directoryLoadMoreError ? (
              <p role="alert" className="m-0 type-meta text-[var(--state-danger)]">
                {directoryLoadMoreError}
              </p>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={directoryLoadingMore || directoryRefreshing}
              onClick={handleLoadMore}
              className="px-5"
            >
              {directoryLoadingMore ? (
                <>
                  <Spinner size={12} />
                  <span>{t("common.status.loading")}</span>
                </>
              ) : !guidance && !isFilteredBrowse ? (
                t("computers.connectors.panel.loadMoreCategories")
              ) : (
                t("computers.connectors.panel.loadMore")
              )}
            </Button>
          </div>
        ) : !guidance &&
          isFilteredBrowse &&
          directoryRefreshing &&
          discoverItems.length > 0 &&
          directoryTotal > discoverItems.length ? (
          <div role="status" className="flex items-center justify-center gap-1.5 pt-2">
            <Spinner size={12} />
            <span className="type-meta text-[var(--text-tertiary)]">
              {t("common.status.loading")}
            </span>
          </div>
        ) : null}
      </>
    ),
    [
      computers,
      categorySections,
      deferredQuery,
      directoryCategory,
      directoryCategoryCounts,
      directoryLoadMoreError,
      directoryLoading,
      directoryLoadingMore,
      directoryNextCursor,
      directoryRefreshing,
      directoryTotal,
      discoverItems,
      featuredEntries,
      feishuIntegrations,
      filteredEnabled,
      gridClass,
      guidance,
      handleLoadMore,
      hasHostedBuiltIns,
      hasUnrevealedCategorySections,
      hasUnrevealedFilteredItems,
      hasUnrevealedItems,
      isFilteredBrowse,
      modalLayer,
      onCompleted,
      openCategoryView,
      prepareSetup,
      renderDirectoryItem,
      renderEnabledRow,
      renderedFilteredCount,
      renderedSectionCount,
      showDirectoryLoading,
      t,
      visibleHostedBuiltIns,
    ],
  );

  if (directoryState.phase === "unavailable" || accountState.phase === "unavailable") {
    return (
      <p className="type-small text-[var(--text-secondary)]">
        {t("computers.connectors.panel.deploymentUnavailable")}
      </p>
    );
  }
  if (initialPanelLoading || nonGuidanceAccountLoading) {
    return showPanelLoading ? (
      <PanelLoadingSkeleton label={t("computers.connectors.panel.loading")} rows={3} />
    ) : null;
  }

  const retryLoad = () => {
    if (guidance) void computers.openGuidanceConnectors(effectiveQuery);
    else void computers.openConnectors({ force: true });
  };

  const handleQueryChange = (value: string, immediate = false) => {
    if (guidance) {
      setGuidanceUserEdited(true);
      computers.setGuidanceQuery(value, { immediate });
    } else {
      computers.setDirectoryQuery(value, { immediate });
    }
  };

  const error = accountState.error || directoryState.error;

  return (
    <div className={guidance ? "flex min-h-0 flex-1 flex-col gap-4" : "flex flex-col gap-5"}>
      {error ? (
        <div role="alert" className="flex shrink-0 items-center gap-2 type-small text-[var(--state-danger)]">
          <span>{error}</span>
          <Button variant="ghost" size="xs" onClick={retryLoad}>
            {t("common.actions.retry")}
          </Button>
        </div>
      ) : null}

      <div className="flex shrink-0 flex-col gap-3">
        {!hideSearch ? (
          <SearchInput
            containerClassName="min-w-[200px] flex-1"
            value={effectiveQuery}
            onValueChange={(next) => handleQueryChange(next, next === "")}
            placeholder={t("computers.connectors.panel.searchPlaceholder")}
            aria-label={t("computers.connectors.panel.searchPlaceholder")}
            clearLabel={t("computers.connectors.extensions.clearSearchAria")}
          />
        ) : null}

        {!guidance ? (
          <CategoryFilterBar
            categories={filterCategories}
            activeCategory={directoryState.category}
            onSelectCategory={handleSelectCategory}
          />
        ) : null}

        {directoryState.dynamicCatalogUnavailable ? (
          <p role="status" className="m-0 type-meta text-[var(--text-secondary)]">
            {t("computers.connectors.panel.dynamicCatalogUnavailable")}
          </p>
        ) : null}
      </div>

      {guidance ? (
        <div
          ref={guidanceScrollRef}
          className="-mr-2 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-2"
        >
          {resultsContent}
        </div>
      ) : (
        resultsContent
      )}

      <ConnectorModals
        modals={modals}
        setModals={setModals}
        layer={modalLayer}
        onCompleted={onCompleted}
      />
    </div>
  );
});

function matchesHostedBuiltIn(kind: HostedBuiltInKind, query: string): boolean {
  if (!query.trim()) return true;
  if (kind === "github") return matchesSearchText(query, GITHUB_DISPLAY_NAME, GITHUB_CONNECTION_SEARCH_TEXT);
  if (kind === "feishu") return matchesSearchText(query, feishuDisplayName(), FEISHU_SEARCH_TEXT);
  return matchesSearchText(query, LARK_DISPLAY_NAME, LARK_SEARCH_TEXT);
}

function openConnectorAuthModal(
  computers: ComputersService,
  setModals: Dispatch<SetStateAction<SharedModalState>>,
  row: Pick<AccountConnectorRow, "key" | "name" | "authorizationKind">,
) {
  if (isTokenAuthorization(row.authorizationKind)) {
    setModals((prev) => ({ ...prev, tokenAuth: { key: row.key, name: row.name } }));
    return;
  }
  setModals((prev) => ({ ...prev, authorizing: { key: row.key, name: row.name } }));
  void computers.authorize(row.key);
}

function openConnectorAddAccountModal(
  setModals: Dispatch<SetStateAction<SharedModalState>>,
  row: Pick<AccountConnectorRow, "key" | "name" | "authorizationKind">,
) {
  setModals((prev) =>
    isTokenAuthorization(row.authorizationKind)
      ? { ...prev, tokenAuth: { key: row.key, name: row.name, addNew: true } }
      : { ...prev, addingOAuth: { key: row.key, name: row.name } },
  );
}

function createAccountRowActions(
  computers: ComputersService,
  setModals: Dispatch<SetStateAction<SharedModalState>>,
  row: AccountConnectorRow,
) {
  return {
    onRefreshAuthorization: (accountId?: string) => {
      void computers.refreshAuthorization(row.key, accountId);
    },
    onReconnectAccount: (account: ConnectorAccount) => {
      if (isTokenAuthorization(row.authorizationKind)) {
        setModals((prev) => ({
          ...prev,
          tokenAuth: {
            key: row.key,
            name: row.name,
            reconnectAuthorizationId: account.id,
            initialLabel: account.label || undefined,
          },
        }));
        return;
      }
      setModals((prev) => ({
        ...prev,
        authorizing: { key: row.key, name: row.name, authorizationId: account.id },
      }));
      void computers
        .authorize(row.key, {
          reconnectAuthorizationId: account.id,
          label: account.label || undefined,
        })
        .then((next) => {
          if (next?.id) {
            setModals((prev) =>
              prev.authorizing?.key === row.key
                ? {
                    ...prev,
                    authorizing: { ...prev.authorizing, authorizationId: next.id },
                  }
                : prev,
            );
          }
        });
    },
    onContinueAccount: (account: ConnectorAccount) => {
      setModals((prev) => ({
        ...prev,
        authorizing: { key: row.key, name: row.name, authorizationId: account.id },
      }));
      if (account.redirectUrl) {
        window.open(account.redirectUrl, "_blank", "noopener,noreferrer");
      }
    },
    onSetDefaultAccount: (account: ConnectorAccount) => {
      void computers.setDefaultAuthorization(row.key, account.id);
    },
    onRenameAccount: (account: ConnectorAccount) => {
      setModals((prev) => ({
        ...prev,
        renaming: { key: row.key, name: row.name, account },
      }));
    },
    onDisconnect: (account?: ConnectorAccount) => {
      setModals((prev) => ({ ...prev, disconnecting: { row, account } }));
    },
    onDisable: () => {
      setModals((prev) => ({ ...prev, disabling: row }));
    },
  };
}

const ConnectedConnectorsSection = memo(function ConnectedConnectorsSection({
  query,
  enabledRows,
  directoryItems,
  managedHostedBuiltIns,
  feishuIntegrations,
}: {
  query: string;
  enabledRows: readonly AccountConnectorRow[];
  directoryItems: readonly ConnectorDirectoryItem[];
  managedHostedBuiltIns: readonly HostedBuiltInKind[];
  feishuIntegrations?: FeishuIntegrations;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const [modals, setModals] = useState<SharedModalState>(emptyModalState);
  const categoryByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of directoryItems) {
      const cat = mainCategory(item.categories);
      if (cat) map.set(item.key, formatCategoryLabel(cat));
    }
    return map;
  }, [directoryItems]);

  const q = query.trim();
  const visibleHostedBuiltIns = q
    ? managedHostedBuiltIns.filter((kind) => matchesHostedBuiltIn(kind, q))
    : managedHostedBuiltIns;
  const visibleEnabledRows = q
    ? enabledRows.filter((row) =>
        matchesSearchText(
          q,
          row.key,
          connectorDisplayName(row.key, row.name),
          connectorDescription(row.key, row.description),
        ),
      )
    : enabledRows;

  const totalInstalled =
    managedHostedBuiltIns.length + enabledRows.length;
  const totalVisible =
    visibleHostedBuiltIns.length + visibleEnabledRows.length;

  return (
    <section
      aria-label={t("computers.connectors.extensions.segmentConnected")}
      className="flex flex-col"
    >
      <h2 className="sr-only">
        {t("computers.connectors.extensions.segmentConnected")}
      </h2>
      {totalInstalled === 0 ? (
        <Empty variant="boxed" className="dokod-page-empty">
          <p className="m-0 type-small text-[var(--text-secondary)]">
            {t("computers.connectors.panel.emptyConnected")}
          </p>
        </Empty>
      ) : totalVisible === 0 ? (
        <Empty variant="boxed" className="dokod-page-empty">
          <p className="m-0 type-small text-[var(--text-secondary)]">
            {t("computers.connectors.panel.noMatchingConnected")}
          </p>
        </Empty>
      ) : (
        <ul className="dokod-connector-grid dokod-connected-grid m-0 grid list-none p-0">
          <HostedBuiltInConnectorList
            entries={visibleHostedBuiltIns}
            feishuIntegrations={feishuIntegrations}
            focused={false}
            showManageSubtitle
          />
          {visibleEnabledRows.map((row) => (
            <EnabledConnectorRow
              key={row.key}
              row={row}
              category={categoryByKey.get(row.key)}
              spanClassName="md:col-span-6"
              focused={false}
              accountView="connected"
              onAuthorize={() => openConnectorAuthModal(computers, setModals, row)}
              onAddAccount={() => openConnectorAddAccountModal(setModals, row)}
              onConnectGitHub={() => void computers.authorizeGitHubConnection()}
              {...createAccountRowActions(computers, setModals, row)}
            />
          ))}
        </ul>
      )}

      <ConnectorModals modals={modals} setModals={setModals} />
    </section>
  );
});
