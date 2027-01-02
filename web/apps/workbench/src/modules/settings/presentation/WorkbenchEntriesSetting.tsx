import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { FilterChips, type FilterChipOption } from "@dokod/ui-system/components/filter-chips";
import { Popover, PopoverContent, PopoverTrigger } from "@dokod/ui-system/components/popover";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { UnderlineTabs, type UnderlineTabItem } from "@dokod/ui-system/components/underline-tabs";
import { GaugeLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  AddIcon,
  ArrowUpIcon,
  AtLinedIcon,
  CheckIcon,
  DollarLinedIcon,
  FileTextIcon,
  InboxLinedIcon,
  Layers2LinedIcon,
  MicIcon,
  SettingsIcon,
  SlashSquareLinedIcon,
  TaskIcon,
  UndoIcon,
  UserLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { keyParam } from "../../../i18n/keyParam";
import {
  ASSISTANT_HOME_LAYOUT_STORAGE_KEY_BOOT,
  readHomeRightRailTabOrder,
  type HomeRightRailPrimaryTab,
} from "../../../shared/assistantBootPrefs";
import {
  AssetsNavigationIcon,
  AutomationsNavigationIcon,
  ChannelsNavigationIcon,
  ComputersAndAgentsNavigationIcon,
  ConnectorsNavigationIcon,
} from "../../../shared/WorkbenchSurfaceIcons";
import {
  composerTriggers,
  isHomeOutputsTabVisible,
  partitionSidebarSurfaces,
  placeNavigationSurface,
  type ComposerTrigger,
  type NavigationPreferences,
  type NavigationSurface,
  type SettingsService,
} from "../contract";
import "./workbenchEntriesSetting.css";

const SIDEBAR_ITEMS = [
  { surface: "channels", Icon: ChannelsNavigationIcon },
  { surface: "automations", Icon: AutomationsNavigationIcon },
  { surface: "connectors", Icon: ConnectorsNavigationIcon },
] as const;

type ManagedSidebarSurface = (typeof SIDEBAR_ITEMS)[number]["surface"];

const COMPOSER_ITEMS: ReadonlyArray<{
  readonly trigger: ComposerTrigger;
  readonly mark: "@" | "$" | "/";
  readonly Icon: typeof AtLinedIcon;
}> = [
  { trigger: "mention", mark: "@", Icon: AtLinedIcon },
  { trigger: "workflow", mark: "$", Icon: DollarLinedIcon },
  { trigger: "slash", mark: "/", Icon: SlashSquareLinedIcon },
];

const TASK_SAMPLE_WIDTHS = [76, 92, 59] as const;
const INBOX_SAMPLE_WIDTHS = [94, 65, 77] as const;

type PreviewZone = "0" | "1";
type PreviewTab = "tasks" | "inbox" | "outputs";
type FocusTarget =
  | { readonly kind: "undo" }
  | { readonly kind: "reset" }
  | { readonly kind: "sidebar"; readonly index: number }
  | { readonly kind: "composer"; readonly index: number };

interface UndoSnapshot {
  readonly navigation?: NavigationPreferences;
  readonly hiddenComposerTriggers?: readonly ComposerTrigger[];
  readonly previewTab: PreviewTab;
  readonly restoreFocus: FocusTarget;
}

const DOKO_CAT_HEAD_PATH =
  "M 0 -71 C 20 -71 35 -68 43 -66 C 52 -64 64 -87 83 -87 C 95 -87 92 -59 91 -45 C 90 -33 111 -22 111 10 C 111 62 62 87 0 87 C -62 87 -111 62 -111 10 C -111 -22 -90 -33 -91 -45 C -92 -59 -95 -87 -83 -87 C -64 -87 -52 -64 -43 -66 C -35 -68 -20 -71 0 -71 Z";
const DOKO_CAT_EYE_PATH =
  "M-9.3 -11.3A9.3 9.3 0 0 1 0 -20.6L0 -20.6A9.3 9.3 0 0 1 9.3 -11.3L9.3 11.3A9.3 9.3 0 0 1 0 20.6L0 20.6A9.3 9.3 0 0 1 -9.3 11.3Z";

function DokoPreviewCat({ size }: { readonly size: number }) {
  const maskId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="-124 -124 248 248"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <mask id={maskId}>
          <rect x="-124" y="-124" width="248" height="248" fill="white" />
          <path d={DOKO_CAT_EYE_PATH} transform="matrix(0.98 -0.08 0.07 1 -16.37 -3.19)" fill="black" />
          <path d={DOKO_CAT_EYE_PATH} transform="matrix(0.93 -0.05 0.07 1 36.5 -6.9)" fill="black" />
        </mask>
      </defs>
      <path d={DOKO_CAT_HEAD_PATH} fill="currentColor" mask={`url(#${maskId})`} />
    </svg>
  );
}

