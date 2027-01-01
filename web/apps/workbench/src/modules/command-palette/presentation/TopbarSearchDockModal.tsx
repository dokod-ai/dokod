import { preloadOutputDocumentPreview } from "./OutputContentPreview";
import "./commandPalette.css";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useSnapshot } from "valtio";
import { IInstantiationService, useService } from "@dokod/infra/di";
import {
  AnimatePresence,
  DOKOD_EASE,
  DokodMotionProvider,
  motion,
  useReducedMotion,
} from "@dokod/ui-system/motion";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { Badge } from "@dokod/ui-system/components/badge";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { Empty, EmptyDescription } from "@dokod/ui-system/components/empty";
import { Input } from "@dokod/ui-system/components/input";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { UnderlineTabs, type UnderlineTabItem } from "@dokod/ui-system/components/underline-tabs";
import {
  CpuLinedIcon,
  LayersLinedIcon,
  LocateCrosshairLinedIcon,
  PaletteLinedIcon,
  RefreshIcon,
  SettingsIcon,
  SlashSquareLinedIcon,
  TaskIcon,
} from "@dokod/ui-system/icons";
import { SparklesLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { LocalRuntimeLinedIcon } from "@dokod/ui-system/icons/runtime-location-icons";
import {
  ArchiveBoxLinedIcon,
  ArchiveRestoreLinedIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  CloseIcon,
  DollarLinedIcon,
  FileCodeIcon,
  FileIcon,
  FileTextIcon,
  GridLeftLinedIcon,
  ImageFileIcon,
  KeyboardIcon,
  LinkIcon,
  MessageSquareTextIcon,
  MicIcon,
  RecentLinedIcon,
  SearchIcon,
  SendToChatLinedIcon,
  ViewGridLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { formatLocaleDateTime, useDokodI18n, type DokodLocale } from "../../../i18n";
import { MarkdownPullRequestContext } from "../../../shared/chat/MarkdownPullRequestContext";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { createPointerAim, POINTER_AIM_REST_MS } from "../../../shared/pointerAim";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { useShortcuts } from "../../../shared/useShortcuts";
import { ArchiveHistoryIcon, DokoSettingsIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { IAgentWorkbench, type WorkbenchSurface } from "../../agent/contract";
import { IDriveItemViewer } from "../../drive/contract";
import { TaskWorkspaceEnvironmentIcon } from "../../../shared/TaskWorkspaceEnvironment";
import type { TaskWorkspaceEnvironment } from "../../../shared/taskWorkspaceLocation";
import { workbenchSurfaceGlyphs } from "../../agent/presentation/WorkbenchNavigation";
import { PaletteContextController } from "../application/paletteContextController";
import { ICommandPalette, type PaletteItem, type PaletteTab } from "../contract";
import { snippetParts, splitMatches, type TextPart } from "../domain/highlight";
import type { PaletteArchivedItem } from "../domain/paletteArchived";
import {
  buildOutputLocateTarget,
  type PaletteOutputItem,
} from "../domain/paletteOutputs";
import {
  projectSearchSources,
  type PaletteSourceItem,
} from "../domain/paletteSources";
import {
  composePaletteTabView,
  nextPaletteTab,
  type PaletteDisplayItem,
} from "../domain/paletteViewModel";
import {
  formatRelativeOutputTime,
  GenericItemPreviewPane,
  OutputItemIcon,
  outputKindLabelKey,
  OutputPreviewPane,
  prStatusTone,
  SourceItemIcon,
  SourcePreviewPane,
  SourceStatusPill,
  sourceStatusTone,
} from "./PalettePreviewCards";
import { ThreadPreviewPane, type PreviewSubTaskOpenRequest } from "./ThreadPreviewPane";

const WIDE_PREVIEW_QUERY = "(min-width: 900px)";
const MOBILE_QUERY = "(max-width: 760px)";
const EMPTY_TERMS: readonly string[] = [];

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    notify => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return () => {};
      }
      const media = window.matchMedia(query);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    () =>
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia(query).matches
        : false,
    () => false,
  );
}

function useViewportWidth(): number {
  return useSyncExternalStore(
    notify => {
      if (typeof window === "undefined") return () => {};
      window.addEventListener("resize", notify, { passive: true });
      return () => window.removeEventListener("resize", notify);
    },
    () => (typeof window !== "undefined" ? window.innerWidth : 1280),
    () => 1280,
  );
}

