import { useService } from "@dokod/infra/di";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  OpenLinkLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { AssistantMonochromeIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { distinctModelLabels } from "../../../shared/chat/compactModelLabel";
import { ModelLabel } from "../../../shared/chat/ModelLabel";
import { IAgentWorkbench } from "../../agent/contract";
import type { Thread } from "../../agent/domain/models";
import { IHandoffsApi } from "../../handoffs/contract";
import type { AgentHandoff } from "../../handoffs/contract";
import {
  elapsedSecondsSince,
  formatElapsedTimer,
  type IWorkspaceLiveThreads,
  type LiveThreadTileSnapshot,
  type Computer,
  type WorkspaceTab,
} from "../contract";
import {
  buildLiveThreadTopology,
  computeTopologySpotlight,
  resolveTopologyEdgeVisualState,
  type TopologyEdge,
  type TopologyNode,
  type TopologyRouterNode,
  type TopologyTaskNode,
  type TopologyWorkspaceNode,
} from "../domain/liveTopology";
import { formatPercent, type WorkspaceMetrics } from "../domain/metrics";

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export interface LiveThreadTopologyModalProps {
  threadId: string | null;
  onClose(): void;
  workingThreads: readonly Thread[];
  allThreads: readonly Thread[];
  computerById: ReadonlyMap<string, Computer>;
  resolveWorkspaceName(computerId: string): string;
  cardMetrics: Readonly<Record<string, DeepReadonly<WorkspaceMetrics> | undefined>>;
  tiles: Readonly<Record<string, DeepReadonly<LiveThreadTileSnapshot> | undefined>>;
  computerNameById: ReadonlyMap<string, string>;
  liveThreads: IWorkspaceLiveThreads;
  onOpenThread?(threadId: string): void;
  onOpenWorkspace?(workspace: Computer, tab?: WorkspaceTab): void;
}

interface EdgePathGeometry {
  readonly id: string;
  readonly kind: TopologyEdge["kind"];
  readonly d: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}


function nodeDisplayName(node: TopologyNode): string {
  switch (node.kind) {
    case "router":
      return node.name;
    case "task":
      return node.title;
    case "workspace":
      return node.name;
  }
}

/** Leaf 1Hz timer so ticking elapsed seconds never rebuild the topology graph or node list. */
const TopologyTaskElapsed = memo(function TopologyTaskElapsed({
  liveThreads,
  open,
  workStartMs,
  elapsedSeconds,
}: {
  liveThreads: IWorkspaceLiveThreads;
  open: boolean;
  workStartMs: number | null;
  elapsedSeconds: number | null;
}) {
  const liveState = useSnapshot(liveThreads.store);
  void liveState.tick;
  const live = open && workStartMs !== null;
  return <span>{formatElapsedTimer(live ? elapsedSecondsSince(workStartMs, Date.now()) : elapsedSeconds)}</span>;
});

export function LiveThreadTopologyModal({
  threadId,
  onClose,
  workingThreads,
  allThreads,
  computerById,
  resolveWorkspaceName,
  cardMetrics,
  tiles,
  computerNameById,
  liveThreads,
  onOpenThread,
  onOpenWorkspace,
}: LiveThreadTopologyModalProps) {
  const handoffsApi = useService(IHandoffsApi);
  const workbench = useService(IAgentWorkbench);
  const { t } = useDokodI18n();
  const navigate = useNavigate();
  const open = Boolean(threadId);
  const [retainedThreadId, setRetainedThreadId] = useState<string | null>(threadId);
  useEffect(() => {
    if (threadId) {
      setRetainedThreadId(threadId);
      return;
    }
    if (retainedThreadId) {
      const timer = window.setTimeout(() => {
        setRetainedThreadId(null);
      }, 300);
      return () => window.clearTimeout(timer);
    }
  }, [retainedThreadId, threadId]);
  const activeThreadId = threadId ?? retainedThreadId;

  // Passive DB-only handoff lookup for real threads (never wakes any sandbox)
  const [loadedHandoffs, setLoadedHandoffs] = useState<readonly AgentHandoff[]>([]);

  useEffect(() => {
    if (!threadId) {
      if (!retainedThreadId) {
        setLoadedHandoffs([]);
      }
      return;
    }

    const controller = new AbortController();
    let active = true;

    const target =
      workingThreads.find((s) => s.id === threadId) ??
      allThreads.find((s) => s.id === threadId);

    void (async () => {
      try {
        // The wall draws the Tasks it already knows, so only their handoffs are read.
        const taskThreadIds = [...new Set([...workingThreads, ...allThreads]
          .filter((s) => s.origin !== "router")
          .map((s) => s.id))].slice(0, 100);
        if (target?.origin === "router") {
          const { handoffs } = await handoffsApi.listSnapshot(threadId, { taskThreadIds }, controller.signal);
          if (active) setLoadedHandoffs(handoffs);
          return;
        }
        const single = await handoffsApi.get(threadId, controller.signal);
        if (!active) return;
        if (single?.routerConversationId) {
          const list = await handoffsApi
            .listSnapshot(
              single.routerConversationId,
              { runIds: single.sourceRunId ? [single.sourceRunId] : [], taskThreadIds },
              controller.signal,
            )
            .then((read) => read.handoffs, () => [single]);
          if (active) {
            const hasSelf = list.some((h) => h.handoffId === single.handoffId);
            setLoadedHandoffs(hasSelf ? list : [single, ...list]);
          }
        } else if (single) {
          setLoadedHandoffs([single]);
        } else {
          setLoadedHandoffs([]);
        }
      } catch {
        // Keep passive in-memory topology without disrupting the modal.
        if (active) setLoadedHandoffs([]);
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [retainedThreadId, threadId]);

  const graph = useMemo(() => {
    if (!activeThreadId) return null;
    return buildLiveThreadTopology({
      threadId: activeThreadId,
      workingThreads,
      allThreads,
      computerById,
      resolveWorkspaceName,
      cardMetrics,
      tiles,
      computerNameById,
      handoffs: loadedHandoffs,
      nowWallMs: Date.now(),
      t,
    });
  }, [
    activeThreadId,
    workingThreads,
    allThreads,
    computerById,
    resolveWorkspaceName,
    cardMetrics,
    tiles,
    computerNameById,
    loadedHandoffs,
    t,
  ]);

  const [selectedNodeId, setSelectedNodeId] = useState<string>("");
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  // Reset focus and hover whenever the opened thread changes
  useEffect(() => {
    setHoveredNodeId(null);
    if (!threadId) return;
    if (graph) {
      setSelectedNodeId(graph.initialSelectedNodeId);
    } else {
      setSelectedNodeId("");
    }
  }, [threadId]);

  const allNodes = useMemo<readonly TopologyNode[]>(() => {
    if (!graph) return [];
    return [...graph.routers, ...graph.tasks, ...graph.workspaces];
  }, [graph]);

  const modelLabels = useMemo(
    () => distinctModelLabels(allNodes.flatMap(node => node.kind === "workspace" ? [] : [node.model])),
    [allNodes],
  );

  const effectiveSelectedId = useMemo(() => {
    if (!graph) return "";
    if (selectedNodeId && allNodes.some((n) => n.id === selectedNodeId)) {
      return selectedNodeId;
    }
    return graph.initialSelectedNodeId;
  }, [graph, selectedNodeId, allNodes]);

  const selectedNode = useMemo(
    () => allNodes.find((n) => n.id === effectiveSelectedId) ?? null,
    [allNodes, effectiveSelectedId],
  );

  const spotlight = useMemo(
    () =>
      graph
        ? computeTopologySpotlight(graph, effectiveSelectedId)
        : null,
    [graph, effectiveSelectedId],
  );

  const hoverSpotlight = useMemo(
    () =>
      graph && hoveredNodeId && allNodes.some((n) => n.id === hoveredNodeId)
        ? computeTopologySpotlight(graph, hoveredNodeId)
        : null,
    [graph, hoveredNodeId, allNodes],
  );

  const edgeById = useMemo(() => {
    const map = new Map<string, TopologyEdge>();
    if (!graph) return map;
    for (const edge of graph.edges) {
      map.set(edge.id, edge);
    }
    return map;
  }, [graph]);

  // Dynamic SVG Bezier curve calculation
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [edgePaths, setEdgePaths] = useState<readonly EdgePathGeometry[]>([]);

  const registerNodeRef = useCallback(
    (id: string) => (el: HTMLButtonElement | null) => {
      if (el) nodeRefs.current.set(id, el);
      else nodeRefs.current.delete(id);
    },
    [],
  );

  const graphRef = useRef(graph);
  graphRef.current = graph;

  const measureEdges = useCallback(() => {
    const canvas = canvasRef.current;
    const currentGraph = graphRef.current;
    if (!canvas || !currentGraph) {
      setEdgePaths([]);
      return;
    }
    const width = canvas.offsetWidth;
    const height = canvas.offsetHeight;
    if (width <= 0 || height <= 0) return;
    setCanvasSize((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );

    // Stacked narrow viewport: omit horizontal cross-column wires
    if (width < 600) {
      setEdgePaths([]);
      return;
    }

    const canvasRect = canvas.getBoundingClientRect();
    const scaleX = canvasRect.width > 0 ? canvasRect.width / width : 1;
    const scaleY = canvasRect.height > 0 ? canvasRect.height / height : 1;

    const paths: EdgePathGeometry[] = [];
    for (const edge of currentGraph.edges) {
      const fromEl = nodeRefs.current.get(edge.from);
      const toEl = nodeRefs.current.get(edge.to);
      if (!fromEl || !toEl) continue;

      const fromRect = fromEl.getBoundingClientRect();
      const toRect = toEl.getBoundingClientRect();

      const x1 = (fromRect.right - canvasRect.left) / scaleX;
      const y1 = (fromRect.top + fromRect.height / 2 - canvasRect.top) / scaleY;
      const x2 = (toRect.left - canvasRect.left) / scaleX;
      const y2 = (toRect.top + toRect.height / 2 - canvasRect.top) / scaleY;

      const dx = Math.max(24, Math.abs(x2 - x1) * 0.48);
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      paths.push({ id: edge.id, kind: edge.kind, d, x1, y1, x2, y2 });
    }
    setEdgePaths(paths);
  }, []);

  // Stable structural key so ticking timers don't thrash DOM measurement
  const structureKey = useMemo(() => {
    if (!graph) return "";
    return [
      graph.routers.map((r) => r.id).join(","),
      graph.tasks.map((w) => w.id).join(","),
      graph.workspaces.map((ws) => ws.id).join(","),
      graph.edges.map((e) => e.id).join(","),
    ].join("|");
  }, [graph]);

  useLayoutEffect(() => {
    if (!open || !structureKey) return;
    measureEdges();
    const raf = window.requestAnimationFrame(() => measureEdges());
    const settleTimer = window.setTimeout(() => measureEdges(), 180);

    const canvas = canvasRef.current;
    let observer: ResizeObserver | null = null;
    if (canvas && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => measureEdges());
      observer.observe(canvas);
    }

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
      observer?.disconnect();
    };
  }, [open, structureKey, measureEdges]);

  const focusedTask = useMemo(
    () => graph?.tasks.find((w) => w.isCurrent) ?? graph?.tasks[0] ?? null,
    [graph],
  );

  // Action handlers
  const handleOpenTaskThread = (task: TopologyTaskNode) => {
    onClose();
    if (onOpenThread) {
      onOpenThread(task.threadId);
      return;
    }
    void workbench.openById(task.threadId);
  };

  const handleOpenRouterThread = (router: TopologyRouterNode) => {
    onClose();
    if (router.threadId) {
      if (onOpenThread) {
        onOpenThread(router.threadId);
        return;
      }
      void workbench.openById(router.threadId);
    } else {
      void navigate("/");
    }
  };

  const handleOpenWorkspaceTarget = (
    workspaceNode: TopologyWorkspaceNode | undefined,
    tab?: WorkspaceTab,
  ) => {
    if (!workspaceNode?.workspace || !onOpenWorkspace) return;
    onClose();
    onOpenWorkspace(workspaceNode.workspace, tab);
  };

  const sortedEdgePaths = useMemo(() => {
    const priority = (edgeId: string): number => {
      if (hoverSpotlight?.activeEdgeIds.has(edgeId)) return 3;
      if (spotlight?.activeEdgeIds.has(edgeId)) return 2;
      if (edgeById.get(edgeId)?.isRunning) return 1;
      return 0;
    };
    return [...edgePaths].sort((a, b) => priority(a.id) - priority(b.id));
  }, [edgeById, edgePaths, hoverSpotlight, spotlight]);

  // Count how many tasks each router dispatches in the visible graph
  const routerTaskCount = useMemo(() => {
    const map = new Map<string, number>();
    if (!graph) return map;
    for (const edge of graph.edges) {
      if (edge.kind === "router-task") {
        map.set(edge.from, (map.get(edge.from) ?? 0) + 1);
      }
    }
    return map;
  }, [graph]);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        closeLabel={t("common.actions.close")}
        className="dokod-dialog dokod-topo-dialog flex max-h-[90dvh] flex-col gap-4 overflow-y-auto p-6 sm:max-w-[920px]"
      >
        {graph ? (
          <>
            {/* Modal Header */}
            <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-[var(--border-1)] pb-4 pr-10 text-left">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {focusedTask ? (
                  <AgentTileAvatar
                    agentKey={focusedTask.agentKey}
                    label={focusedTask.agentName}
                    size={28}
                  />
                ) : (
                  <span className="dokod-topo-avatar dokod-topo-avatar--router" aria-hidden="true">
                    <AssistantMonochromeIcon size={15} />
                  </span>
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <DialogTitle className="truncate">
                    {focusedTask ? focusedTask.title : graph.routers[0]?.name}
                  </DialogTitle>
                  <DialogDescription className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-[var(--text-tertiary)]">
                    <span>
                      <RollingText
                        text={t("workspaces.liveWall.topology.summaryLine", {
                          routers: graph.routers.length,
                          tasks: graph.tasks.length,
                          workspaces: graph.workspaces.length,
                        })}
                      />
                    </span>
                    <span>{t("workspaces.liveWall.topology.hintClickNode")}</span>
                  </DialogDescription>
                </div>
              </div>

              {focusedTask ? (
                <div className="flex shrink-0 items-center gap-2">
                  <span className="dokod-topo-live-pill">
                    <StatusDot tone="green" pulse />
                    <span>{focusedTask.statusLabel}</span>
                    <span className="font-mono tabular-nums">
                      <TopologyTaskElapsed
                        liveThreads={liveThreads}
                        open={open}
                        workStartMs={focusedTask.workStartMs}
                        elapsedSeconds={focusedTask.elapsedSeconds}
                      />
                    </span>
                  </span>
                </div>
              ) : null}
            </DialogHeader>

            {/* 3-Column M:N Topology Stage */}
            <div className="dokod-topo-stage">
              <div
                ref={canvasRef}
                className="dokod-topo-canvas"
                onMouseLeave={() => setHoveredNodeId(null)}
              >
                {canvasSize.width >= 600 && sortedEdgePaths.length > 0 ? (
                  <svg
                    className="dokod-topo-svg"
                    viewBox={`0 0 ${canvasSize.width} ${canvasSize.height}`}
                    aria-hidden="true"
                  >
                    {sortedEdgePaths.map((edge) => {
                      const edgeModel = edgeById.get(edge.id);
                      const visual = resolveTopologyEdgeVisualState(
                        { id: edge.id, isRunning: edgeModel?.isRunning ?? false },
                        {
                          selectedEdgeIds: spotlight?.activeEdgeIds,
                          hoveredEdgeIds: hoverSpotlight?.activeEdgeIds,
                        },
                      );
                      const active = visual.isSelected;
                      const hovered = !active && visual.isHovered;
                      const emphasized = active || hovered;
                      const animateFlow = open && visual.isAnimated;
                      const kindClass =
                        edge.kind === "router-task"
                          ? "dokod-topo-edge--rw"
                          : "dokod-topo-edge--ww";
                      const edgeStateClass = active
                        ? "dokod-topo-edge--active"
                        : hovered
                          ? "dokod-topo-edge--hovered"
                          : visual.isRunning
                            ? "dokod-topo-edge--lit"
                            : "dokod-topo-edge--static";
                      const flowKindClass =
                        edge.kind === "router-task"
                          ? "dokod-topo-flow--rw"
                          : "dokod-topo-flow--ww";
                      const anchorKindClass =
                        edge.kind === "router-task"
                          ? "dokod-topo-anchor--rw"
                          : "dokod-topo-anchor--ww";
                      const anchorStateClass = emphasized
                        ? "dokod-topo-anchor--active"
                        : visual.isRunning
                          ? "dokod-topo-anchor--lit"
                          : "dokod-topo-anchor--static";
                      const anchorRadius = active
                        ? 3
                        : hovered
                          ? 2.7
                          : visual.isRunning
                            ? 2.3
                            : 2.1;
                      return (
                        <g
                          key={edge.id}
                          data-edge-id={edge.id}
                          data-edge-running={visual.isRunning ? "true" : "false"}
                          data-edge-selected={active ? "true" : "false"}
                          data-edge-hovered={visual.isHovered ? "true" : "false"}
                          data-edge-animated={animateFlow ? "true" : "false"}
                        >
                          <path
                            d={edge.d}
                            className={`dokod-topo-edge ${kindClass} ${edgeStateClass}`}
                          />
                          {animateFlow ? (
                            <path
                              d={edge.d}
                              className={`dokod-topo-flow dokod-topo-flow--animated ${flowKindClass} ${
                                emphasized ? "dokod-topo-flow--active" : "dokod-topo-flow--lit"
                              }`}
                            />
                          ) : null}
                          <circle
                            cx={edge.x1}
                            cy={edge.y1}
                            r={anchorRadius}
                            className={`dokod-topo-anchor ${anchorKindClass} ${anchorStateClass}`}
                          />
                          <circle
                            cx={edge.x2}
                            cy={edge.y2}
                            r={anchorRadius}
                            className={`dokod-topo-anchor ${anchorKindClass} ${anchorStateClass}`}
                          />
                        </g>
                      );
                    })}
                  </svg>
                ) : null}

                <div className="dokod-topo-grid">
                  {/* Column 1: Routers */}
                  <div className="dokod-topo-col" role="group" aria-label={t("workspaces.liveWall.topology.colRouter")}>
                    <div className="dokod-topo-col-head">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="dokod-topo-col-dot dokod-topo-col-dot--router" aria-hidden="true" />
                        <span>{t("workspaces.liveWall.topology.colRouter")}</span>
                      </span>
                      <span className="dokod-topo-col-count">
                        <RollingNumber value={graph.routers.length} />
                      </span>
                    </div>
                    {graph.routers.map((router) => {
                      const isSelected = effectiveSelectedId === router.id;
                      const isRelated = !isSelected && (spotlight?.activeNodeIds.has(router.id) ?? false);
                      const isDim = !isSelected && !isRelated;
                      const dispatchedCount = routerTaskCount.get(router.id) ?? 0;
                      return (
                        <button
                          key={router.id}
                          ref={registerNodeRef(router.id)}
                          type="button"
                          onClick={() => setSelectedNodeId(router.id)}
                          onDoubleClick={() => handleOpenRouterThread(router)}
                          onMouseEnter={() => setHoveredNodeId(router.id)}
                          onMouseLeave={() =>
                            setHoveredNodeId((current) => (current === router.id ? null : current))
                          }
                          className="dokod-topo-node"
                          data-node-id={router.id}
                          data-kind="router"
                          data-selected={isSelected ? "true" : undefined}
                          data-related={isRelated ? "true" : undefined}
                          data-dim={isDim ? "true" : undefined}
                          aria-pressed={isSelected}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="dokod-topo-avatar dokod-topo-avatar--router" aria-hidden="true">
                              <AssistantMonochromeIcon size={13} />
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--text-primary)]">
                              {router.name}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-[var(--text-tertiary)]">
                            <span className="truncate">{router.channelLabel}</span>
                            <span className="shrink-0 tabular-nums">
                              <RollingText
                                text={t("workspaces.liveWall.topology.routerTaskCountShort", {
                                  count: dispatchedCount,
                                })}
                              />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Column 2: Tasks */}
                  <div className="dokod-topo-col" role="group" aria-label={t("workspaces.liveWall.topology.colTask")}>
                    <div className="dokod-topo-col-head">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="dokod-topo-col-dot dokod-topo-col-dot--task" aria-hidden="true" />
                        <span>{t("workspaces.liveWall.topology.colTask")}</span>
                      </span>
                      <span className="dokod-topo-col-count">
                        <RollingNumber value={graph.tasks.length} />
                      </span>
                    </div>
                    {graph.tasks.map((task) => {
                      const isSelected = effectiveSelectedId === task.id;
                      const isRelated = !isSelected && (spotlight?.activeNodeIds.has(task.id) ?? false);
                      const isDim = !isSelected && !isRelated;
                      return (
                        <button
                          key={task.id}
                          ref={registerNodeRef(task.id)}
                          type="button"
                          onClick={() => setSelectedNodeId(task.id)}
                          onDoubleClick={() => handleOpenTaskThread(task)}
                          onMouseEnter={() => setHoveredNodeId(task.id)}
                          onMouseLeave={() =>
                            setHoveredNodeId((current) => (current === task.id ? null : current))
                          }
                          className="dokod-topo-node"
                          data-node-id={task.id}
                          data-kind="task"
                          data-selected={isSelected ? "true" : undefined}
                          data-related={isRelated ? "true" : undefined}
                          data-dim={isDim ? "true" : undefined}
                          aria-pressed={isSelected}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <AgentTileAvatar
                              agentKey={task.agentKey}
                              label={task.agentName}
                              size={19}
                            />
                            <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--text-primary)]">
                              {task.title}
                            </span>
                            {task.isCurrent ? (
                              <span className="dokod-topo-current-tag">
                                {t("workspaces.liveWall.topology.currentTag")}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-[var(--text-tertiary)]">
                            <ModelLabel className="truncate" label={task.model} display={modelLabels.get(task.model)} />
                            <span className="inline-flex shrink-0 items-center gap-2 tabular-nums">
                              {task.contextPercent !== null ? (
                                <QuickTooltip
                                  label={t("agent.composer.contextUsage.triggerAria", {
                                    percentage: task.contextPercent,
                                  })}
                                >
                                  <span className="inline-flex items-center gap-1">
                                    <ContextUsageRing percentage={task.contextPercent} size={11} />
                                    <span><RollingNumber value={task.contextPercent} />%</span>
                                  </span>
                                </QuickTooltip>
                              ) : null}
                              <TopologyTaskElapsed
                                liveThreads={liveThreads}
                                open={open}
                                workStartMs={task.workStartMs}
                                elapsedSeconds={task.elapsedSeconds}
                              />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Column 3: Workspaces */}
                  <div className="dokod-topo-col" role="group" aria-label={t("workspaces.liveWall.topology.colWorkspace")}>
                    <div className="dokod-topo-col-head">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="dokod-topo-col-dot dokod-topo-col-dot--workspace" aria-hidden="true" />
                        <span>{t("workspaces.liveWall.topology.colWorkspace")}</span>
                      </span>
                      <span className="dokod-topo-col-count">
                        <RollingNumber value={graph.workspaces.length} />
                      </span>
                    </div>
                    {graph.workspaces.map((ws) => {
                      const isSelected = effectiveSelectedId === ws.id;
                      const isRelated = !isSelected && (spotlight?.activeNodeIds.has(ws.id) ?? false);
                      const isDim = !isSelected && !isRelated;
                      return (
                        <button
                          key={ws.id}
                          ref={registerNodeRef(ws.id)}
                          type="button"
                          onClick={() => setSelectedNodeId(ws.id)}
                          onDoubleClick={() => handleOpenWorkspaceTarget(ws, "tasks")}
                          onMouseEnter={() => setHoveredNodeId(ws.id)}
                          onMouseLeave={() =>
                            setHoveredNodeId((current) => (current === ws.id ? null : current))
                          }
                          className="dokod-topo-node"
                          data-node-id={ws.id}
                          data-kind="workspace"
                          data-selected={isSelected ? "true" : undefined}
                          data-related={isRelated ? "true" : undefined}
                          data-dim={isDim ? "true" : undefined}
                          aria-pressed={isSelected}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="dokod-topo-avatar dokod-topo-avatar--workspace" aria-hidden="true">
                              {ws.local ? (
                                <LocalRuntimeLinedIcon size={13} />
                              ) : (
                                <CloudRuntimeLinedIcon size={13} />
                              )}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--text-primary)]">
                              {ws.name}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-[var(--text-tertiary)]">
                            <span className="truncate">
                              {ws.cpuPercent !== null ? (
                                <>
                                  CPU <RollingText text={formatPercent(ws.cpuPercent)} />
                                </>
                              ) : (
                                ws.platformLabel
                              )}
                            </span>
                            <span className="shrink-0 tabular-nums">
                              <RollingText
                                text={t("workspaces.liveWall.topology.wsTaskCountShort", {
                                  count: ws.activeTaskCount,
                                })}
                              />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom 4-Card Detail Inspector */}
            {selectedNode && spotlight ? (
              <div className="dokod-topo-inspector" aria-live="polite">
                {/* Inspector Header + Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 sm:flex-nowrap">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      className="dokod-topo-kind-pill"
                      data-kind={selectedNode.kind}
                    >
                      {selectedNode.kind === "router"
                        ? t("workspaces.liveWall.topology.colRouter")
                        : selectedNode.kind === "task"
                          ? t("workspaces.liveWall.topology.colTask")
                          : t("workspaces.liveWall.topology.colWorkspace")}
                    </span>
                    <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                      {nodeDisplayName(selectedNode)}
                    </span>
                    {selectedNode.kind === "task" && selectedNode.subagents.length > 0 ? (
                      <span className="hidden rounded-full bg-[color-mix(in_srgb,var(--status-info-strong)_14%,transparent)] px-2 py-0.5 font-mono text-[10px] text-[var(--status-info-strong)] sm:inline-flex">
                        {selectedNode.subagents[0]}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {selectedNode.kind === "task" ? (
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => handleOpenTaskThread(selectedNode)}
                      >
                        <span>{t("workspaces.liveWall.topology.actionOpenThread")}</span>
                        <OpenLinkLinedIcon aria-hidden size={12} />
                      </Button>
                    ) : selectedNode.kind === "router" ? (
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => handleOpenRouterThread(selectedNode)}
                      >
                        <span>{t("workspaces.liveWall.topology.actionOpenRouter")}</span>
                        <OpenLinkLinedIcon aria-hidden size={12} />
                      </Button>
                    ) : (
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => handleOpenWorkspaceTarget(selectedNode, "tasks")}
                      >
                        <span>{t("workspaces.liveWall.topology.actionOpenWorkspace")}</span>
                        <OpenLinkLinedIcon aria-hidden size={12} />
                      </Button>
                    )}
                  </div>
                </div>

                {/* 4-Card Key-Value Specs */}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {selectedNode.kind === "task" ? (
                    <>
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvAgentModel")}
                        value={`${selectedNode.agentName} / ${selectedNode.model}`}
                        icon={
                          <AgentTileAvatar
                            agentKey={selectedNode.agentKey}
                            label={selectedNode.agentName}
                            size={15}
                          />
                        }
                      >
                        {selectedNode.agentName} / <ModelLabel label={selectedNode.model} display={modelLabels.get(selectedNode.model)} />
                      </InspectorMetricCard>
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvComputer")}
                        value={selectedNode.computerName}
                        icon={
                          graph.workspaces.find(
                            (w) => w.computerId === selectedNode.primaryComputerId,
                          )?.local ? (
                            <LocalRuntimeLinedIcon
                              aria-hidden
                              size={13}
                              className="shrink-0 text-[var(--text-secondary)]"
                            />
                          ) : (
                            <CloudRuntimeLinedIcon
                              aria-hidden
                              size={13}
                              className="shrink-0 text-[var(--text-secondary)]"
                            />
                          )
                        }
                      />
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvWorkDir")}
                        value={selectedNode.cwd}
                        mono
                      />
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvContextElapsed")}
                        value={`${selectedNode.contextLabel} — ${formatElapsedTimer(selectedNode.elapsedSeconds)}`}
                        mono
                        icon={
                          selectedNode.contextPercent !== null ? (
                            <ContextUsageRing percentage={selectedNode.contextPercent} size={13} />
                          ) : undefined
                        }
                      >
                        <span>
                          <RollingText text={selectedNode.contextLabel} identityKey={selectedNode.id} />
                        </span>
                        <span aria-hidden="true" className="mx-1 text-[var(--text-tertiary)]">
                          —
                        </span>
                        <TopologyTaskElapsed
                          liveThreads={liveThreads}
                          open={open}
                          workStartMs={selectedNode.workStartMs}
                          elapsedSeconds={selectedNode.elapsedSeconds}
                        />
                      </InspectorMetricCard>
                    </>
                  ) : selectedNode.kind === "router" ? (
                    <>
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvRouterModel")}
                        value={selectedNode.model}
                        mono
                        icon={
                          <AssistantMonochromeIcon
                            aria-hidden
                            size={13}
                            className="shrink-0 text-[var(--topo-router)]"
                          />
                        }
                      >
                        <ModelLabel label={selectedNode.model} display={modelLabels.get(selectedNode.model)} />
                      </InspectorMetricCard>
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvRouterChannel")}
                        value={selectedNode.channelLabel}
                      />
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvRouterTrigger")}
                        value={selectedNode.triggerLabel}
                      />
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvDispatchedTasks")}
                        value={t("workspaces.liveWall.topology.dispatchedTasksValue", {
                          count: routerTaskCount.get(selectedNode.id) ?? 0,
                        })}
                      >
                        <RollingText
                          identityKey={selectedNode.id}
                          text={t("workspaces.liveWall.topology.dispatchedTasksValue", {
                            count: routerTaskCount.get(selectedNode.id) ?? 0,
                          })}
                        />
                      </InspectorMetricCard>
                    </>
                  ) : (
                    <>
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvWsKind")}
                        value={selectedNode.kindLabel}
                        icon={
                          selectedNode.local ? (
                            <LocalRuntimeLinedIcon
                              aria-hidden
                              size={13}
                              className="shrink-0 text-[var(--topo-workspace)]"
                            />
                          ) : (
                            <CloudRuntimeLinedIcon
                              aria-hidden
                              size={13}
                              className="shrink-0 text-[var(--topo-workspace)]"
                            />
                          )
                        }
                      />
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvWsSpec")}
                        value={selectedNode.specLabel}
                        mono
                      />
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvWsLoad")}
                        value={
                          selectedNode.cpuPercent !== null || selectedNode.memoryPercent !== null
                            ? [
                                selectedNode.cpuPercent !== null
                                  ? `CPU ${formatPercent(selectedNode.cpuPercent)}`
                                  : null,
                                selectedNode.memoryPercent !== null
                                  ? `${t("workspaces.metrics.memory")} ${formatPercent(selectedNode.memoryPercent)}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" / ")
                            : t("workspaces.metrics.assessment.noData")
                        }
                        mono
                      >
                        {selectedNode.cpuPercent !== null || selectedNode.memoryPercent !== null ? (
                          <RollingText
                            identityKey={selectedNode.id}
                            text={[
                              selectedNode.cpuPercent !== null
                                ? `CPU ${formatPercent(selectedNode.cpuPercent)}`
                                : null,
                              selectedNode.memoryPercent !== null
                                ? `${t("workspaces.metrics.memory")} ${formatPercent(selectedNode.memoryPercent)}`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" / ")}
                          />
                        ) : (
                          t("workspaces.metrics.assessment.noData")
                        )}
                      </InspectorMetricCard>
                      <InspectorMetricCard
                        label={t("workspaces.liveWall.topology.kvWsTasks")}
                        value={t("workspaces.liveWall.topology.wsActiveTasksValue", {
                          count: selectedNode.activeTaskCount,
                        })}
                      >
                        <RollingText
                          identityKey={selectedNode.id}
                          text={t("workspaces.liveWall.topology.wsActiveTasksValue", {
                            count: selectedNode.activeTaskCount,
                          })}
                        />
                      </InspectorMetricCard>
                    </>
                  )}
                </div>

                {/* Clickable M:N Relationship Chips */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border-1)] pt-2.5 text-[11px] text-[var(--text-tertiary)]">
                  {spotlight.upstreamNodes.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="shrink-0 font-medium">
                        {selectedNode.kind === "task"
                          ? t("workspaces.liveWall.topology.relUpstreamRouters")
                          : t("workspaces.liveWall.topology.relRunningTasks")}
                      </span>
                      {spotlight.upstreamNodes.map((relNode) => (
                        <button
                          key={relNode.id}
                          type="button"
                          onClick={() => {
                            setSelectedNodeId(relNode.id);
                            setHoveredNodeId(null);
                          }}
                          onMouseEnter={() => setHoveredNodeId(relNode.id)}
                          onMouseLeave={() =>
                            setHoveredNodeId((current) => (current === relNode.id ? null : current))
                          }
                          className="dokod-topo-rel-chip"
                          data-kind={relNode.kind}
                        >
                          <RelationNodeIcon node={relNode} />
                          <span className="max-w-[160px] truncate">{nodeDisplayName(relNode)}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {spotlight.downstreamNodes.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="shrink-0 font-medium">
                        {selectedNode.kind === "router"
                          ? t("workspaces.liveWall.topology.relDownstreamTasks")
                          : t("workspaces.liveWall.topology.relMountedWorkspaces")}
                      </span>
                      {spotlight.downstreamNodes.map((relNode) => (
                        <button
                          key={relNode.id}
                          type="button"
                          onClick={() => {
                            setSelectedNodeId(relNode.id);
                            setHoveredNodeId(null);
                          }}
                          onMouseEnter={() => setHoveredNodeId(relNode.id)}
                          onMouseLeave={() =>
                            setHoveredNodeId((current) => (current === relNode.id ? null : current))
                          }
                          className="dokod-topo-rel-chip"
                          data-kind={relNode.kind}
                        >
                          <RelationNodeIcon node={relNode} />
                          <span className="max-w-[160px] truncate">{nodeDisplayName(relNode)}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ContextUsageRing({
  percentage,
  size = 12,
}: {
  percentage: number;
  size?: number;
}) {
  const clamped = Math.max(0, Math.min(100, percentage));
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="shrink-0 -rotate-90"
    >
      <circle
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        stroke="color-mix(in srgb, var(--text-primary) 22%, transparent)"
        strokeWidth="2.6"
      />
      <circle
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
      />
    </svg>
  );
}

function RelationNodeIcon({ node }: { node: TopologyNode }) {
  if (node.kind === "router") {
    return (
      <AssistantMonochromeIcon
        aria-hidden
        size={12}
        className="shrink-0 text-[var(--topo-router)]"
      />
    );
  }
  if (node.kind === "task") {
    return <AgentTileAvatar agentKey={node.agentKey} label={node.agentName} size={14} />;
  }
  return node.local ? (
    <LocalRuntimeLinedIcon
      aria-hidden
      size={12}
      className="shrink-0 text-[var(--topo-workspace)]"
    />
  ) : (
    <CloudRuntimeLinedIcon
      aria-hidden
      size={12}
      className="shrink-0 text-[var(--topo-workspace)]"
    />
  );
}

function InspectorMetricCard({
  label,
  value,
  icon,
  mono = false,
  children,
}: {
  label: string;
  value: string;
  icon?: ReactNode;
  mono?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="dokod-topo-kv">
      <span className="text-[10.5px] text-[var(--text-tertiary)]">{label}</span>
      <OverflowTooltip label={value} targetSelector=".truncate">
        <span className="flex min-w-0 items-center gap-1.5">
          {icon}
          <span
            className={`min-w-0 truncate text-[12px] font-medium text-[var(--text-primary)] ${
              mono ? "font-mono text-[11.5px]" : ""
            }`}
          >
            {children ?? value}
          </span>
        </span>
      </OverflowTooltip>
    </div>
  );
}