function cloneNavigation(navigation: NavigationPreferences): NavigationPreferences {
  return {
    sidebar: [...navigation.sidebar],
    accountMenu: [...navigation.accountMenu],
  };
}

/**
 * Interactive Workbench entries settings with a live-synced Home layout preview.
 * Manages sidebar placement (channels/automations/connectors) and composer trigger buttons (@, $, /).
 */
export function WorkbenchEntriesSetting({
  service,
  signedOut,
}: {
  readonly service: SettingsService;
  readonly signedOut: boolean;
}) {
  const { t } = useDokodI18n();
  const { open, ready, preferences } = useSnapshot(service.store);

  const [litZone, setLitZone] = useState<PreviewZone | null>(null);
  const [homeTabOrder, setHomeTabOrder] = useState<readonly [HomeRightRailPrimaryTab, HomeRightRailPrimaryTab]>(
    () => readHomeRightRailTabOrder(),
  );
  const [previewTab, setPreviewTab] = useState<PreviewTab>(() => readHomeRightRailTabOrder()[0]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshot | null>(null);
  const [pendingFocus, setPendingFocus] = useState<FocusTarget | null>(null);

  const resetBtnRef = useRef<HTMLButtonElement>(null);
  const undoBtnRef = useRef<HTMLButtonElement>(null);
  const sidebarRowRef = useRef<HTMLElement>(null);
  const composerRowRef = useRef<HTMLElement>(null);

  const { sidebar, accountMenu } = preferences.navigation;
  const hiddenTriggers = preferences.hiddenComposerTriggers;
  const showOutputs = isHomeOutputsTabVisible(preferences);
  const showMatters = preferences.mattersEnabled;
  const firstPrimaryTab = homeTabOrder[0];

  // Project the real sidebar order (excluding workspaces, matching WorkbenchNavigation).
  const previewSidebarSurfaces = (() => {
    if (signedOut) return [] as NavigationSurface[];
    const visible = sidebar.filter(id => id !== "workspaces");
    const { general, agent, tools } = partitionSidebarSurfaces(visible);
    return [...general, ...agent, ...tools];
  })();

  // Project the real account menu order (excluding workspaces, matching AccountMenu).
  const previewAccountMenuSurfaces = signedOut
    ? ([] as NavigationSurface[])
    : accountMenu.filter(id => id !== "workspaces");

  const shownSidebarSurfaces: ManagedSidebarSurface[] = signedOut
    ? []
    : SIDEBAR_ITEMS.filter(({ surface }) => sidebar.includes(surface)).map(({ surface }) => surface);
  const movedSidebarItems = signedOut
    ? []
    : SIDEBAR_ITEMS.filter(({ surface }) => !sidebar.includes(surface));

  const shownComposerItems = COMPOSER_ITEMS.filter(({ trigger }) => !hiddenTriggers.includes(trigger));
  const shownComposerTriggers: ComposerTrigger[] = shownComposerItems.map(({ trigger }) => trigger);
  const hiddenComposerItems = COMPOSER_ITEMS.filter(({ trigger }) => hiddenTriggers.includes(trigger));

  const isModified =
    movedSidebarItems.length > 0
    || hiddenTriggers.length > 0;

  const effectivePreviewTab: PreviewTab = !showOutputs && previewTab === "outputs" ? firstPrimaryTab : previewTab;

  // Sync Home right-rail tab order on dialog open and cross-tab storage updates.
  useEffect(() => {
    if (!open) return;
    const nextOrder = readHomeRightRailTabOrder();
    setHomeTabOrder(nextOrder);
    setPreviewTab(nextOrder[0]);
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== ASSISTANT_HOME_LAYOUT_STORAGE_KEY_BOOT) return;
      setHomeTabOrder(readHomeRightRailTabOrder());
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [open]);

  // Reset ephemeral preview/feedback state when the dialog closes so reopening feels fresh.
  useEffect(() => {
    if (open) return;
    setMenuOpen(false);
    setLitZone(null);
    setFeedback("");
    setAnnouncement("");
    setUndoSnapshot(null);
    setPendingFocus(null);
  }, [open]);

  // Keep preview tab valid when Outputs is turned off or hidden by Matters.
  useEffect(() => {
    if (!showOutputs && previewTab === "outputs") {
      setPreviewTab(firstPrimaryTab);
    }
  }, [firstPrimaryTab, showOutputs, previewTab]);

  // Move keyboard focus safely after Reset/Undo unmounts the triggering button.
  useEffect(() => {
    if (!pendingFocus) return;
    setPendingFocus(null);
    let target: HTMLElement | null = null;
    if (pendingFocus.kind === "undo") {
      target = undoBtnRef.current;
    } else if (pendingFocus.kind === "reset") {
      target = resetBtnRef.current
        ?? sidebarRowRef.current?.querySelector<HTMLButtonElement>('[data-slot="filter-chip"]')
        ?? composerRowRef.current?.querySelector<HTMLButtonElement>('[data-slot="filter-chip"]')
        ?? null;
    } else if (pendingFocus.kind === "sidebar") {
      const chips = sidebarRowRef.current?.querySelectorAll<HTMLButtonElement>('[data-slot="filter-chip"]');
      target = chips?.[pendingFocus.index] ?? chips?.[0] ?? null;
    } else if (pendingFocus.kind === "composer") {
      const chips = composerRowRef.current?.querySelectorAll<HTMLButtonElement>('[data-slot="filter-chip"]');
      target = chips?.[pendingFocus.index] ?? chips?.[0] ?? null;
    }
    target?.focus();
  }, [pendingFocus]);

  const listSep = t("settings.workbenchEntries.listSeparator");

  const announce = (message: string) => {
    setFeedback(message);
    setAnnouncement(message);
  };

  const handleSidebarSelectionChange = (nextSelected: ManagedSidebarSurface[]) => {
    if (!ready) return;
    const currentNav = service.store.preferences.navigation;
    const nextSet = new Set(nextSelected);
    const changedIndex = SIDEBAR_ITEMS.findIndex(
      ({ surface }) => currentNav.sidebar.includes(surface) !== nextSet.has(surface),
    );
    if (changedIndex < 0) return;
    const surface = SIDEBAR_ITEMS[changedIndex]!.surface;
    const nextShown = nextSet.has(surface);

    setUndoSnapshot({
      navigation: cloneNavigation(currentNav),
      previewTab: effectivePreviewTab,
      restoreFocus: { kind: "sidebar", index: changedIndex },
    });
    setMenuOpen(false);
    service.update(
      "navigation",
      placeNavigationSurface(currentNav, surface, nextShown ? "sidebar" : "accountMenu"),
    );
    const name = keyParam(`common.nav.${surface}`);
    announce(
      nextShown
        ? t("settings.workbenchEntries.feedback.sidebarShown", { name })
        : t("settings.workbenchEntries.feedback.sidebarMoved", { name }),
    );
  };

  const handleComposerSelectionChange = (nextSelected: ComposerTrigger[]) => {
    if (!ready) return;
    const currentHidden = [...service.store.preferences.hiddenComposerTriggers];
    const nextSet = new Set(nextSelected);
    const changedIndex = COMPOSER_ITEMS.findIndex(
      ({ trigger }) => !currentHidden.includes(trigger) !== nextSet.has(trigger),
    );
    if (changedIndex < 0) return;
    const { trigger, mark } = COMPOSER_ITEMS[changedIndex]!;
    const nextShown = nextSet.has(trigger);

    setUndoSnapshot({
      hiddenComposerTriggers: currentHidden,
      previewTab: effectivePreviewTab,
      restoreFocus: { kind: "composer", index: changedIndex },
    });
    setMenuOpen(false);
    service.update(
      "hiddenComposerTriggers",
      composerTriggers.filter(item => (item === trigger ? !nextShown : currentHidden.includes(item))),
    );
    const name = keyParam(`settings.featureBar.${trigger}`);
    announce(
      nextShown
        ? t("settings.workbenchEntries.feedback.composerShown", { name })
        : t("settings.workbenchEntries.feedback.composerHidden", { name, mark }),
    );
  };

  const handleReset = () => {
    if (!ready || !isModified) return;
    const currentNav = service.store.preferences.navigation;
    const currentHidden = [...service.store.preferences.hiddenComposerTriggers];

    const snapshot: UndoSnapshot = {
      ...(movedSidebarItems.length > 0 ? { navigation: cloneNavigation(currentNav) } : {}),
      ...(currentHidden.length > 0 ? { hiddenComposerTriggers: currentHidden } : {}),
      previewTab: effectivePreviewTab,
      restoreFocus: { kind: "reset" },
    };
    setUndoSnapshot(snapshot);
    setMenuOpen(false);

    if (!signedOut && movedSidebarItems.length > 0) {
      let nextNav = currentNav;
      for (const { surface } of SIDEBAR_ITEMS) {
        if (!nextNav.sidebar.includes(surface)) {
          nextNav = placeNavigationSurface(nextNav, surface, "sidebar");
        }
      }
      service.update("navigation", nextNav);
    }
    if (currentHidden.length > 0) {
      service.update("hiddenComposerTriggers", []);
    }
    announce(t("settings.workbenchEntries.feedback.resetEntries"));
    setPendingFocus({ kind: "undo" });
  };

  const handleUndo = () => {
    if (!ready || !undoSnapshot) return;
    const snap = undoSnapshot;
    setUndoSnapshot(null);
    setMenuOpen(false);

    if (snap.navigation) {
      service.update("navigation", snap.navigation);
    }
    if (snap.hiddenComposerTriggers) {
      service.update("hiddenComposerTriggers", [...snap.hiddenComposerTriggers]);
    }
    setPreviewTab(snap.previewTab);
    setFeedback("");
    setAnnouncement(t("settings.workbenchEntries.feedback.undone"));
    setPendingFocus(snap.restoreFocus);
  };

  const zoneHandlers = (zone: PreviewZone) => ({
    onPointerEnter: () => setLitZone(zone),
    onPointerLeave: () => setLitZone(prev => (prev === zone ? null : prev)),
    onFocus: () => setLitZone(zone),
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        setLitZone(prev => (prev === zone ? null : prev));
      }
    },
  });

  const renderPreviewSurface = (surface: NavigationSurface, isHomeActive = false): ReactNode => {
    let icon: ReactNode;
    let label: string;
    switch (surface) {
      case "home":
        icon = <DokoPreviewCat size={13} />;
        label = t("common.nav.home");
        break;
      case "computers":
        icon = <ComputersAndAgentsNavigationIcon aria-hidden="true" size={13} filled={false} />;
        label = t("agent.navigation.labels.unifiedAgentComputers");
        break;
      case "channels":
        icon = <ChannelsNavigationIcon aria-hidden="true" size={13} filled={false} />;
        label = t("common.nav.channels");
        break;
      case "automations":
        icon = <AutomationsNavigationIcon aria-hidden="true" size={13} filled={false} />;
        label = t("common.nav.automations");
        break;
      case "connectors":
        icon = <ConnectorsNavigationIcon aria-hidden="true" size={13} filled={false} />;
        label = t("common.nav.connectors");
        break;
      case "assets":
        icon = <AssetsNavigationIcon aria-hidden="true" size={13} filled={false} />;
        label = t("common.nav.assets");
        break;
      case "usage":
        icon = <GaugeLinedIcon aria-hidden="true" size={13} />;
        label = t("common.nav.usage");
        break;
      default:
        return null;
    }
    return (
      <div
        key={surface}
        className={`dokod-entries-rail-item${isHomeActive && surface === "home" ? " is-home" : ""}`}
      >
        {icon}
        <span>{label}</span>
      </div>
    );
  };

  const primaryPreviewTabItem = (tab: HomeRightRailPrimaryTab): UnderlineTabItem<PreviewTab> =>
    tab === "tasks"
      ? {
          value: "tasks",
          label: showMatters
            ? t("settings.workbenchEntries.preview.matters")
            : t("common.nav.tasks"),
        }
      : {
          value: "inbox",
          label: t("settings.workbenchEntries.preview.inbox"),
        };

  const previewTabs: ReadonlyArray<UnderlineTabItem<PreviewTab>> = [
    primaryPreviewTabItem(homeTabOrder[0]),
    primaryPreviewTabItem(homeTabOrder[1]),
    ...(showOutputs
      ? [
          {
            value: "outputs" as const,
            label: (
              <span className="dokod-entries-tab-new">
                {t("settings.workbenchEntries.preview.outputs")}
              </span>
            ),
          },
        ]
      : []),
  ];

  const sidebarChipOptions: ReadonlyArray<FilterChipOption<ManagedSidebarSurface>> = SIDEBAR_ITEMS.map(
    ({ surface, Icon }) => ({
      value: surface,
      disabled: !ready,
      label: (
        <span className="dokod-entries-chip-label">
          <Icon aria-hidden="true" size={14} filled={false} />
          <span>{t(`common.nav.${surface}`)}</span>
        </span>
      ),
    }),
  );

  const composerChipOptions: ReadonlyArray<FilterChipOption<ComposerTrigger>> = COMPOSER_ITEMS.map(
    ({ trigger, Icon }) => ({
      value: trigger,
      disabled: !ready,
      label: (
        <span className="dokod-entries-chip-label">
          <Icon aria-hidden="true" size={14} />
          <span>{t(`settings.featureBar.${trigger}`)}</span>
        </span>
      ),
    }),
  );

  const sidebarHint = movedSidebarItems.length > 0
    ? t("settings.workbenchEntries.sidebar.movedHint", {
        items: movedSidebarItems.map(({ surface }) => t(`common.nav.${surface}`)).join(listSep),
      })
    : t("settings.workbenchEntries.sidebar.defaultHint");

  const composerHint = hiddenComposerItems.length > 0
    ? t("settings.workbenchEntries.composer.hiddenHint", {
        marks: hiddenComposerItems.map(({ mark }) => mark).join(listSep),
      })
    : t("settings.workbenchEntries.composer.defaultHint");

  const sampleFiles = [
    t("settings.workbenchEntries.preview.sampleFile1"),
    t("settings.workbenchEntries.preview.sampleFile2"),
    t("settings.workbenchEntries.preview.sampleFile3"),
  ];

  return (
    <div className="dokod-entries-section">
      <div className="dokod-entries-header">
        <h3 id="setting-workbenchEntries" className="dokod-entries-title">
          {t("settings.workbenchEntries.title")}
        </h3>
        {isModified ? (
          <Button
            ref={resetBtnRef}
            type="button"
            variant="ghost"
            size="sm"
            className="-my-0.5 shrink-0 px-2 text-[var(--text-secondary)]"
            disabled={!ready}
            onClick={handleReset}
          >
            <UndoIcon aria-hidden="true" size={14} />
            {t("settings.workbenchEntries.reset")}
          </Button>
        ) : null}
      </div>

      <div className="dokod-settings-card dokod-entries-card">
        <div
          className={`dokod-entries-preview${signedOut ? " is-guest" : ""}`}
          data-lit={litZone ?? undefined}
          role="group"
          aria-label={t("settings.workbenchEntries.preview.ariaLabel")}
        >
          {!signedOut ? (
            <div className="dokod-entries-zone dokod-entries-rail">
              {previewSidebarSurfaces.map(surface => renderPreviewSurface(surface, true))}

              <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                <QuickTooltip
                  label={t("settings.workbenchEntries.preview.avatarMenuAria")}
                  disabled={menuOpen}
                >
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className={`dokod-entries-avatar-btn${movedSidebarItems.length > 0 ? " is-active" : ""}`}
                      aria-label={t("settings.workbenchEntries.preview.avatarMenuAria")}
                    >
                      <UserLinedIcon aria-hidden="true" size={14} />
                      <span className="dokod-entries-avatar-label">
                        {t("settings.workbenchEntries.preview.avatarMenu")}
                      </span>
                      {movedSidebarItems.length > 0 ? (
                        <span className="dokod-entries-avatar-badge">+{movedSidebarItems.length}</span>
                      ) : null}
                    </Button>
                  </PopoverTrigger>
                </QuickTooltip>
                <PopoverContent
                  side="top"
                  align="start"
                  sideOffset={6}
                  mobilePresentation="anchored"
                  className="dokod-entries-avatar-pop"
                >
                  {previewAccountMenuSurfaces.map(surface => renderPreviewSurface(surface))}
                  <div
                    className={`dokod-entries-rail-item${previewAccountMenuSurfaces.length > 0 ? " dokod-entries-avatar-pop-sep" : ""}`}
                  >
                    <SettingsIcon aria-hidden="true" size={13} />
                    <span>{t("settings.title")}</span>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          ) : null}

          <div className="dokod-entries-chat">
            <div className="dokod-entries-cat" aria-hidden="true">
              <DokoPreviewCat size={42} />
              <span className="dokod-entries-cat-name">{t("common.nav.home")}</span>
            </div>
            <div className="dokod-entries-zone dokod-entries-composer" aria-hidden="true">
              <span className="dokod-entries-placeholder">
                {t("settings.workbenchEntries.preview.composerPlaceholder")}
              </span>
              <div className="dokod-entries-tools">
                <AddIcon aria-hidden="true" size={13} />
                {shownComposerItems.map(({ trigger, Icon }) => (
                  <Icon key={trigger} aria-hidden="true" size={13} />
                ))}
                <span className="dokod-entries-tools-spacer" />
                <span className="dokod-entries-tools-mic">
                  <MicIcon aria-hidden="true" size={13} />
                </span>
                <span className="dokod-entries-send">
                  <ArrowUpIcon aria-hidden="true" size={11} />
                </span>
              </div>
            </div>
          </div>

          <div className="dokod-entries-zone dokod-entries-right">
            <UnderlineTabs<PreviewTab>
              tabs={previewTabs}
              value={effectivePreviewTab}
              onValueChange={setPreviewTab}
              ariaLabel={t("settings.workbenchEntries.preview.tabsAria")}
              scrollLeftLabel={t("common.actions.scrollLeft")}
              scrollRightLabel={t("common.actions.scrollRight")}
              className={`dokod-entries-tabbar${effectivePreviewTab === "outputs" ? " is-outputs-active" : ""}`}
            />
            <div className="dokod-entries-samples">
              {effectivePreviewTab === "outputs" ? (
                sampleFiles.map((fileName) => (
                  <div key={fileName} className="dokod-entries-sample is-file">
                    <FileTextIcon aria-hidden="true" size={13} />
                    <span>
                      <em>{fileName}</em>
                      <small>{t("settings.workbenchEntries.preview.sampleFileCaption")}</small>
                    </span>
                  </div>
                ))
              ) : (
                (effectivePreviewTab === "tasks" ? TASK_SAMPLE_WIDTHS : INBOX_SAMPLE_WIDTHS).map((width, idx) => (
                  <div key={idx} className="dokod-entries-sample" aria-hidden="true">
                    {effectivePreviewTab === "tasks" ? (
                      showMatters ? (
                        <Layers2LinedIcon aria-hidden="true" size={15} />
                      ) : (
                        <TaskIcon aria-hidden="true" size={15} />
                      )
                    ) : (
                      <InboxLinedIcon aria-hidden="true" size={15} />
                    )}
                    <span>
                      <i className="dokod-entries-bar-primary" style={{ width: `${width}%` }} />
                      <i className="dokod-entries-bar-secondary" style={{ width: `${width - 29}%` }} />
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {!signedOut ? (
          <section
            ref={sidebarRowRef}
            className="dokod-entries-row dokod-entries-row--multi dokod-entries-row--sidebar"
            {...zoneHandlers("0")}
          >
            <div className="dokod-entries-copy">
              <p id="setting-workbenchEntries-sidebar" className="type-small-strong">
                {t("settings.workbenchEntries.sidebar.label")}
              </p>
              <p className="type-meta text-[var(--text-tertiary)]">{sidebarHint}</p>
            </div>
            <FilterChips<ManagedSidebarSurface>
              options={sidebarChipOptions}
              value={shownSidebarSurfaces}
              onValueChange={handleSidebarSelectionChange}
              ariaLabel={t("settings.workbenchEntries.sidebar.label")}
              tone="brand"
              size="default"
              className="dokod-entries-choices"
            />
          </section>
        ) : null}

        <section
          ref={composerRowRef}
          className="dokod-entries-row dokod-entries-row--multi dokod-entries-row--composer"
          {...zoneHandlers("1")}
        >
          <div className="dokod-entries-copy">
            <p id="setting-workbenchEntries-composer" className="type-small-strong">
              {t("settings.workbenchEntries.composer.label")}
            </p>
            <p className="type-meta text-[var(--text-tertiary)]">{composerHint}</p>
          </div>
          <FilterChips<ComposerTrigger>
            options={composerChipOptions}
            value={shownComposerTriggers}
            onValueChange={handleComposerSelectionChange}
            ariaLabel={t("settings.workbenchEntries.composer.label")}
            tone="brand"
            size="default"
            className="dokod-entries-choices"
          />
        </section>

        {feedback ? (
          <div className="dokod-entries-feedback">
            <div className="dokod-entries-feedback-msg">
              <CheckIcon aria-hidden="true" size={14} />
              <span>{t(feedback)}</span>
            </div>
            {undoSnapshot ? (
              <Button
                ref={undoBtnRef}
                type="button"
                variant="ghost"
                size="xs"
                className="shrink-0 px-1.5 text-[var(--text-link)]"
                disabled={!ready}
                onClick={handleUndo}
              >
                {t("common.actions.undo")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="sr-only" role="status" aria-live="polite">
        {t(announcement)}
      </div>
    </div>
  );
}