function Bold({ parts }: { parts: readonly TextPart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.match ? (
          <strong key={index} className="dokod-palette__bold">
            {part.text}
          </strong>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

function shortDate(ms: number, locale: DokodLocale): string {
  if (!ms) return "";
  const date = new Date(ms);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return formatLocaleDateTime(
    date,
    sameYear
      ? { month: "numeric", day: "numeric" }
      : { year: "numeric", month: "numeric", day: "numeric" },
    locale,
  );
}

function fileBadgeMeta(
  item: Extract<PaletteItem, { kind: "file" }>,
  t: ReturnType<typeof useDokodI18n>["t"],
) {
  if (item.link) return { Icon: LinkIcon, kindLabel: t("common.commandPalette.fileKindLink") };
  if (item.contentType.startsWith("image/")) {
    return { Icon: ImageFileIcon, kindLabel: t("common.commandPalette.fileKindImage") };
  }
  if (
    item.contentType.includes("json") ||
    item.contentType.includes("javascript") ||
    item.contentType.includes("typescript") ||
    /\.(ts|tsx|js|jsx|py|go|rs|css|html|json|yaml|yml|sh)$/i.test(item.name)
  ) {
    return { Icon: FileCodeIcon, kindLabel: t("common.commandPalette.fileKindDoc") };
  }
  if (
    item.contentType.startsWith("text/") ||
    item.contentType.includes("pdf") ||
    item.contentType.includes("markdown") ||
    /\.(md|txt|pdf|doc|docx|csv)$/i.test(item.name)
  ) {
    return { Icon: FileTextIcon, kindLabel: t("common.commandPalette.fileKindDoc") };
  }
  return { Icon: FileIcon, kindLabel: t("common.commandPalette.fileKindFile") };
}

function tabCount(count: number | undefined, hasMore = false) {
  return count === undefined ? undefined : (
    <Badge size="sm" className="dokod-search-tab-count">
      <RollingNumber value={count} />
      {hasMore ? "+" : null}
    </Badge>
  );
}

const SearchResultRow = memo(function SearchResultRow({
  item,
  taskEnvironment,
  mainRouterConversationId,
  terms,
  selected,
  currentSurface,
  showPreview,
  unarchiving,
  onLocateOutput,
  onOpenOutputTask,
  onUnarchiveTask,
}: {
  taskEnvironment?: TaskWorkspaceEnvironment;
  mainRouterConversationId?: string;
  item: PaletteDisplayItem;
  terms: readonly string[];
  selected: boolean;
  currentSurface: WorkbenchSurface;
  showPreview: boolean;
  unarchiving?: boolean;
  onLocateOutput?: (item: PaletteOutputItem) => void;
  onOpenOutputTask?: (taskThreadId: string) => void;
  onUnarchiveTask?: (threadId: string) => void;
}) {
  const { t, locale } = useDokodI18n();

  if (item.kind === "archived") {
    const archived = item.archived;
    const isTask = archived.kind === "task";
    return (
      <>
        {isTask ? (
          <TaskWorkspaceEnvironmentIcon
            className="dokod-search-row-tile dokod-search-row-tile--task"
            environment={taskEnvironment}
          />
        ) : (
          <span className="dokod-search-row-tile" aria-hidden="true">
            <MessageSquareTextIcon size={15} aria-hidden />
          </span>
        )}
        <span className="min-w-0">
          <span className="dokod-search-row-title block truncate type-small">
            <Bold parts={splitMatches(archived.title, terms)} />
          </span>
          {archived.snippet ? (
            <span className="dokod-search-row-subtitle block truncate type-meta">
              <Bold parts={snippetParts(archived.snippet, terms)} />
            </span>
          ) : null}
        </span>
        <span className="dokod-search-row-end">
          {isTask && onUnarchiveTask && (selected || !showPreview) ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={unarchiving}
              data-testid="palette-archived-unarchive-btn"
              data-palette-action-btn={selected ? "" : undefined}
              onMouseDown={event => event.preventDefault()}
              onClick={event => {
                event.stopPropagation();
                onUnarchiveTask(archived.threadId);
              }}
            >
              <ArchiveRestoreLinedIcon aria-hidden size={12} />
              {t("assistant.ux.historyUnarchive")}
            </Button>
          ) : selected ? (
            <kbd className="dokod-search-row-enter" aria-hidden="true">
              ↵
            </kbd>
          ) : (
            <span className="type-meta tabular-nums text-[var(--text-tertiary)] max-[560px]:hidden">
              {shortDate(archived.timestampMs, locale)}
            </span>
          )}
        </span>
      </>
    );
  }

  if (item.kind === "output") {
    const output = item.output;
    const relativeTime = formatRelativeOutputTime(output.timestampMs, locale);
    const kindLabel = t(outputKindLabelKey(output.kind));
    const provenance =
      output.sourceConversationTitle ||
      output.subtitle ||
      output.taskTitle ||
      kindLabel;
    const secondaryProvenance =
      output.kind === "pull-request" &&
      output.subtitle &&
      output.subtitle !== provenance
        ? output.subtitle
        : output.taskTitle && output.taskTitle !== provenance
          ? output.taskTitle
          : "";
    const statusChipLabel = output.prState
      ? t(`assistant.inbox.cards.pullRequest.badges.${output.prState}`)
      : null;
    const canLocate = Boolean(buildOutputLocateTarget(output));
    const showNarrowActions = !showPreview && (canLocate || Boolean(output.taskThreadId));

    return (
      <>
        <span className="dokod-search-row-tile" aria-hidden="true">
          <OutputItemIcon item={output} size={15} />
        </span>
        <span className="min-w-0">
          <span className="dokod-search-row-title-line">
            <span className="dokod-search-row-title truncate type-small">
              <Bold parts={splitMatches(output.title, terms)} />
            </span>
            {statusChipLabel ? (
              <StatusBadge
                size="sm"
                tone={prStatusTone(output.prState)}
                label={statusChipLabel}
              />
            ) : null}
          </span>
          <span className="dokod-search-row-sub type-meta">
            <span className="truncate">
              <Bold parts={splitMatches(provenance, terms)} />
            </span>
            {secondaryProvenance ? (
              <Badge variant="default" size="sm" className="max-w-[120px]">
                <span className="truncate">{secondaryProvenance}</span>
              </Badge>
            ) : (
              <Badge variant="default" size="sm">{kindLabel}</Badge>
            )}
          </span>
          {showNarrowActions ? (
            <span
              className="dokod-search-row-inline-actions"
              onMouseDown={event => event.preventDefault()}
              onClick={event => event.stopPropagation()}
            >
              {canLocate && onLocateOutput ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  data-testid="palette-inline-locate-btn"
                  data-palette-action-btn={selected ? "" : undefined}
                  onClick={event => {
                    event.stopPropagation();
                    onLocateOutput(output);
                  }}
                >
                  <LocateCrosshairLinedIcon aria-hidden size={12} />
                  {t("common.commandPalette.outputs.locateConversation")}
                </Button>
              ) : null}
              {output.taskThreadId && onOpenOutputTask ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="palette-inline-task-btn"
                  data-palette-action-btn={selected ? "" : undefined}
                  onClick={event => {
                    event.stopPropagation();
                    onOpenOutputTask(output.taskThreadId!);
                  }}
                >
                  <TaskIcon aria-hidden size={12} />
                  {t("common.commandPalette.outputs.openTask")}
                </Button>
              ) : null}
            </span>
          ) : null}
        </span>
        <span className="dokod-search-row-end">
          {selected ? (
            <kbd className="dokod-search-row-enter" aria-hidden="true">
              ↵
            </kbd>
          ) : relativeTime ? (
            <span className="type-meta tabular-nums text-[var(--text-tertiary)] max-[560px]:hidden">
              {relativeTime}
            </span>
          ) : (
            <ArrowRightIcon size={13} aria-hidden className="dokod-search-row-chevron" />
          )}
        </span>
      </>
    );
  }

  if (item.kind === "source") {
    const source = item.source;
    const inlineDetails = !showPreview ? source.details.slice(0, 2) : [];
    const statusTone = sourceStatusTone(source.live, source.statusLabel, t);
    const showStatusPill = !showPreview || statusTone === "warn";
    const showStatusDot =
      !showStatusPill && (source.kind !== "repository" || !source.live);
    return (
      <>
        <span className="dokod-search-row-tile" aria-hidden="true">
          <SourceItemIcon kind={source.iconKind} size={15} />
        </span>
        <span className="min-w-0">
          <span className="dokod-search-row-title-line">
            <span className="dokod-search-row-title truncate type-small">
              <Bold parts={splitMatches(source.name, terms)} />
            </span>
          </span>
          {source.subtitle ? (
            <span className="dokod-search-row-subtitle block truncate type-meta">
              <Bold parts={splitMatches(source.subtitle, terms)} />
            </span>
          ) : null}
          {inlineDetails.length > 0 ? (
            <span className="dokod-search-row-inline-meta" data-testid="palette-inline-source-meta">
              {inlineDetails.map((detail) => (
                <Badge key={`${source.id}:${detail.labelKey}`} variant="default" size="sm" className="max-w-[180px]">
                  <span className="truncate">
                    {t(`common.commandPalette.sources.detailLabels.${detail.labelKey}`)}: {detail.value}
                  </span>
                </Badge>
              ))}
            </span>
          ) : null}
        </span>
        <span className="dokod-search-row-end">
          {showStatusPill ? (
            <SourceStatusPill live={source.live} label={source.statusLabel} />
          ) : showStatusDot ? (
            <StatusDot
              tone={source.live ? "green" : "neutral"}
              size="xs"
              title={source.statusLabel}
            />
          ) : null}
          {selected ? (
            <kbd className="dokod-search-row-enter max-[560px]:hidden" aria-hidden="true">
              ↵
            </kbd>
          ) : null}
        </span>
      </>
    );
  }

  if (item.kind === "quickAsk") {
    const HomeIcon = workbenchSurfaceGlyphs.home;
    return (
      <>
        <span className="dokod-search-row-tile" aria-hidden="true">
          {item.mode === "main" ? (
            <HomeIcon size={15} filled={currentSurface === "home"} aria-hidden />
          ) : (
            <SendToChatLinedIcon size={15} aria-hidden />
          )}
        </span>
        <span className="min-w-0">
          <span className="dokod-search-row-title block truncate type-small">
            {item.label}
          </span>
          <span className="dokod-search-row-subtitle block truncate type-meta">
            “{item.prompt}”
          </span>
        </span>
        <span className="dokod-search-row-end">
          {selected ? (
            <kbd className="dokod-search-row-enter" aria-hidden="true">
              ↵
            </kbd>
          ) : (
            <ArrowRightIcon size={13} aria-hidden className="dokod-search-row-chevron" />
          )}
        </span>
      </>
    );
  }

  if (item.kind === "action") {
    const SurfaceIcon =
      item.action.kind === "surface"
        ? workbenchSurfaceGlyphs[item.action.surface]
        : item.action.kind === "createProject"
          ? SendToChatLinedIcon
          : item.action.kind === "openArchivedHistory"
            ? ArchiveHistoryIcon
            : item.action.kind === "openPromptTemplates"
              ? FileTextIcon
              : item.action.kind === "manageWorkflows"
                ? DollarLinedIcon
                : item.action.kind === "openPersona"
                  ? SparklesLinedIcon
                  : item.action.kind === "openProactive"
                    ? SendToChatLinedIcon
                    : item.action.kind === "connectLocalMac"
                      ? LocalRuntimeLinedIcon
                      : item.action.kind === "createAutomation"
                        ? RecentLinedIcon
                        : item.action.kind === "openLiveWall"
                          ? ViewGridLinedIcon
                          : item.action.kind === "openSkills"
                            ? workbenchSurfaceGlyphs.connectors
                            : item.action.kind === "assistantSettings" || item.action.kind === "assistantPreferences" || item.action.kind === "openAssistantMemory"
                              ? DokoSettingsIcon
                              : item.action.kind === "settings"
                                ? SettingsIcon
                                : item.action.kind === "settingsAppearance"
                                  ? MessageSquareTextIcon
                                  : item.action.kind === "toggleTheme"
                                    ? PaletteLinedIcon
                                    : item.action.kind === "settingsVoice"
                                      ? MicIcon
                                      : item.action.kind === "openShortcuts"
                                        ? KeyboardIcon
                                        : GridLeftLinedIcon;
    const isCurrent =
      item.action.kind === "surface" && currentSurface === item.action.surface;
    return (
      <>
        <span className="dokod-search-row-tile" aria-hidden="true">
          {item.action.kind === "surface" ? (
            <SurfaceIcon size={15} filled={isCurrent} aria-hidden />
          ) : (
            <SurfaceIcon size={15} aria-hidden />
          )}
        </span>
        <span className="min-w-0">
          <span className="dokod-search-row-title block truncate type-small">
            <Bold parts={splitMatches(item.action.label, terms)} />
          </span>
          {item.action.hint ? (
            <span className="dokod-search-row-subtitle block truncate type-meta">
              <Bold parts={splitMatches(item.action.hint, terms)} />
            </span>
          ) : null}
        </span>
        <span className="dokod-search-row-end">
          {isCurrent ? (
            <Badge variant="secondary" size="sm">
              {t("common.commandPalette.currentSurfaceBadge")}
            </Badge>
          ) : null}
          {selected ? (
            <kbd className="dokod-search-row-enter" aria-hidden="true">
              ↵
            </kbd>
          ) : !isCurrent ? (
            <ArrowRightIcon size={13} aria-hidden className="dokod-search-row-chevron" />
          ) : null}
        </span>
      </>
    );
  }

  if (item.kind === "file") {
    const { Icon: FileTypeIcon, kindLabel } = fileBadgeMeta(item, t);
    const folder = (
      item.path.endsWith(item.name) ? item.path.slice(0, -item.name.length) : item.path
    ).replace(/\/+$/, "");
    const driveRoot = t("common.commandPalette.driveRoot");
    const location = folder
      ? `${driveRoot}${folder.startsWith("/") ? "" : "/"}${folder}`
      : driveRoot;
    return (
      <>
        <span className="dokod-search-row-tile" aria-hidden="true">
          <FileTypeIcon size={15} aria-hidden />
        </span>
        <span className="min-w-0">
          <span className="dokod-search-row-title block truncate type-small">
            <Bold parts={splitMatches(item.name, terms)} />
          </span>
          <span className="dokod-search-row-sub type-meta">
            <span className="truncate">{location}</span>
            <Badge variant="default" size="sm">{kindLabel}</Badge>
          </span>
        </span>
        <span className="dokod-search-row-end">
          {selected ? (
            <kbd className="dokod-search-row-enter" aria-hidden="true">
              ↵
            </kbd>
          ) : (
            <ArrowRightIcon size={13} aria-hidden className="dokod-search-row-chevron" />
          )}
        </span>
      </>
    );
  }

  const displayTitle =
    item.untitled &&
    item.threadOrigin === "router" &&
    mainRouterConversationId &&
    item.threadId === mainRouterConversationId
      ? t("assistant.routerConversations.mainConversation")
      : item.title;

  return (
    <>
      {item.threadOrigin === "router" ? (
        <span className="dokod-search-row-tile" aria-hidden="true">
          <MessageSquareTextIcon size={15} aria-hidden />
        </span>
      ) : (
        <TaskWorkspaceEnvironmentIcon
          className="dokod-search-row-tile dokod-search-row-tile--task"
          environment={taskEnvironment}
        />
      )}
      <span className="min-w-0">
        <span className="dokod-search-row-title block truncate type-small">
          <Bold parts={splitMatches(displayTitle, terms)} />
        </span>
        {item.initialTitle &&
        terms.length > 0 &&
        (!item.snippet || splitMatches(item.initialTitle, terms).some(part => part.match)) ? (
          <span className="dokod-search-row-subtitle block truncate type-meta">
            {t("common.commandPalette.initialTitlePrefix")}
            <Bold parts={splitMatches(item.initialTitle, terms)} />
          </span>
        ) : item.snippet ? (
          <span className="dokod-search-row-subtitle block truncate type-meta">
            <Bold parts={snippetParts(item.snippet, terms)} />
          </span>
        ) : null}
      </span>
      <span className="dokod-search-row-end">
        {selected ? (
          <kbd className="dokod-search-row-enter" aria-hidden="true">
            ↵
          </kbd>
        ) : (
          <span className="type-meta tabular-nums text-[var(--text-tertiary)] max-[560px]:hidden">
            {shortDate(item.createdAtMs, locale)}
          </span>
        )}
      </span>
    </>
  );
});

