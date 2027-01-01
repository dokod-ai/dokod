import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@dokod/ui-system/components/empty";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { playUiSound } from "@dokod/ui-system/sound";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { LayersLinedIcon, RecentLinedIcon, ViewGridLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { formatLocaleNumber, useDokodI18n } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { RunningBars } from "../../../shared/RunningBars";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { IAgentWorkbench, threadWorkStartMs } from "../../agent/contract";
import { threadLabel, type Thread } from "../../agent/domain/models";
import { agentDisplayName } from "../../agent-management/domain/agentOrder";
import {
  elapsedSecondsSince,
  formatElapsedTimer,
  type IWorkspaceLiveThreads,
  type LiveThreadTileSnapshot,
  type LiveTelemetryEntry,
  type Computer,
  type WorkspaceTab,
} from "../contract";
import { formatPercent, type WorkspaceMetrics } from "../domain/metrics";
import { LiveThreadTopologyModal } from "./LiveThreadTopologyModal";
import { isLocalComputer } from "../../computer-directory/contract";

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export interface WorkspaceLiveWallProps {
  liveThreads: IWorkspaceLiveThreads;
  threads: readonly Thread[];
  allThreads?: readonly Thread[];
  loading: boolean;
  error: string;
  workspaces: readonly Computer[];
  cardMetrics: Readonly<Record<string, DeepReadonly<WorkspaceMetrics> | undefined>>;
  computerNameById?: ReadonlyMap<string, string>;
  displayNameFor(workspace: Computer): string;
  onOpenThread?(threadId: string): void;
  onOpenWorkspace?(workspace: Computer, tab?: WorkspaceTab): void;
}

const EMPTY_HOST_NAMES: ReadonlyMap<string, string> = new Map();

function verbClass(kind: LiveTelemetryEntry["kind"]): string {
  switch (kind) {
    case "edit":
      return "dokod-live-verb dokod-live-verb--edit";
    case "cmd":
      return "dokod-live-verb dokod-live-verb--cmd";
    case "tool":
      return "dokod-live-verb dokod-live-verb--tool";
    default:
      return "dokod-live-verb dokod-live-verb--think";
  }
}

function compactActionText(entry: DeepReadonly<LiveTelemetryEntry>): string {
  const raw = entry.text.trim();
  if (!raw) return raw;
  // Shorten deep relative paths (e.g. "packages/provider/e2b/pause.go" -> "e2b/pause.go")
  if (entry.mono && !raw.includes(" ") && raw.includes("/")) {
    const parts = raw.split("/").filter(Boolean);
    if (parts.length > 2) {
      return parts.slice(-2).join("/");
    }
  }
  return raw;
}

type ObserveTileElement = (threadId: string, node: HTMLElement) => () => void;

function TileShell({
  thread,
  className,
  ariaLabel,
  onObserveElement,
  onInspect,
  children,
}: {
  thread: Thread;
  className: string;
  ariaLabel: string;
  onObserveElement: ObserveTileElement;
  onInspect: (threadId: string) => void;
  children: ReactNode;
}) {
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = cardRef.current;
    if (!node) return;
    return onObserveElement(thread.id, node);
  }, [onObserveElement, thread.id]);

  return (
    <div
      ref={cardRef}
      role="button"
      tabIndex={0}
      className={className}
      aria-label={ariaLabel}
      onClick={() => onInspect(thread.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onInspect(thread.id);
        }
      }}
    >
      {children}
    </div>
  );
}

/** Leaf elapsed-timer component so 1s ticks never re-render the surrounding live wall. */
const LiveElapsedTimer = memo(function LiveElapsedTimer({
  liveThreads,
  workStartMs,
}: {
  liveThreads: IWorkspaceLiveThreads;
  workStartMs: number | undefined;
}) {
  const liveState = useSnapshot(liveThreads.store);
  void liveState.tick;
  return <span>{formatElapsedTimer(elapsedSecondsSince(workStartMs, Date.now()))}</span>;
});