function Centered({ children, role }: { children: ReactNode; role?: "status" | "alert" }) {
  return (
    <div
      role={role}
      className="flex flex-1 items-center justify-center px-6 py-10 text-center type-small text-[var(--text-secondary)]"
    >
      {children}
    </div>
  );
}

export interface TopbarSearchDockModalProps {
  readonly getAssistantScope?: () => IInstantiationService | null;
  readonly subscribeAssistantScope?: (listener: () => void) => () => void;
}

/**
 * Global Command Palette (`Cmd+K` / `Ctrl+K`) with `@dokod/ui-system` Tabs
 * supporting Tasks, global Outputs, mounted Sources, and Actions.
 */
export function TopbarSearchDockModal({
  getAssistantScope,
  subscribeAssistantScope,
}: TopbarSearchDockModalProps = {}) {
  return (
    <DokodMotionProvider>
      <TopbarSearchDockExpanded
        getAssistantScope={getAssistantScope}
        subscribeAssistantScope={subscribeAssistantScope}
      />
    </DokodMotionProvider>
  );
}

function TopbarSearchDockExpanded({
  getAssistantScope,
  subscribeAssistantScope,
}: TopbarSearchDockModalProps) {
  const { t, locale } = useDokodI18n();
  const container = useService(IInstantiationService);
  const service = useService(ICommandPalette);
  const state = useSnapshot(service.store);
  const workbench = useService(IAgentWorkbench);
  const driveViewer = useService(IDriveItemViewer);
  // Keep only this field: memoized callbacks share this render's scope, so holding the whole
  // Workbench snapshot here would keep past task data in memory.
  const { surface: currentSurface } = useSnapshot(workbench.store);
  const pullRequestBridge = useContext(MarkdownPullRequestContext);

  const getAssistantScopeRef = useRef(getAssistantScope);
  getAssistantScopeRef.current = getAssistantScope;
  const subscribeAssistantScopeRef = useRef(subscribeAssistantScope);
  subscribeAssistantScopeRef.current = subscribeAssistantScope;

  const contextController = useMemo(
    () =>
      new PaletteContextController({
        container,
        getAssistantScope: () => getAssistantScopeRef.current?.() ?? null,
        subscribeAssistantScope: (listener) =>
          subscribeAssistantScopeRef.current?.(listener) ?? (() => {}),
      }),
    [container],
  );
  useEffect(preloadOutputDocumentPreview, []);
  useEffect(() => {
    return () => contextController.dispose();
  }, [contextController]);
  useEffect(() => {
    contextController.setPullRequestOpener(
      pullRequestBridge
        ? (repository, number, externalUrl) =>
            pullRequestBridge.openPullRequest(repository, number, "summary", {
              externalUrl,
            })
        : undefined,
    );
  }, [contextController, pullRequestBridge]);
  useEffect(() => {
    contextController.syncView({
      open: state.open,
      activeTab: state.activeTab,
      locale,
    });
  }, [contextController, locale, state.activeTab, state.open]);

  const contextState = useSnapshot(contextController.store);

  const reducedMotion = Boolean(useReducedMotion());
  const showPreview = useMediaQuery(WIDE_PREVIEW_QUERY);
  const mobile = useMediaQuery(MOBILE_QUERY);
  const viewportWidth = useViewportWidth();
  const listboxId = useId();

  const frameRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const [pointerAim] = useState(createPointerAim);
  /** Pending selection of the row under a pointer that is on its way to the preview. */
  const heldSelectTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearHeldSelect = useCallback(() => {
    clearTimeout(heldSelectTimerRef.current);
    listRef.current?.removeAttribute("data-aiming");
  }, []);

  const composingRef = useRef(false);
  const clearingCompositionRef = useRef(false);
  const clearingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSentQueryRef = useRef(state.query);
  const [inputValue, setInputValue] = useState(state.query);
  const inputValueRef = useRef(inputValue);
  inputValueRef.current = inputValue;
  useEffect(() => clearHeldSelect, [clearHeldSelect, state.open, state.activeTab, inputValue]);
  const shortcuts = useShortcuts();
  const shortcutLabel = shortcuts.label("openSearch");

  useEffect(() => service.setPreviewEnabled(showPreview), [service, showPreview]);

  useEffect(() => {
    return () => {
      if (clearingTimerRef.current !== null) {
        clearTimeout(clearingTimerRef.current);
        clearingTimerRef.current = null;
      }
    };
  }, []);

  // Keep controlled input synced cleanly without disturbing CJK IME composition.
  useEffect(() => {
    if (!state.open) {
      composingRef.current = false;
      clearingCompositionRef.current = false;
      if (clearingTimerRef.current !== null) {
        clearTimeout(clearingTimerRef.current);
        clearingTimerRef.current = null;
      }
      lastSentQueryRef.current = "";
      lastPointerPosRef.current = null;
      setInputValue("");
      return;
    }
    if (!composingRef.current && service.store.query !== lastSentQueryRef.current) {
      lastSentQueryRef.current = service.store.query;
      setInputValue(service.store.query);
    }
  }, [state.open, state.query, service]);

  // Focus input immediately on open (focus restoration on close is owned by TopbarSearchDock).
  useEffect(() => {
    if (!state.open) return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [state.open]);

  const filterTerms = useMemo(() => {
    if (state.terms.length > 0) return state.terms;
    const trimmed = state.query.trim();
    if (!trimmed) return EMPTY_TERMS;
    return trimmed
      .toLocaleLowerCase()
      .split(/\s+/)
      .filter(Boolean);
  }, [state.query, state.terms]);
  const searching = filterTerms.length > 0;

  const rawOutputs = state.outputs;
  const sourcesLoading = state.sourcesLoading;
  const sourcesPending = state.sourcesPending;
  const sourcesError = Boolean(state.sourcesError);
  const unarchivingIds = contextState.unarchivingIds;

  const focusSearchInput = useCallback(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const retrySources = useCallback(() => {
    focusSearchInput();
    playUiSound("tick");
    service.retrySearch();
  }, [focusSearchInput, service]);

  const handleUnarchiveTask = useCallback(
    (threadId: string) => {
      focusSearchInput();
      playUiSound("tick");
      void contextController.unarchiveTask(threadId).then((ok) => {
        if (ok) service.removeArchivedThread(threadId);
      });
    },
    [contextController, focusSearchInput, service],
  );

  const retrySearch = useCallback(() => {
    focusSearchInput();
    service.retrySearch();
  }, [focusSearchInput, service]);

  const retryLoadMore = useCallback(() => {
    focusSearchInput();
    playUiSound("tick");
    service.retryLoadMore();
  }, [focusSearchInput, service]);

  const sourceLabels = useMemo(
    () => ({
      live: t("common.commandPalette.sources.live"),
      connected: t("common.commandPalette.sources.connected"),
      offline: t("common.commandPalette.sources.offline"),
      unknown: t("common.commandPalette.sources.unknown"),
      needsAuth: t("common.commandPalette.sources.needsAuth"),
      reauthRequired: t("common.commandPalette.sources.reauthRequired"),
      localComputer: t("common.commandPalette.sources.localComputer"),
      cloudComputer: t("common.commandPalette.sources.cloudComputer"),
      oauthConnector: t("common.commandPalette.sources.oauthConnector"),
      imChannel: t("common.commandPalette.sources.imChannel"),
      feishu: t("common.commandPalette.sources.channels.feishu"),
      lark: t("common.commandPalette.sources.channels.lark"),
      slack: t("common.commandPalette.sources.channels.slack"),
      telegram: t("common.commandPalette.sources.channels.telegram"),
      discord: t("common.commandPalette.sources.channels.discord"),
    }),
    [t],
  );

  const projectedSources = useMemo(
    () => (state.activeTab === "sources" ? projectSearchSources(state.sources, sourceLabels) : []),
    [sourceLabels, state.activeTab, state.sources],
  );

  const archivedItems = useMemo<readonly PaletteArchivedItem[]>(
    () =>
      state.archivedThreads.map(hit => ({
        kind: hit.threadOrigin === "router" ? "project" : "task",
        id: hit.threadId,
        threadId: hit.threadId,
        ...(hit.threadOrigin ? { threadOrigin: hit.threadOrigin } : {}),
        title: hit.title,
        timestampMs: hit.createdAtMs,
        ...(hit.snippet ? { snippet: hit.snippet } : {}),
        ...(hit.messageId ? { messageId: hit.messageId } : {}),
        ...(hit.runId ? { runId: hit.runId } : {}),
        ...(hit.authorRole ? { authorRole: hit.authorRole } : {}),
      })),
    [state.archivedThreads],
  );

  const tabView = useMemo(
    () =>
      composePaletteTabView({
        activeTab: state.activeTab,
        serviceGroups: state.groups,
        outputs: rawOutputs,
        sources: projectedSources,
        archived: archivedItems,
        searching,
        labels: {
          outputsGroup: t("common.commandPalette.tabs.outputs"),
          sourcesGroup: t("common.commandPalette.tabs.sources"),
          sourceGroups: {
            workspace: t("common.commandPalette.sources.groups.workspace"),
            repository: t("common.commandPalette.sources.groups.repository"),
            channel: t("common.commandPalette.sources.groups.channel"),
            connector: t("common.commandPalette.sources.groups.connector"),
          },
          archivedTasksGroup: t("assistant.ux.historyTabTasks"),
          archivedProjectsGroup: t("assistant.ux.historyTabProjects"),
          actionGroups: {
            tasks: t("common.commandPalette.actionGroups.tasks"),
            compute: t("agent.navigation.labels.unifiedAgentComputers"),
            integrations: t("common.commandPalette.actionGroups.integrations"),
            assistant: t("common.commandPalette.actionGroups.assistant"),
            system: t("common.commandPalette.actionGroups.system"),
          },
        },
      }),
    [archivedItems, projectedSources, rawOutputs, searching, state.activeTab, state.groups, t],
  );

  const items = tabView.items;
  const visibleKeys = useMemo(() => items.map((item) => item.key), [items]);

  useEffect(() => {
    if (!state.open) return;
    service.syncVisibleSelection(visibleKeys);
  }, [service, state.open, visibleKeys]);

  const activeSelectedKey = useMemo(() => {
    if (state.selected && visibleKeys.includes(state.selected)) {
      return state.selected;
    }
    return visibleKeys[0] ?? "";
  }, [state.selected, visibleKeys]);

  const selectedItem = useMemo(
    () => items.find((item) => item.key === activeSelectedKey) ?? null,
    [activeSelectedKey, items],
  );

  const lastSelectionViaRef = useRef<"keyboard" | "pointer">("keyboard");

  useEffect(() => {
    if (!state.open || state.activeTab !== "archived") {
      lastSelectionViaRef.current = "keyboard";
      return;
    }
    if (selectedItem?.kind === "archived") {
      if (lastSelectionViaRef.current === "pointer" && selectedItem.key === state.selected) {
        return;
      }
      service.previewThread(
        selectedItem.key,
        selectedItem.archived.threadId,
        "keyboard",
        selectedItem.archived.messageId,
        selectedItem.archived.threadOrigin ?? (selectedItem.archived.kind === "project" ? "router" : undefined),
      );
    }
  }, [selectedItem, service, state.activeTab, state.open, state.selected]);

  const handleTabChange = useCallback(
    (nextTab: PaletteTab) => {
      if (nextTab === state.activeTab) return;
      // Flush dirty domains synchronously before switching tabs so the first render
      // on the new tab already has fresh items and initializes selection on the new top item.
      contextController.syncView({
        open: service.store.open,
        activeTab: nextTab,
        locale,
      });
      service.setActiveTab(nextTab);
      if (listRef.current) listRef.current.scrollTop = 0;
    },
    [contextController, locale, service, state.activeTab],
  );

  // Reset the outer scroll container whenever the palette opens, changes category tab,
  // or modifies the query so the newly reset top selection always starts in view.
  useEffect(() => {
    if (!state.open) return;
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [state.open, state.activeTab, state.query]);

  const queryPaletteActionButtons = useCallback((): HTMLButtonElement[] => {
    const frame = frameRef.current;
    if (!frame) return [];
    return [
      ...frame.querySelectorAll<HTMLButtonElement>(
        '[data-palette-action-btn]:not(:disabled)',
      ),
    ];
  }, []);

  // Dismiss cleanly on Escape (when not mid-IME composition and no modal dialog sits above),
  // cycle category tabs on Tab / Shift+Tab ONLY while the search input is focused, and allow
  // Tab / Shift+Tab / ArrowLeft keyboard navigation across preview, inline, and retry buttons.
  useEffect(() => {
    if (!state.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"]:not([data-modal="false"]), [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"]:not([data-modal="false"])',
        )
      )
        return;

      const active = document.activeElement;
      const inputEl = inputRef.current;
      const isInputFocused = active === inputEl;
      const isActionButtonFocused =
        active instanceof HTMLButtonElement &&
        Boolean(frameRef.current?.contains(active)) &&
        active.hasAttribute("data-palette-action-btn");

      if (event.key === "Tab") {
        if (composingRef.current || isImeKeyboardEvent(event)) return;
        if (isActionButtonFocused) {
          const buttons = queryPaletteActionButtons();
          const currentIndex = buttons.indexOf(active);
          if (currentIndex >= 0) {
            event.preventDefault();
            const nextIndex = currentIndex + (event.shiftKey ? -1 : 1);
            if (nextIndex >= 0 && nextIndex < buttons.length) {
              buttons[nextIndex]!.focus({ preventScroll: true });
            } else {
              inputEl?.focus({ preventScroll: true });
            }
            return;
          }
        }
        if (isInputFocused || !frameRef.current?.contains(active)) {
          event.preventDefault();
          const nextTab = nextPaletteTab(service.store.activeTab, event.shiftKey ? -1 : 1);
          playUiSound("tick", { volume: 0.45 });
          handleTabChange(nextTab);
          inputEl?.focus({ preventScroll: true });
          return;
        }
        return;
      }

      if (event.key === "ArrowLeft" && isActionButtonFocused) {
        event.preventDefault();
        inputEl?.focus({ preventScroll: true });
        return;
      }

      if (event.key !== "Escape") return;
      if (composingRef.current || isImeKeyboardEvent(event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (isActionButtonFocused) {
        inputEl?.focus({ preventScroll: true });
        return;
      }
      if (inputValueRef.current.length > 0) {
        setInputValue("");
        lastSentQueryRef.current = "";
        service.setQuery("");
        inputEl?.focus();
        return;
      }
      service.close({ restoreFocus: true });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [handleTabChange, queryPaletteActionButtons, service, state.open]);

  const commitQuery = useCallback(
    (next: string) => {
      if (next === lastSentQueryRef.current) return;
      lastSentQueryRef.current = next;
      service.setQuery(next);
      if (listRef.current) listRef.current.scrollTop = 0;
    },
    [service],
  );

  const scrollSelectedIntoView = useCallback((key: string) => {
    requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list) return;
      const target = list.querySelector<HTMLElement>(`[data-search-key="${CSS.escape(key)}"]`);
      target?.scrollIntoView({ block: "nearest" });
    });
  }, []);

  const selectItem = useCallback(
    (item: PaletteDisplayItem, via: "keyboard" | "pointer") => {
      clearHeldSelect();
      lastSelectionViaRef.current = via;
      if (item.kind === "archived") {
        service.previewThread(
          item.key,
          item.archived.threadId,
          via,
          item.archived.messageId,
          item.archived.threadOrigin ?? (item.archived.kind === "project" ? "router" : undefined),
        );
        return;
      }
      service.select(item.key, via);
    },
    [clearHeldSelect, service],
  );

  const handleLocateOutputConversation = useCallback(
    (item: PaletteOutputItem) => {
      contextController.locateOutput(item);
    },
    [contextController],
  );

  const handleOpenOutputTask = useCallback(
    (taskThreadId: string) => {
      contextController.openTask(taskThreadId);
    },
    [contextController],
  );

  const handleOpenOutput = useCallback(
    (item: PaletteOutputItem) => {
      contextController.openOutput(item);
    },
    [contextController],
  );

  const handleActivateSource = useCallback(
    (source: PaletteSourceItem) => {
      contextController.activateSource(source);
    },
    [contextController],
  );

  const handleOpenArchived = useCallback(
    (item: PaletteArchivedItem) => {
      contextController.openArchivedItem(item, filterTerms);
    },
    [contextController, filterTerms],
  );

  const handleOpenPreviewSubTask = useCallback(
    (request: PreviewSubTaskOpenRequest) => {
      contextController.openSubTask(request);
    },
    [contextController],
  );

  const activateItem = useCallback(
    (item: PaletteDisplayItem) => {
      if (item.kind === "output") {
        handleOpenOutput(item.output);
        return;
      }
      if (item.kind === "source") {
        handleActivateSource(item.source);
        return;
      }
      if (item.kind === "archived") {
        handleOpenArchived(item.archived);
        return;
      }
      service.activate(item.key);
    },
    [handleActivateSource, handleOpenArchived, handleOpenOutput, service],
  );

  const activeHasMore =
    state.activeTab === "tasks"
      ? state.tasksHasMore
      : state.activeTab === "archived"
        ? state.archivedHasMore
        : state.activeTab === "outputs"
          ? state.outputsHasMore
          : state.activeTab === "sources"
            ? state.sourcesHasMore
            : false;
  const activeLoadingMore =
    state.activeTab === "tasks"
      ? state.tasksLoadingMore
      : state.activeTab === "archived"
        ? state.archivedLoadingMore
        : state.activeTab === "outputs"
          ? state.outputsLoadingMore
          : state.activeTab === "sources"
            ? state.sourcesLoadingMore
            : false;
  const activeLoadMoreError =
    state.activeTab === "tasks"
      ? state.tasksLoadMoreError
      : state.activeTab === "archived"
        ? state.archivedLoadMoreError
        : state.activeTab === "outputs"
          ? state.outputsLoadMoreError
          : state.activeTab === "sources"
            ? state.sourcesLoadMoreError
            : "";
  const activeLoadMorePaused =
    state.activeTab === "tasks"
      ? state.tasksLoadMorePaused
      : state.activeTab === "archived"
        ? state.archivedLoadMorePaused
        : state.activeTab === "outputs"
          ? state.outputsLoadMorePaused
          : state.activeTab === "sources"
            ? state.sourcesLoadMorePaused
            : false;

  const handleInputKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      clearHeldSelect();
      if (composingRef.current || isImeKeyboardEvent(event)) {
        return;
      }

      if (
        event.key === "ArrowRight" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const inputEl = event.currentTarget;
        const atEnd =
          inputEl.selectionStart === inputEl.value.length &&
          inputEl.selectionEnd === inputEl.value.length;
        if (atEnd) {
          const buttons = queryPaletteActionButtons();
          if (buttons.length > 0) {
            event.preventDefault();
            buttons[0]!.focus({ preventScroll: true });
            return;
          }
        }
      }

      const isNext = event.key === "ArrowDown";
      const isPrev = event.key === "ArrowUp";

      if (isNext || isPrev) {
        if (!items.length) return;
        event.preventDefault();
        const currentIndex = items.findIndex(item => item.key === activeSelectedKey);
        const delta = isNext ? 1 : -1;
        if (
          isNext &&
          currentIndex >= 0 &&
          currentIndex >= items.length - 4 &&
          activeHasMore &&
          !activeLoadingMore &&
          !activeLoadMoreError &&
          !activeLoadMorePaused
        ) {
          service.loadMore();
        }
        if (
          isNext &&
          currentIndex === items.length - 1 &&
          (activeLoadingMore || (activeHasMore && !activeLoadMoreError && !activeLoadMorePaused))
        ) {
          return;
        }
        const nextIndex =
          currentIndex < 0
            ? delta > 0
              ? 0
              : items.length - 1
            : (currentIndex + delta + items.length) % items.length;
        const nextItem = items[nextIndex];
        if (nextItem) {
          if (nextItem.key !== activeSelectedKey) {
            playUiSound("tick", { volume: 0.35 });
          }
          selectItem(nextItem, "keyboard");
          scrollSelectedIntoView(nextItem.key);
        }
        return;
      }

      if (event.key === "Home" && items.length && !inputValue) {
        event.preventDefault();
        const firstItem = items[0]!;
        if (firstItem.key !== activeSelectedKey) {
          playUiSound("tick", { volume: 0.35 });
        }
        selectItem(firstItem, "keyboard");
        scrollSelectedIntoView(firstItem.key);
        return;
      }

      if (event.key === "End" && items.length && !inputValue) {
        event.preventDefault();
        const lastItem = items[items.length - 1]!;
        if (lastItem.key !== activeSelectedKey) {
          playUiSound("tick", { volume: 0.35 });
        }
        selectItem(lastItem, "keyboard");
        scrollSelectedIntoView(lastItem.key);
        return;
      }

      if (event.key === "Enter") {
        if (event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        commitQuery(inputValue);
        if (!selectedItem || service.resultsPending()) {
          service.flushSearch();
          return;
        }
        playUiSound("detent");
        activateItem(selectedItem);
      }
    },
    [
      activateItem,
      activeHasMore,
      activeLoadMoreError,
      activeLoadMorePaused,
      activeLoadingMore,
      activeSelectedKey,
      clearHeldSelect,
      commitQuery,
      inputValue,
      items,
      queryPaletteActionButtons,
      scrollSelectedIntoView,
      selectItem,
      selectedItem,
      service,
    ],
  );

  const isTasksTab = state.activeTab === "tasks";
  const outputsBusy =
    state.activeTab === "outputs" &&
    (state.outputsLoading || state.outputsPending);
  const effectiveLoading =
    state.activeTab === "sources"
      ? (sourcesLoading || sourcesPending) && items.length === 0
      : state.activeTab === "archived"
        ? state.loading
        : state.activeTab === "outputs"
          ? outputsBusy
          : state.activeTab === "actions"
            ? false
            : state.loading;
  const showLoadingSpinner = useDelayedLoading(effectiveLoading, 120);
  const showLoadMoreSpinner = useDelayedLoading(activeLoadingMore, 100);

  // Automatically load the next page as the user scrolls near the bottom of the
  // results list (bounded by IntersectionObserver rootMargin; never loops on error or empty pages).
  useEffect(() => {
    if (
      !state.open ||
      !activeHasMore ||
      activeLoadingMore ||
      Boolean(activeLoadMoreError) ||
      activeLoadMorePaused ||
      effectiveLoading ||
      items.length === 0
    ) {
      return;
    }
    const sentinel = loadMoreSentinelRef.current;
    const root = listRef.current;
    if (!sentinel || !root || typeof IntersectionObserver !== "function") {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          service.loadMore();
        }
      },
      { root, rootMargin: "160px 0px", threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    activeHasMore,
    activeLoadMoreError,
    activeLoadMorePaused,
    activeLoadingMore,
    effectiveLoading,
    items.length,
    service,
    state.activeTab,
    state.open,
  ]);
  const empty =
    !items.length &&
    !effectiveLoading &&
    (state.activeTab !== "actions" || searching);

  const statusText =
    effectiveLoading && !items.length
      ? t("common.commandPalette.searching")
      : state.activeTab === "outputs" && state.outputsError && !items.length
        ? state.outputsError
        : state.activeTab === "sources" && sourcesError && !items.length
          ? t("common.commandPalette.sources.loadError")
          : (isTasksTab || state.activeTab === "archived") && (state.error || state.notice)
            ? state.error || state.notice
            : searching
              ? items.length
                ? t("common.commandPalette.resultsFound", { count: items.length })
                : t("common.commandPalette.noResults")
              : "";

  const tasksTabCount = searching ? tabView.counts.tasks : undefined;
  const outputsTabCount =
    state.outputsLoaded && tabView.counts.outputs > 0 ? tabView.counts.outputs : undefined;
  const sourcesTabCount =
    state.activeTab === "sources" && (state.sourcesTotal > 0 || tabView.counts.sources > 0)
      ? Math.max(state.sourcesTotal, tabView.counts.sources)
      : undefined;
  const actionsTabCount = searching ? tabView.counts.actions : undefined;
  const archivedTabCount =
    tabView.counts.archived > 0 ? tabView.counts.archived : undefined;

  const tabs = useMemo<readonly UnderlineTabItem<PaletteTab>[]>(
    () => [
      {
        value: "tasks",
        label: t("common.commandPalette.tabs.tasks"),
        icon: <TaskIcon size={14} aria-hidden />,
        count: tabCount(tasksTabCount, state.tasksHasMore),
        testId: "palette-tab-tasks",
      },
      {
        value: "outputs",
        label: t("common.commandPalette.tabs.outputs"),
        icon: <LayersLinedIcon size={14} aria-hidden />,
        count: tabCount(outputsTabCount, state.outputsHasMore),
        testId: "palette-tab-outputs",
      },
      {
        value: "sources",
        label: t("common.commandPalette.tabs.sources"),
        icon: <CpuLinedIcon size={14} aria-hidden />,
        count: tabCount(sourcesTabCount),
        testId: "palette-tab-sources",
      },
      {
        value: "actions",
        label: t("common.commandPalette.tabs.actions"),
        icon: <SlashSquareLinedIcon size={14} aria-hidden />,
        count: tabCount(actionsTabCount),
        testId: "palette-tab-actions",
      },
      {
        value: "archived",
        label: t("common.commandPalette.tabs.archived"),
        icon: <ArchiveBoxLinedIcon size={14} aria-hidden />,
        count: tabCount(archivedTabCount, state.archivedHasMore),
        testId: "palette-tab-archived",
      },
    ],
    [
      actionsTabCount,
      archivedTabCount,
      outputsTabCount,
      sourcesTabCount,
      state.archivedHasMore,
      state.outputsHasMore,
      state.tasksHasMore,
      t,
      tasksTabCount,
    ],
  );

  const placeholderText =
    state.activeTab === "outputs"
      ? t("common.commandPalette.outputs.searchPlaceholder")
      : state.activeTab === "sources"
        ? t("common.commandPalette.sources.searchPlaceholder")
        : state.activeTab === "archived"
          ? t("common.commandPalette.archived.searchPlaceholder")
          : t("common.commandPalette.placeholder");

  const desktopOpenWidth = showPreview
    ? Math.min(896, viewportWidth - 48)
    : Math.min(580, viewportWidth - 48);
  const frameWidth = mobile ? undefined : desktopOpenWidth;
  const frameTransition = {
    duration: reducedMotion ? 0 : 0.16,
    ease: DOKOD_EASE.out,
  };
  const exitTransition = {
    duration: reducedMotion ? 0 : 0.11,
    ease: DOKOD_EASE.out,
  };

  const selectedDomId = activeSelectedKey ? `${listboxId}-${activeSelectedKey}` : undefined;
  const portalTarget =
    typeof document !== "undefined"
      ? (document.querySelector(".dokod-workbench") ?? document.body)
      : null;
  if (!portalTarget) return null;

  const renderPreviewColumn = () => {
    if (!showPreview) return null;
    if (selectedItem?.kind === "output") {
      return (
        <OutputPreviewPane
          item={selectedItem.output}
          attachments={workbench.previewAttachments}
          driveViewer={driveViewer}
          onOpen={handleOpenOutput}
          onLocateConversation={handleLocateOutputConversation}
          onOpenTask={handleOpenOutputTask}
        />
      );
    }
    if (selectedItem?.kind === "source") {
      return (
        <SourcePreviewPane
          item={selectedItem.source}
          onActivate={handleActivateSource}
        />
      );
    }
    const shouldRenderThreadPreview =
      selectedItem?.kind === "thread" ||
      selectedItem?.kind === "archived" ||
      (state.activeTab === "tasks" &&
        (state.preview.phase !== "idle" ||
          items.some((item) => item.kind === "thread"))) ||
      (state.activeTab === "archived" &&
        (state.preview.phase !== "idle" ||
          items.some((item) => item.kind === "archived")));
    if (shouldRenderThreadPreview) {
      const archivedItem = selectedItem?.kind === "archived" ? selectedItem.archived : null;
      const selectedThreadFallbackTitle =
        archivedItem?.title ??
        (selectedItem?.kind === "thread"
          ? selectedItem.untitled &&
            selectedItem.threadOrigin === "router" &&
            contextState.mainRouterConversationId &&
            selectedItem.threadId === contextState.mainRouterConversationId
            ? t("assistant.routerConversations.mainConversation")
            : selectedItem.title
          : undefined);
      const archivedTaskAction =
        archivedItem?.kind === "task" ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={unarchivingIds.has(archivedItem.threadId)}
            data-testid="palette-preview-unarchive-btn"
            data-palette-action-btn=""
            onMouseDown={event => event.preventDefault()}
            onClick={() => handleUnarchiveTask(archivedItem.threadId)}
          >
            <ArchiveRestoreLinedIcon aria-hidden size={12} />
            {t("assistant.ux.historyUnarchive")}
          </Button>
        ) : undefined;
      return (
        <ThreadPreviewPane
          terms={state.terms.some(term => [...term].length >= 2) ? state.terms : []}
          onBeforeRetry={focusSearchInput}
          onOpenSubTask={handleOpenPreviewSubTask}
          fallbackTitle={selectedThreadFallbackTitle}
          mainRouterConversationId={contextState.mainRouterConversationId}
          headerAction={archivedTaskAction}
        />
      );
    }
    return (
      <GenericItemPreviewPane
        item={selectedItem}
        driveViewer={driveViewer}
        onActivate={activateItem}
      />
    );
  };

  return createPortal(
    <>
      <AnimatePresence>
        {state.open ? (
          <div
            key="dokod-search-overlay"
            className="dokod-search-dock"
            data-open="true"
            data-preview={showPreview ? "true" : "false"}
          >
            <motion.div
              key="dokod-search-scrim"
              className="dokod-search-scrim"
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: exitTransition }}
              transition={frameTransition}
              onMouseDown={event => {
                event.preventDefault();
                service.close({ restoreFocus: true });
              }}
            />

            <motion.div
              ref={frameRef}
              key="dokod-search-frame"
              className="dokod-search-frame"
              data-open="true"
              data-preview={showPreview ? "true" : "false"}
              style={frameWidth !== undefined ? { width: frameWidth } : undefined}
              initial={
                reducedMotion
                  ? { opacity: 1 }
                  : { opacity: 0, scale: 0.98, y: -4 }
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={
                reducedMotion
                  ? { opacity: 0, transition: { duration: 0 } }
                  : { opacity: 0, scale: 0.98, y: -4, transition: exitTransition }
              }
              transition={frameTransition}
            >
              <div className="dokod-search-header">
                <SearchIcon size={16} aria-hidden className="dokod-search-header-icon" />
                <Input
                  ref={inputRef}
                  type="text"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={listboxId}
                  aria-activedescendant={selectedDomId}
                  aria-autocomplete="list"
                  aria-label={t("common.commandPalette.title")}
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={inputValue}
                  onChange={event => {
                    if (clearingCompositionRef.current) {
                      if (inputRef.current && inputRef.current.value !== "") {
                        inputRef.current.value = "";
                      }
                      setInputValue("");
                      return;
                    }
                    const next = event.target.value;
                    setInputValue(next);
                    if (!composingRef.current) commitQuery(next);
                  }}
                  onCompositionStart={() => {
                    clearingCompositionRef.current = false;
                    composingRef.current = true;
                  }}
                  onCompositionEnd={event => {
                    composingRef.current = false;
                    if (clearingCompositionRef.current) {
                      if (inputRef.current && inputRef.current.value !== "") {
                        inputRef.current.value = "";
                      }
                      setInputValue("");
                      return;
                    }
                    const next = event.currentTarget.value;
                    setInputValue(next);
                    commitQuery(next);
                  }}
                  onBlur={event => {
                    if (clearingCompositionRef.current) return;
                    if (composingRef.current) {
                      composingRef.current = false;
                      const next = event.currentTarget.value;
                      setInputValue(next);
                      commitQuery(next);
                    }
                  }}
                  onKeyDown={handleInputKeyDown}
                  placeholder={placeholderText}
                  className="dokod-search-input h-full rounded-none border-0 bg-transparent px-0 shadow-none hover:border-0 focus-visible:border-0 focus-visible:shadow-none"
                />

                <div className="dokod-search-header-end">
                  {showLoadingSpinner && items.length > 0 ? (
                    <Spinner size={13} title={t("common.commandPalette.searching")} />
                  ) : null}

                  {inputValue ? (
                    <QuickTooltip label={t("common.commandPalette.clearAriaLabel")}>
                      <BareIconButton
                        type="button"
                        size="md"
                        aria-label={t("common.commandPalette.clearAriaLabel")}
                        sound="off"
                        onMouseDown={event => event.preventDefault()}
                        onClick={() => {
                          const wasComposing = composingRef.current;
                          composingRef.current = false;
                          setInputValue("");
                          commitQuery("");
                          if (wasComposing && inputRef.current) {
                            clearingCompositionRef.current = true;
                            if (clearingTimerRef.current !== null) {
                              clearTimeout(clearingTimerRef.current);
                            }
                            inputRef.current.value = "";
                            inputRef.current.blur();
                            clearingTimerRef.current = setTimeout(() => {
                              clearingTimerRef.current = null;
                              clearingCompositionRef.current = false;
                            }, 0);
                            inputRef.current.focus();
                            return;
                          }
                          inputRef.current?.focus();
                        }}
                      >
                        <CloseIcon size={13} aria-hidden />
                      </BareIconButton>
                    </QuickTooltip>
                  ) : null}

                  <QuickTooltip label={t("common.commandPalette.closeLabel")}>
                    <BareIconButton
                      type="button"
                      size="md"
                      className="dokod-search-chevron-btn is-open"
                      aria-label={t("common.commandPalette.closeLabel")}
                      sound="off"
                      onMouseDown={event => {
                        event.preventDefault();
                      }}
                      onClick={event => {
                        event.stopPropagation();
                        service.close({ restoreFocus: true });
                      }}
                    >
                      <ChevronDownIcon size={14} aria-hidden />
                    </BareIconButton>
                  </QuickTooltip>
                </div>
              </div>

              <div className="dokod-search-sheet">
                <div className="dokod-search-tabs">
                  <UnderlineTabs<PaletteTab>
                    variant="pill"
                    tabs={tabs}
                    value={state.activeTab}
                    onValueChange={handleTabChange}
                    ariaLabel={t("common.commandPalette.tabs.ariaLabel")}
                    scrollLeftLabel={t("common.commandPalette.tabs.scrollLeft")}
                    scrollRightLabel={t("common.commandPalette.tabs.scrollRight")}
                    preventMouseDownDefault
                    testId="palette-tabs"
                  />
                </div>

                <div className="dokod-search-sheet-inner">
                  <div className="dokod-search-body">
                    <div className={`dokod-search-results-col${showPreview ? " is-split" : ""}`}>
                      {state.activeTab === "sources" && sourcesError && items.length > 0 ? (
                        <div
                          role="alert"
                          className="dokod-search-inline-alert"
                        >
                          <span className="truncate">{t("common.commandPalette.sources.loadError")}</span>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={sourcesLoading}
                            data-palette-action-btn=""
                            onMouseDown={event => event.preventDefault()}
                            onClick={retrySources}
                          >
                            <RefreshIcon size={12} aria-hidden />
                            {t("common.actions.retry")}
                          </Button>
                        </div>
                      ) : null}

                      {state.activeTab === "archived" && state.error && items.length > 0 ? (
                        <div
                          role="alert"
                          className="dokod-search-inline-alert"
                        >
                          <span className="truncate">{state.error}</span>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={state.loading}
                            data-palette-action-btn=""
                            onMouseDown={event => event.preventDefault()}
                            onClick={retrySearch}
                          >
                            <RefreshIcon size={12} aria-hidden />
                            {t("common.actions.retry")}
                          </Button>
                        </div>
                      ) : null}

                      <div
                        ref={listRef}
                        id={listboxId}
                        role="listbox"
                        aria-label={t("common.commandPalette.resultsAriaLabel")}
                        className="dokod-search-list"
                        onPointerLeave={clearHeldSelect}
                      >
                        {tabView.groups.map(group => {
                          const hideHeading =
                            tabView.groups.length === 1 &&
                            (group.id === "recent" ||
                              group.id === "threads" ||
                              group.id === "outputs" ||
                              group.id === "sources" ||
                              group.id === "actions");
                          return (
                            <div
                              key={group.id}
                              role="group"
                              aria-label={group.label}
                              className="dokod-search-group"
                            >
                              {!hideHeading ? (
                                <div className="dokod-search-group__heading">
                                  <span>{group.label}</span>
                                  <span className="dokod-search-group__count">{group.items.length}</span>
                                </div>
                              ) : null}
                              <div className="dokod-search-group__items">
                                {group.items.map(item => {
                                  const selected = activeSelectedKey === item.key;
                                  return (
                                    <div
                                      key={item.key}
                                      id={`${listboxId}-${item.key}`}
                                      role="option"
                                      aria-selected={selected}
                                      data-search-item=""
                                      data-search-key={item.key}
                                      data-selected={selected ? "true" : "false"}
                                      className="dokod-search-item"
                                      onPointerMove={event => {
                                        if (event.pointerType === "touch") return;
                                        const prev = lastPointerPosRef.current;
                                        const next = { x: event.clientX, y: event.clientY };
                                        pointerAim.move(next.x, next.y);
                                        if (!prev) {
                                          lastPointerPosRef.current = next;
                                          return;
                                        }
                                        if (Math.hypot(next.x - prev.x, next.y - prev.y) < 2) {
                                          return;
                                        }
                                        lastPointerPosRef.current = next;
                                        clearHeldSelect();
                                        if (activeSelectedKey === item.key) return;
                                        const preview = showPreview
                                          ? frameRef.current?.querySelector(".dokod-search-preview")
                                          : null;
                                        if (preview && pointerAim.isToward(preview.getBoundingClientRect(), "right")) {
                                          listRef.current?.setAttribute("data-aiming", "");
                                          heldSelectTimerRef.current = setTimeout(
                                            () => selectItem(item, "pointer"),
                                            POINTER_AIM_REST_MS,
                                          );
                                          return;
                                        }
                                        selectItem(item, "pointer");
                                      }}
                                      onMouseDown={event => event.preventDefault()}
                                      onClick={() => {
                                        playUiSound("detent");
                                        activateItem(item);
                                      }}
                                    >
                                      <SearchResultRow
                                        item={item}
                                        mainRouterConversationId={contextState.mainRouterConversationId}
                                        taskEnvironment={
                                          item.kind === "thread"
                                            ? contextState.taskEnvironments.get(item.threadId)
                                            : item.kind === "archived" && item.archived.kind === "task"
                                              ? contextState.taskEnvironments.get(item.archived.threadId)
                                              : undefined
                                        }
                                        terms={filterTerms}
                                        selected={selected}
                                        currentSurface={currentSurface}
                                        showPreview={showPreview}
                                        unarchiving={
                                          item.kind === "archived" &&
                                          unarchivingIds.has(item.archived.threadId)
                                        }
                                        onLocateOutput={handleLocateOutputConversation}
                                        onOpenOutputTask={handleOpenOutputTask}
                                        onUnarchiveTask={handleUnarchiveTask}
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}

                        {showLoadingSpinner && !items.length ? (
                          <Centered>
                            <Spinner size={16} title={t("common.commandPalette.searching")} />
                          </Centered>
                        ) : null}

                        {empty ? (
                          state.activeTab === "sources" && sourcesError ? (
                            <Centered role="alert">
                              <div className="flex flex-col items-center gap-2.5">
                                <span className="text-[var(--state-danger)]">
                                  {t("common.commandPalette.sources.loadError")}
                                </span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={sourcesLoading}
                                  data-palette-action-btn=""
                                  onMouseDown={event => event.preventDefault()}
                                  onClick={retrySources}
                                >
                                  <RefreshIcon size={13} aria-hidden />
                                  {t("common.actions.retry")}
                                </Button>
                              </div>
                            </Centered>
                          ) : state.activeTab === "tasks" && !searching && !state.error && !state.notice ? (
                            <div className="p-3">
                              <Empty variant="boxed" className="dokod-search-empty-box">
                                <EmptyDescription>
                                  {t("common.commandPalette.tasksEmpty")}
                                </EmptyDescription>
                              </Empty>
                            </div>
                          ) : state.activeTab === "outputs" && state.outputsError ? (
                            <Centered role="alert">
                              <div className="flex flex-col items-center gap-2.5">
                                <span className="text-[var(--state-danger)]">
                                  {state.outputsError}
                                </span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={state.outputsLoading}
                                  data-palette-action-btn=""
                                  onMouseDown={event => event.preventDefault()}
                                  onClick={retrySearch}
                                >
                                  <RefreshIcon size={13} aria-hidden />
                                  {t("common.actions.retry")}
                                </Button>
                              </div>
                            </Centered>
                          ) : state.activeTab === "outputs" && !searching ? (
                            <div className="p-3">
                              <Empty variant="boxed" className="dokod-search-empty-box">
                                <EmptyDescription>
                                  {t("common.commandPalette.outputs.empty")}
                                </EmptyDescription>
                              </Empty>
                            </div>
                          ) : state.activeTab === "archived" && state.error ? (
                            <Centered role="alert">
                              <div className="flex flex-col items-center gap-2.5">
                                <span className="text-[var(--state-danger)]">
                                  {state.error}
                                </span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={state.loading}
                                  data-palette-action-btn=""
                                  onMouseDown={event => event.preventDefault()}
                                  onClick={retrySearch}
                                >
                                  <RefreshIcon size={13} aria-hidden />
                                  {t("common.actions.retry")}
                                </Button>
                              </div>
                            </Centered>
                          ) : state.activeTab === "archived" && !searching ? (
                            <div className="p-3">
                              <Empty variant="boxed" className="dokod-search-empty-box">
                                <EmptyDescription>
                                  {t("common.commandPalette.archived.empty")}
                                </EmptyDescription>
                              </Empty>
                            </div>
                          ) : state.activeTab === "sources" && !searching ? (
                            <div className="p-3">
                              <Empty variant="boxed" className="dokod-search-empty-box">
                                <EmptyDescription>
                                  {t("common.commandPalette.sources.empty")}
                                </EmptyDescription>
                              </Empty>
                            </div>
                          ) : (
                            <Centered role={isTasksTab && state.error ? "alert" : "status"}>
                              <div className="flex flex-col items-center gap-2">
                                <span
                                  className={
                                    isTasksTab && state.error
                                      ? "text-[var(--state-danger)]"
                                      : undefined
                                  }
                                >
                                  {isTasksTab && state.error
                                    ? state.error
                                    : (isTasksTab || state.activeTab === "archived") && state.notice
                                      ? state.notice
                                      : t("common.commandPalette.noResults")}
                                </span>
                                {isTasksTab && state.error ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    data-palette-action-btn=""
                                    onMouseDown={event => event.preventDefault()}
                                    onClick={retrySearch}
                                  >
                                    {t("common.actions.retry")}
                                  </Button>
                                ) : null}
                              </div>
                            </Centered>
                          )
                        ) : null}

                        {isTasksTab && items.length > 0 && state.error ? (
                          <div
                            role="alert"
                            className="flex items-center justify-between gap-2 px-3 py-2 type-meta text-[var(--state-danger)]"
                          >
                            <span>{state.error}</span>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              data-palette-action-btn=""
                              onMouseDown={event => event.preventDefault()}
                              onClick={retrySearch}
                            >
                              {t("common.actions.retry")}
                            </Button>
                          </div>
                        ) : null}

                        {(isTasksTab || state.activeTab === "archived") && items.length > 0 && state.notice ? (
                          <p className="m-0 px-3 py-2 type-meta text-[var(--text-secondary)]">
                            {state.notice}
                          </p>
                        ) : null}

                        {(items.length > 0 || activeHasMore || activeLoadingMore || activeLoadMoreError) &&
                        (activeHasMore || activeLoadingMore || activeLoadMoreError) ? (
                          <div
                            ref={loadMoreSentinelRef}
                            data-testid="palette-load-more"
                            className="dokod-search-load-more"
                          >
                            {activeLoadMoreError ? (
                              <div role="alert" className="dokod-search-load-more__error">
                                <span className="truncate">{activeLoadMoreError}</span>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={activeLoadingMore}
                                  data-testid="palette-load-more-retry-btn"
                                  data-palette-action-btn=""
                                  onMouseDown={event => event.preventDefault()}
                                  onClick={retryLoadMore}
                                >
                                  <RefreshIcon size={12} aria-hidden />
                                  {t("common.actions.retry")}
                                </Button>
                              </div>
                            ) : showLoadMoreSpinner ? (
                              <div role="status" className="dokod-search-load-more__status">
                                <Spinner size={12} title={t("common.status.loading")} />
                                <span>{t("common.status.loading")}</span>
                              </div>
                            ) : activeLoadMorePaused || items.length === 0 ? (
                              <div className="dokod-search-load-more__status">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={activeLoadingMore}
                                  data-testid="palette-load-more-btn"
                                  data-palette-action-btn=""
                                  onMouseDown={event => event.preventDefault()}
                                  onClick={retryLoadMore}
                                >
                                  {t("assistant.tasksRail.loadMore")}
                                </Button>
                              </div>
                            ) : (
                              <span className="dokod-search-load-more__sentinel" aria-hidden="true" />
                            )}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {renderPreviewColumn()}
                  </div>

                  <div className="dokod-search-footer">
                    <span>
                      <kbd>↑↓</kbd> {t("common.commandPalette.hintNavigate")}
                    </span>
                    <span>
                      <kbd>↵</kbd> {t("common.commandPalette.hintSelect")}
                    </span>
                    <span className="max-[560px]:hidden">
                      <kbd>Tab</kbd> {t("common.commandPalette.hintSwitchTab")}
                    </span>
                    <span>
                      <kbd>Esc</kbd> {t("common.commandPalette.hintClose")}
                    </span>
                    {shortcutLabel && (
                      <span className="ml-auto max-[560px]:hidden">
                        <kbd>{shortcutLabel}</kbd> {t("common.commandPalette.hintOpen")}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      <div role="status" aria-live="polite" className="sr-only">
        {statusText}
      </div>
    </>,
    portalTarget,
  );
}