/** Quiet, high-density execution lane inside a Workspace Parallel Rack. */
const ExecutionLane = memo(function ExecutionLane({
  liveThreads,
  thread,
  tile,
  eqIndex,
  onObserveElement,
  onInspect,
  onOpenThread,
}: {
  liveThreads: IWorkspaceLiveThreads;
  thread: Thread;
  tile: DeepReadonly<LiveThreadTileSnapshot> | undefined;
  eqIndex: number;
  onObserveElement: ObserveTileElement;
  onInspect: (threadId: string) => void;
  onOpenThread?: (threadId: string) => void;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const title = threadLabel(thread);
  const agentName = agentDisplayName(thread.agentKey);
  const entries = tile?.entries ?? [];
  const latest = entries.length > 0 ? entries[entries.length - 1] : undefined;
  const isHydrating = tile?.observed && tile.phase === "loading" && !latest;

  return (
    <TileShell
      thread={thread}
      className="dokod-live-lane group"
      ariaLabel={t("workspaces.liveWall.topology.inspectTileAria", { title })}
      onObserveElement={onObserveElement}
      onInspect={onInspect}
    >
      <AgentTileAvatar agentKey={thread.agentKey} label={agentName} size={16} />

      <div className="dokod-live-lane-main">
        <OverflowTooltip label={title}>
          <div className="dokod-live-lane-title">{title}</div>
        </OverflowTooltip>
        <div className="dokod-live-lane-action">
          {isHydrating ? (
            <Skeleton className="h-3 w-3/5" />
          ) : latest ? (
            <>
              <span className={verbClass(latest.kind)}>{latest.badge}</span>
              <span className="dokod-live-lane-text">
                {compactActionText(latest)}
                {latest.additions !== undefined ? (
                  <span className="ml-1 font-semibold tabular-nums text-[var(--status-success-strong)]">
                    +{latest.additions}
                  </span>
                ) : null}
                {latest.deletions !== undefined ? (
                  <span className="ml-0.5 font-semibold tabular-nums text-[var(--status-danger-strong)]">
                    -{latest.deletions}
                  </span>
                ) : null}
              </span>
            </>
          ) : (
            <span className="dokod-live-lane-text">
              {t("workspaces.liveWall.waitingLatestEvents")}
            </span>
          )}
        </div>
      </div>

      <span className="dokod-live-lane-timer">
        <RunningBars
          className="dokod-live-eq dokod-live-eq--compact"
          leadSeconds={(eqIndex % 7) * 0.16}
          aria-hidden="true"
        />
        <LiveElapsedTimer liveThreads={liveThreads} workStartMs={threadWorkStartMs(thread)} />
        <QuickTooltip label={t("workspaces.liveWall.openRunningTaskAria", { title })}>
          <button
            type="button"
            aria-label={t("workspaces.liveWall.openRunningTaskAria", { title })}
            onClick={(event) => {
              event.stopPropagation();
              playUiSound("tick", { event });
              if (onOpenThread) {
                onOpenThread(thread.id);
                return;
              }
              void workbench.openById(thread.id);
            }}
            className="dokod-live-lane-open"
          >
            ↗
          </button>
        </QuickTooltip>
      </span>
    </TileShell>
  );
});

/** Calm ultra-dense matrix cell for scanning 20+ concurrent streams at once. */
const CalmMatrixCell = memo(function CalmMatrixCell({
  liveThreads,
  thread,
  tile,
  workspace,
  workspaceName,
  eqIndex,
  onObserveElement,
  onInspect,
  onOpenThread,
}: {
  liveThreads: IWorkspaceLiveThreads;
  thread: Thread;
  tile: DeepReadonly<LiveThreadTileSnapshot> | undefined;
  workspace: Computer | undefined;
  workspaceName: string;
  eqIndex: number;
  onObserveElement: ObserveTileElement;
  onInspect: (threadId: string) => void;
  onOpenThread?: (threadId: string) => void;
}) {
  const { t } = useDokodI18n();
  const workbench = useService(IAgentWorkbench);
  const title = threadLabel(thread);
  const agentName = agentDisplayName(thread.agentKey);
  const local = workspace ? isLocalComputer(workspace.kind) : false;
  const entries = tile?.entries ?? [];
  const latest = entries.length > 0 ? entries[entries.length - 1] : undefined;
  const isHydrating = tile?.observed && tile.phase === "loading" && !latest;

  return (
    <TileShell
      thread={thread}
      className="dokod-live-cell group"
      ariaLabel={t("workspaces.liveWall.topology.inspectTileAria", { title })}
      onObserveElement={onObserveElement}
      onInspect={onInspect}
    >
      <div className="dokod-live-cell-top">
        <AgentTileAvatar agentKey={thread.agentKey} label={agentName} size={15} />
        <OverflowTooltip label={title}>
          <span className="dokod-live-cell-title">{title}</span>
        </OverflowTooltip>
        <RunningBars
          className="dokod-live-eq dokod-live-eq--compact"
          leadSeconds={(eqIndex % 7) * 0.16}
          aria-hidden="true"
        />
      </div>

      <div className="dokod-live-lane-action">
        {isHydrating ? (
          <Skeleton className="h-3 w-4/5" />
        ) : latest ? (
          <>
            <span className={verbClass(latest.kind)}>{latest.badge}</span>
            <span className="dokod-live-lane-text">
              {compactActionText(latest)}
              {latest.additions !== undefined ? (
                <span className="ml-1 font-semibold text-[var(--status-success-strong)]">
                  +{latest.additions}
                </span>
              ) : null}
              {latest.deletions !== undefined ? (
                <span className="ml-0.5 font-semibold text-[var(--status-danger-strong)]">
                  -{latest.deletions}
                </span>
              ) : null}
            </span>
          </>
        ) : (
          <span className="dokod-live-lane-text">
            {t("workspaces.liveWall.waitingLatestEvents")}
          </span>
        )}
      </div>

      <div className="dokod-live-cell-foot">
        <span className="inline-flex min-w-0 items-center gap-1 truncate">
          {local ? (
            <LocalRuntimeLinedIcon aria-hidden size={10} className="shrink-0 text-[var(--dokod-brand)]" />
          ) : (
            <CloudRuntimeLinedIcon aria-hidden size={10} className="shrink-0" />
          )}
          <span className="truncate">{workspaceName}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
          <LiveElapsedTimer liveThreads={liveThreads} workStartMs={threadWorkStartMs(thread)} />
          <QuickTooltip label={t("workspaces.liveWall.openRunningTaskAria", { title })}>
            <button
              type="button"
              aria-label={t("workspaces.liveWall.openRunningTaskAria", { title })}
              onClick={(event) => {
                event.stopPropagation();
                playUiSound("tick", { event });
                if (onOpenThread) {
                  onOpenThread(thread.id);
                  return;
                }
                void workbench.openById(thread.id);
              }}
              className="dokod-live-lane-open"
            >
              ↗
            </button>
          </QuickTooltip>
        </span>
      </div>
    </TileShell>
  );
});

export function WorkspaceLiveWall({
  liveThreads,
  threads,
  allThreads,
  loading,
  error,
  workspaces,
  cardMetrics,
  computerNameById = EMPTY_HOST_NAMES,
  displayNameFor,
  onOpenThread,
  onOpenWorkspace,
}: WorkspaceLiveWallProps) {
  const { locale, t } = useDokodI18n();
  const liveState = useSnapshot(liveThreads.store);
  const [inspectThreadId, setInspectThreadId] = useState<string | null>(null);
  const [retainedInspectThreadId, setRetainedInspectThreadId] = useState<string | null>(null);
  useEffect(() => {
    if (inspectThreadId) {
      setRetainedInspectThreadId(inspectThreadId);
      return;
    }
    if (retainedInspectThreadId) {
      const timer = window.setTimeout(() => {
        setRetainedInspectThreadId(null);
      }, 300);
      return () => window.clearTimeout(timer);
    }
  }, [inspectThreadId, retainedInspectThreadId]);
  const mountedInspectThreadId = inspectThreadId ?? retainedInspectThreadId;

  // Single shared IntersectionObserver so only viewport-visible tiles retain LiveDemand leases.
  const observerRef = useRef<IntersectionObserver | null>(null);
  const elementThreadIdsRef = useRef(new WeakMap<Element, string>());

  const ensureObserver = useCallback((): IntersectionObserver | null => {
    if (observerRef.current) return observerRef.current;
    if (typeof IntersectionObserver === "undefined") return null;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const threadId = elementThreadIdsRef.current.get(entry.target);
          if (threadId) {
            liveThreads.setTileVisible(threadId, entry.isIntersecting);
          }
        }
      },
      { rootMargin: "120px 0px", threshold: 0.01 },
    );
    observerRef.current = observer;
    return observer;
  }, [liveThreads]);

  useEffect(() => {
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, [liveThreads]);

  const observeTileElement = useCallback<ObserveTileElement>(
    (threadId, node) => {
      const observer = ensureObserver();
      if (!observer) {
        liveThreads.setTileVisible(threadId, true);
        return () => liveThreads.setTileVisible(threadId, false);
      }
      elementThreadIdsRef.current.set(node, threadId);
      observer.observe(node);
      return () => {
        observer.unobserve(node);
        elementThreadIdsRef.current.delete(node);
        liveThreads.setTileVisible(threadId, false);
      };
    },
    [ensureObserver, liveThreads],
  );

  const computerById = useMemo(() => {
    const map = new Map<string, Computer>();
    for (const workspace of workspaces) {
      map.set(workspace.computerId, workspace);
    }
    return map;
  }, [workspaces]);

  const resolveWorkspaceName = useCallback(
    (computerId: string): string => {
      const ws = computerById.get(computerId);
      if (!ws) return t("workspaces.common.defaultName");
      return displayNameFor(ws);
    },
    [displayNameFor, t, computerById],
  );

  const resolveCpuPercent = useCallback(
    (computerId: string): number | null => {
      const metrics = cardMetrics[computerId];
      if (metrics?.available && Number.isFinite(metrics.observation.cpuUsedPct)) {
        return metrics.observation.cpuUsedPct;
      }
      return null;
    },
    [cardMetrics],
  );

  const grouped = useMemo(() => {
    const map = new Map<string, Thread[]>();
    for (const thread of threads) {
      const key = thread.workspaceComputerId || "__unknown__";
      const list = map.get(key);
      if (list) list.push(thread);
      else map.set(key, [thread]);
    }
    return [...map.entries()]
      .map(([computerId, list]) => {
        const workspace = computerById.get(computerId);
        const name = resolveWorkspaceName(computerId);
        const local = workspace ? isLocalComputer(workspace.kind) : false;
        const cpuPercent = resolveCpuPercent(computerId);
        return { computerId, workspace, name, local, cpuPercent, threads: list };
      })
      .sort((a, b) => b.threads.length - a.threads.length);
  }, [threads, computerById, resolveWorkspaceName, resolveCpuPercent]);

  const rackLayouts = useMemo(() => {
    const isWide = grouped.map(
      (group) => group.threads.length >= 6 && grouped.length > 1,
    );
    const isFullRow = isWide.slice();
    if (grouped.length === 1) {
      isFullRow[0] = true;
    } else {
      let col = 0;
      for (let i = 0; i < grouped.length; i += 1) {
        if (isWide[i]) {
          if (col === 1 && i > 0) {
            isFullRow[i - 1] = true;
          }
          col = 0;
        } else {
          col = col === 0 ? 1 : 0;
        }
      }
      if (col === 1 && grouped.length > 0) {
        isFullRow[grouped.length - 1] = true;
      }
    }
    return { isWide, isFullRow };
  }, [grouped]);

  // Track cumulative line output for the quiet telemetry header
  const seenAdditionsRef = useRef<Map<string, number>>(new Map());
  const [accumulatedLines, setAccumulatedLines] = useState(0);

  const baseLinesSum = useMemo(() => {
    let total = 0;
    for (const thread of threads) {
      const entries = liveState.tiles[thread.id]?.entries ?? [];
      for (const entry of entries) {
        if (entry.additions) total += entry.additions;
      }
    }
    return total;
  }, [threads, liveState.tiles]);

  useEffect(() => {
    if (threads.length === 0) {
      seenAdditionsRef.current.clear();
      setAccumulatedLines((current) => (current === 0 ? current : 0));
      return;
    }

    const activeIds = new Set<string>();
    const seen = seenAdditionsRef.current;
    let addedDelta = 0;

    for (const thread of threads) {
      activeIds.add(thread.id);
      const tile = liveState.tiles[thread.id];
      const entries = tile?.entries ?? [];
      for (const entry of entries) {
        if (!entry.additions) continue;
        const key = `${thread.id}:${entry.id}`;
        const prev = seen.get(key) ?? 0;
        if (entry.additions > prev) {
          seen.set(key, entry.additions);
          addedDelta += entry.additions - prev;
        }
      }
    }

    for (const key of seen.keys()) {
      const sep = key.indexOf(":");
      const threadId = sep >= 0 ? key.slice(0, sep) : key;
      if (!activeIds.has(threadId)) {
        seen.delete(key);
      }
    }

    if (addedDelta > 0) {
      setAccumulatedLines((current) => current + addedDelta);
    }
  }, [liveState.tiles, threads]);

  const handleCloseInspect = useCallback(() => setInspectThreadId(null), []);

  const displayLines = Math.max(baseLinesSum, accumulatedLines);
  const activeLayout = liveState.layout === "matrix" ? "matrix" : "grouped";

  return (
    <div className="dokod-live-wall-root flex min-h-full w-full flex-col gap-4">
      {/* Single-Row Calm Mission-Control Telemetry Bar */}
      <div className="dokod-live-telemetry">
        <div className="dokod-live-telemetry-metrics">
          <div className="dokod-live-metric">
            <StatusDot tone="green" pulse />
            <span className="dokod-live-metric-val">
              <RollingNumber value={grouped.length} />
            </span>
            <span className="dokod-live-metric-label">
              {t("workspaces.liveWall.metricWorkspacesLabel")}
            </span>
          </div>

          <div className="dokod-live-metric">
            <span className="dokod-live-metric-val is-brand">
              <RollingNumber value={threads.length} />
            </span>
            <span className="dokod-live-metric-label">
              {t("workspaces.liveWall.metricConcurrentLabel")}
            </span>
          </div>

          {displayLines > 0 ? (
            <div className="dokod-live-metric">
              <span className="dokod-live-metric-val is-success">
                +<RollingNumber value={displayLines} format={(n) => formatLocaleNumber(n, undefined, locale)} />
              </span>
              <span className="dokod-live-metric-label">
                {t("workspaces.liveWall.metricLinesLabel")}
              </span>
            </div>
          ) : null}
        </div>

        <div className="dokod-live-telemetry-right">
          <SegmentBar<"grouped" | "matrix">
            ariaLabel={t("workspaces.liveWall.layoutAria")}
            size="compact"
            width="auto"
            value={activeLayout}
            segments={[
              {
                value: "grouped",
                icon: <LayersLinedIcon aria-hidden size={13} />,
                label: t("workspaces.liveWall.layoutGrouped"),
              },
              {
                value: "matrix",
                icon: <ViewGridLinedIcon aria-hidden size={13} />,
                label: t("workspaces.liveWall.layoutMatrix"),
              },
            ]}
            onValueChange={(next) => liveThreads.setLayout(next)}
          />
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--transparency-block)] px-4 py-2.5 type-small"
        >
          <span className="text-[var(--state-danger)]">{error}</span>
          <Button variant="ghost" size="sm" onClick={() => liveThreads.retry()}>
            {t("workspaces.liveWall.retry")}
          </Button>
        </div>
      ) : null}

      {loading && threads.length === 0 ? (
        <div
          className="dokod-live-racks-shell"
          role="status"
          aria-busy="true"
          aria-label={t("workspaces.liveWall.loadingAria")}
        >
          <div className="dokod-live-racks">
            {[0, 1, 2, 3].map((index) => (
              <div
                key={index}
                className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--background-fronted)] p-4"
                aria-hidden="true"
              >
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-10 w-full rounded-[var(--radius-control)]" />
                <Skeleton className="h-10 w-full rounded-[var(--radius-control)]" />
              </div>
            ))}
          </div>
        </div>
      ) : threads.length === 0 ? (
        <Empty variant="boxed" className="dokod-page-empty">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <RecentLinedIcon aria-hidden size={20} />
            </EmptyMedia>
            <EmptyTitle>{t("workspaces.liveWall.emptyTitle")}</EmptyTitle>
            <EmptyDescription>
              {t("workspaces.liveWall.emptyDescription")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : activeLayout === "grouped" ? (
        /* Recommended Showcase View: Parallel Workspace Racks */
        <div className="dokod-live-racks-shell">
          <div className="dokod-live-racks">
            {grouped.map((group, groupIndex) => {
              const wide = rackLayouts.isWide[groupIndex] ?? false;
              const fullRow = rackLayouts.isFullRow[groupIndex] ?? false;
              const rackClassName = [
                "dokod-live-rack",
                wide ? "is-wide" : "",
                fullRow ? "is-full-row" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <section
                  key={group.computerId}
                  className={rackClassName}
                  aria-label={group.name}
                >
                  <div className="dokod-live-rack-head">
                    <div className="dokod-live-rack-title-group">
                      {group.local ? (
                        <LocalRuntimeLinedIcon
                          aria-hidden
                          size={13}
                          className="shrink-0 text-[var(--dokod-brand)]"
                        />
                      ) : (
                        <CloudRuntimeLinedIcon
                          aria-hidden
                          size={13}
                          className="shrink-0 text-[var(--text-tertiary)]"
                        />
                      )}
                      <span className="dokod-live-rack-name">{group.name}</span>
                      <span className={`dokod-live-rack-kind${group.local ? " is-local" : ""}`}>
                        {group.local
                          ? t("workspaces.liveWall.rackLocalBadge")
                          : t("workspaces.liveWall.rackCloudBadge")}
                      </span>
                    </div>

                    <div className="dokod-live-rack-meta">
                      {group.cpuPercent !== null ? (
                        <span className="dokod-live-rack-cpu">
                          CPU <RollingText text={formatPercent(group.cpuPercent)} />
                        </span>
                      ) : null}
                      {/* With one computer this would only repeat the total above. */}
                      {grouped.length > 1 ? (
                        <span className="dokod-live-rack-count">
                          <RollingText
                            text={t("workspaces.liveWall.rackConcurrentCount", {
                              count: group.threads.length,
                            })}
                          />
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="dokod-live-rack-list">
                    {group.threads.map((thread, index) => (
                      <ExecutionLane
                        key={thread.id}
                        liveThreads={liveThreads}
                        thread={thread}
                        tile={liveState.tiles[thread.id]}
                        eqIndex={index}
                        onObserveElement={observeTileElement}
                        onInspect={setInspectThreadId}
                        onOpenThread={onOpenThread}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      ) : (
        /* Secondary Showcase View: Calm Ultra-Dense Matrix */
        <div className="dokod-live-matrix">
          {threads.map((thread, index) => (
            <CalmMatrixCell
              key={thread.id}
              liveThreads={liveThreads}
              thread={thread}
              tile={liveState.tiles[thread.id]}
              workspace={computerById.get(thread.workspaceComputerId)}
              workspaceName={resolveWorkspaceName(thread.workspaceComputerId)}
              eqIndex={index}
              onObserveElement={observeTileElement}
              onInspect={setInspectThreadId}
              onOpenThread={onOpenThread}
            />
          ))}
        </div>
      )}

      {mountedInspectThreadId ? (
        <LiveThreadTopologyModal
          threadId={inspectThreadId}
          onClose={handleCloseInspect}
          workingThreads={threads}
          allThreads={allThreads ?? threads}
          computerById={computerById}
          resolveWorkspaceName={resolveWorkspaceName}
          cardMetrics={cardMetrics}
          tiles={liveState.tiles}
          computerNameById={computerNameById}
          liveThreads={liveThreads}
          onOpenThread={onOpenThread}
          onOpenWorkspace={onOpenWorkspace}
        />
      ) : null}
    </div>
  );
}
