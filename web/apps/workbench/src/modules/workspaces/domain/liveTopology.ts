import type { DokodTranslateFn } from "../../../i18n";
import {
  formatVersionedModelLabel,
  resolveThreadDisplayModel,
  threadReportedModel,
} from "../../../shared/chat/compactModelLabel";
import { isWorkThreadVisible, threadWorkDurationMs, threadWorkStartMs } from "../../agent/contract";
import { contextUsageDetails } from "../../agent/domain/contextUsage";
import { threadLabel, type Thread } from "../../agent/domain/models";
import { agentDisplayName } from "../../agent-management/domain/agentOrder";
import type { AgentHandoff } from "../../handoffs/contract";
import type { LiveThreadTileSnapshot } from "../contract";
import {
  elapsedSecondsSince,
  formatCompactTokens,
} from "./liveTelemetry";
import type { WorkspaceMetrics } from "./metrics";
import { isLocalComputer } from "../../computer-directory/contract";
import {
  workspaceCapacityLabel,
  workspacePlatformLabel,
  workspaceStatusLabel,
  type Computer,
} from "./workspace";

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export interface TopologyRouterNode {
  readonly id: string;
  readonly kind: "router";
  readonly threadId?: string;
  readonly name: string;
  readonly channelLabel: string;
  readonly triggerLabel: string;
  readonly model: string;
  readonly statusLabel: string;
  readonly isActive: boolean;
}

export interface TopologyTaskNode {
  readonly id: string;
  readonly kind: "task";
  readonly threadId: string;
  readonly isCurrent: boolean;
  readonly title: string;
  readonly agentKey: string;
  readonly agentName: string;
  readonly model: string;
  readonly computerName: string;
  readonly cwd: string;
  readonly baseCwd?: string;
  readonly statusLabel: string;
  readonly isRunning: boolean;
  readonly primaryComputerId: string;
  readonly contextPercent: number | null;
  readonly contextLabel: string;
  /** When the running work began; null when it is over or unknown. */
  readonly workStartMs: number | null;
  readonly elapsedSeconds: number | null;
  readonly subagents: readonly string[];
}

export interface TopologyWorkspaceNode {
  readonly id: string;
  readonly kind: "workspace";
  readonly computerId: string;
  readonly name: string;
  readonly local: boolean;
  readonly kindLabel: string;
  readonly platformLabel: string;
  readonly specLabel: string;
  readonly cpuPercent: number | null;
  readonly memoryPercent: number | null;
  readonly statusLabel: string;
  readonly isOnline: boolean;
  readonly activeTaskCount: number;
  readonly workspace?: Computer;
}

export type TopologyNode =
  | TopologyRouterNode
  | TopologyTaskNode
  | TopologyWorkspaceNode;

export interface TopologyEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly kind: "router-task" | "task-workspace";
  readonly isRunning: boolean;
}

export interface TopologyEdgeVisualState {
  readonly isSelected: boolean;
  readonly isHovered: boolean;
  readonly isRunning: boolean;
  readonly isAnimated: boolean;
}

export interface LiveTopologyGraph {
  readonly initialSelectedNodeId: string;
  readonly routers: readonly TopologyRouterNode[];
  readonly tasks: readonly TopologyTaskNode[];
  readonly workspaces: readonly TopologyWorkspaceNode[];
  readonly edges: readonly TopologyEdge[];
}

export interface BuildLiveTopologyInput {
  readonly threadId: string;
  readonly workingThreads: readonly Thread[];
  readonly allThreads: readonly Thread[];
  readonly computerById: ReadonlyMap<string, Computer>;
  readonly resolveWorkspaceName: (computerId: string) => string;
  readonly cardMetrics: Readonly<Record<string, DeepReadonly<WorkspaceMetrics> | undefined>>;
  readonly tiles: Readonly<Record<string, DeepReadonly<LiveThreadTileSnapshot> | undefined>>;
  readonly computerNameById: ReadonlyMap<string, string>;
  readonly handoffs: readonly AgentHandoff[];
  readonly nowWallMs: number;
  readonly t: DokodTranslateFn;
}

export interface TopologySpotlight {
  readonly activeNodeIds: ReadonlySet<string>;
  readonly activeEdgeIds: ReadonlySet<string>;
  readonly directNeighborIds: ReadonlySet<string>;
  readonly upstreamNodes: readonly TopologyNode[];
  readonly downstreamNodes: readonly TopologyNode[];
}

const MAX_VISIBLE_TASKS = 5;

function taskNodeId(threadId: string): string {
  return `task:${threadId}`;
}

function workspaceNodeId(computerId: string): string {
  return `ws:${computerId}`;
}

function routerNodeId(routerConversationId: string): string {
  return `router:${routerConversationId}`;
}

function workspaceKindLabel(workspace: Computer | undefined, t: DokodTranslateFn): string {
  if (!workspace) return t("workspaces.common.defaultName");
  if (isLocalComputer(workspace.kind)) return t("workspaces.liveWall.localKindLabel");
  return t("workspaces.liveWall.computerKindLabel");
}

function resolveMemoryPercent(
  computerId: string,
  cardMetrics: Readonly<Record<string, DeepReadonly<WorkspaceMetrics> | undefined>>,
): number | null {
  const metrics = cardMetrics[computerId];
  if (
    metrics?.available &&
    Number.isFinite(metrics.observation.memoryUsed) &&
    Number.isFinite(metrics.observation.memoryTotal) &&
    metrics.observation.memoryTotal > 0
  ) {
    return (metrics.observation.memoryUsed / metrics.observation.memoryTotal) * 100;
  }
  return null;
}

function resolveCpuPercent(
  computerId: string,
  cardMetrics: Readonly<Record<string, DeepReadonly<WorkspaceMetrics> | undefined>>,
): number | null {
  const metrics = cardMetrics[computerId];
  if (metrics?.available && Number.isFinite(metrics.observation.cpuUsedPct)) {
    return metrics.observation.cpuUsedPct;
  }
  return null;
}

function buildTaskNode(
  thread: Thread,
  isCurrent: boolean,
  input: BuildLiveTopologyInput,
): TopologyTaskNode {
  const tile = input.tiles[thread.id];
  const usage = contextUsageDetails(thread.contextUsage);
  const isRunning =
    thread.currentRunState === "running" ||
    thread.currentRunState === "pending" ||
    thread.currentRunState === "cancel_requested" ||
    thread.progress?.state === "working";
  // A task known only from its handoff carries no progress.
  const startMs = thread.progress ? threadWorkStartMs(thread) : Date.parse(thread.createdAt);
  const workStartMs = isRunning ? (startMs ?? null) : null;
  const durationMs = threadWorkDurationMs(thread);
  const elapsedSeconds = isRunning
    ? elapsedSecondsSince(workStartMs, input.nowWallMs)
    : durationMs === undefined ? null : Math.floor(durationMs / 1000);
  const computerName =
    input.computerNameById.get(thread.agentComputerId) ||
    (thread.workspaceComputerId ? input.resolveWorkspaceName(thread.workspaceComputerId) : input.t("workspaces.liveWall.topology.unknownComputer"));

  const displayModel = resolveThreadDisplayModel(thread);

  return {
    id: taskNodeId(thread.id),
    kind: "task",
    threadId: thread.id,
    isCurrent,
    title: threadLabel(thread),
    agentKey: thread.agentKey,
    agentName: agentDisplayName(thread.agentKey),
    model: displayModel.model
      ? formatVersionedModelLabel(displayModel.model, displayModel.model, displayModel.reportedModel)
      : input.t("workspaces.liveWall.topology.defaultModel"),
    computerName,
    cwd: thread.cwd || "/workspace",
    baseCwd: thread.baseCwd,
    statusLabel: isRunning
      ? input.t("workspaces.liveWall.topology.statusRunning")
      : input.t("workspaces.liveWall.topology.statusIdle"),
    isRunning,
    primaryComputerId: thread.workspaceComputerId || "__unknown__",
    contextPercent: usage ? usage.percentage : null,
    contextLabel: usage
      ? `${usage.percentage}% (${formatCompactTokens(usage.usedTokens)}/${formatCompactTokens(usage.windowTokens)})`
      : input.t("workspaces.liveWall.topology.noContextData"),
    workStartMs,
    elapsedSeconds,
    subagents: tile?.subagents ? [...tile.subagents] : [],
  };
}

function buildWorkspaceNode(
  computerId: string,
  activeTaskCount: number,
  input: BuildLiveTopologyInput,
): TopologyWorkspaceNode {
  const workspace = input.computerById.get(computerId);
  const name = input.resolveWorkspaceName(computerId);
  const local = workspace ? isLocalComputer(workspace.kind) : false;
  const isOnline = workspace?.status === "ready";
  return {
    id: workspaceNodeId(computerId),
    kind: "workspace",
    computerId,
    name,
    local,
    kindLabel: workspaceKindLabel(workspace, input.t),
    platformLabel: workspace ? workspacePlatformLabel(workspace.platform) || workspace.platform : "Linux",
    specLabel: workspace
      ? workspaceCapacityLabel(workspace) || input.t("workspaces.liveWall.topology.unknownSpec")
      : input.t("workspaces.liveWall.topology.unknownSpec"),
    cpuPercent: resolveCpuPercent(computerId, input.cardMetrics),
    memoryPercent: resolveMemoryPercent(computerId, input.cardMetrics),
    statusLabel: workspace
      ? workspaceStatusLabel(workspace.status)
      : input.t("workspaces.liveWall.topology.statusOnline"),
    isOnline,
    activeTaskCount,
    workspace,
  };
}

function buildRealTopology(
  focusedThread: Thread,
  input: BuildLiveTopologyInput,
): LiveTopologyGraph {
  const threadById = new Map<string, Thread>();
  for (const s of input.allThreads) threadById.set(s.id, s);
  for (const s of input.workingThreads) threadById.set(s.id, s);

  const focusedIsRouter = focusedThread.origin === "router";
  const handoffs = input.handoffs;

  // 1) Collect relevant Router conversations from handoffs (1:1 with Thread ID).
  const routerConversationIds = new Set<string>();
  if (focusedIsRouter) {
    routerConversationIds.add(focusedThread.id);
  }
  for (const h of handoffs) {
    if (h.routerConversationId) routerConversationIds.add(h.routerConversationId);
  }

  // 2) Collect relevant task threads (focused first, then handoff siblings, then same-workspace running siblings)
  const taskThreads: Thread[] = [];
  const taskIdSet = new Set<string>();
  const pushTask = (s: Thread | undefined) => {
    if (!s || !isWorkThreadVisible(s, false) || taskIdSet.has(s.id)) return;
    if (taskThreads.length >= MAX_VISIBLE_TASKS) return;
    taskThreads.push(s);
    taskIdSet.add(s.id);
  };

  if (!focusedIsRouter) {
    pushTask(focusedThread);
  }

  for (const h of handoffs) {
    const candidate = threadById.get(h.taskThreadId);
    if (candidate) {
      pushTask(candidate);
    } else if (h.taskThreadId && h.taskThreadStatus !== "deleted" && !taskIdSet.has(h.taskThreadId) && taskThreads.length < MAX_VISIBLE_TASKS) {
      // Synthesize a lightweight read-only task summary from saved handoff metadata (no sandbox wake)
      pushTask({
        id: h.taskThreadId,
        agentComputerId: "",
        agentKey: focusedThread.agentKey || "claude-code",
        workspaceComputerId: h.target.workspaceComputerId || focusedThread.workspaceComputerId,
        modelSourceId: "",
        cwd: h.target.cwd || "/workspace",
        status: (h.taskThreadStatus || "open") as Thread["status"],
        currentRunState:
          h.phase === "preparing" || h.phase === "submitted" || h.phase === "steering"
            ? "running"
            : "completed",
        model: "",
        title: h.title,
        createdAt: h.updatedAt || focusedThread.createdAt,
      });
    }
  }

  // Add sibling running tasks on the same workspace so M:1 / M:N workspace concurrency is visible
  const primaryWsId = focusedThread.workspaceComputerId;
  if (primaryWsId) {
    for (const s of input.workingThreads) {
      if (s.workspaceComputerId === primaryWsId) {
        pushTask(s);
      }
    }
  }

  // 3) Build Task nodes first so edge running states reflect each task's live status
  const tasks: TopologyTaskNode[] = taskThreads.map((thread) =>
    buildTaskNode(thread, thread.id === focusedThread.id, input),
  );
  const taskRunningById = new Map<string, boolean>();
  for (const task of tasks) {
    taskRunningById.set(task.id, task.isRunning);
  }

  // 4) Build edges and discover workspaces & routers
  const edges: TopologyEdge[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (edge: TopologyEdge) => {
    const key = `${edge.from}->${edge.to}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push(edge);
  };

  const computerIdSet = new Set<string>();

  for (const h of handoffs) {
    if (!taskIdSet.has(h.taskThreadId)) continue;
    const wId = taskNodeId(h.taskThreadId);
    const isRunning = taskRunningById.get(wId) ?? false;
    if (h.routerConversationId) {
      routerConversationIds.add(h.routerConversationId);
      const rId = routerNodeId(h.routerConversationId);
      addEdge({
        id: `edge:${rId}:${wId}`,
        from: rId,
        to: wId,
        kind: "router-task",
        isRunning,
      });
    }
    if (h.target.workspaceComputerId) {
      computerIdSet.add(h.target.workspaceComputerId);
      addEdge({
        id: `edge:${wId}:${workspaceNodeId(h.target.workspaceComputerId)}`,
        from: wId,
        to: workspaceNodeId(h.target.workspaceComputerId),
        kind: "task-workspace",
        isRunning,
      });
    }
  }

  for (const w of taskThreads) {
    const wId = taskNodeId(w.id);
    const wsId = w.workspaceComputerId || "__unknown__";
    const isRunning = taskRunningById.get(wId) ?? false;
    computerIdSet.add(wsId);
    addEdge({
      id: `edge:${wId}:${workspaceNodeId(wsId)}`,
      from: wId,
      to: workspaceNodeId(wsId),
      kind: "task-workspace",
      isRunning,
    });
  }

  // If clicked a router with no tasks yet, still show its workspace if any
  if (focusedIsRouter && focusedThread.workspaceComputerId) {
    computerIdSet.add(focusedThread.workspaceComputerId);
  }

  // 5) Build Router nodes
  const routers: TopologyRouterNode[] = [];
  for (const routerConversationId of routerConversationIds) {
    const routerThread = threadById.get(routerConversationId);
    routers.push({
      id: routerNodeId(routerConversationId),
      kind: "router",
      threadId: routerConversationId,
      name: routerThread
        ? threadLabel(routerThread)
        : input.t("workspaces.liveWall.topology.personalAssistant"),
      channelLabel: input.t("workspaces.liveWall.topology.routerChannelWorkbench"),
      triggerLabel: input.t("workspaces.liveWall.topology.routerTriggerHandoff"),
      model: routerThread?.model
        ? formatVersionedModelLabel(routerThread.model, routerThread.model, threadReportedModel(routerThread))
        : input.t("workspaces.liveWall.topology.defaultModel"),
      statusLabel:
        routerThread?.currentRunState === "running"
          ? input.t("workspaces.liveWall.topology.statusRunning")
          : input.t("workspaces.liveWall.topology.statusOnline"),
      isActive: routerThread?.currentRunState === "running",
    });
  }

  // 6) Build Workspace nodes
  const taskCountByWs = new Map<string, number>();
  for (const s of input.workingThreads) {
    const key = s.workspaceComputerId || "__unknown__";
    taskCountByWs.set(key, (taskCountByWs.get(key) ?? 0) + 1);
  }

  const orderedWsIds = [...computerIdSet].sort((a, b) => {
    if (a === primaryWsId) return -1;
    if (b === primaryWsId) return 1;
    return (taskCountByWs.get(b) ?? 0) - (taskCountByWs.get(a) ?? 0);
  });

  const workspaces: TopologyWorkspaceNode[] = orderedWsIds.map((wsId) =>
    buildWorkspaceNode(wsId, taskCountByWs.get(wsId) ?? 0, input),
  );

  const initialSelectedNodeId = focusedIsRouter
    ? routerNodeId(focusedThread.id)
    : taskNodeId(focusedThread.id);

  return {
    initialSelectedNodeId,
    routers,
    tasks,
    workspaces,
    edges,
  };
}

export function resolveTopologyEdgeVisualState(
  edge: Pick<TopologyEdge, "id" | "isRunning">,
  options: {
    readonly selectedEdgeIds: ReadonlySet<string> | null | undefined;
    readonly hoveredEdgeIds?: ReadonlySet<string> | null | undefined;
  },
): TopologyEdgeVisualState {
  const isSelected = options.selectedEdgeIds?.has(edge.id) ?? false;
  const isHovered = options.hoveredEdgeIds?.has(edge.id) ?? false;
  const isRunning = edge.isRunning;
  return {
    isSelected,
    isHovered,
    isRunning,
    isAnimated: isRunning,
  };
}

export function buildLiveThreadTopology(
  input: BuildLiveTopologyInput,
): LiveTopologyGraph | null {
  const focused =
    input.workingThreads.find((s) => s.id === input.threadId) ??
    input.allThreads.find((s) => s.id === input.threadId);
  if (!focused) return null;

  return buildRealTopology(focused, input);
}

/**
 * Computes full end-to-end M:N spotlight sets for the currently selected node
 * so clicking any Router, Task, or Workspace lights up its complete connected flow.
 */
export function computeTopologySpotlight(
  graph: LiveTopologyGraph,
  selectedNodeId: string,
): TopologySpotlight {
  const nodeMap = new Map<string, TopologyNode>();
  for (const r of graph.routers) nodeMap.set(r.id, r);
  for (const w of graph.tasks) nodeMap.set(w.id, w);
  for (const ws of graph.workspaces) nodeMap.set(ws.id, ws);

  const selected = nodeMap.get(selectedNodeId);
  const activeNodeIds = new Set<string>();
  const activeEdgeIds = new Set<string>();
  const directNeighborIds = new Set<string>();
  const upstreamSet = new Set<string>();
  const downstreamSet = new Set<string>();

  if (!selected) {
    return {
      activeNodeIds,
      activeEdgeIds,
      directNeighborIds,
      upstreamNodes: [],
      downstreamNodes: [],
    };
  }

  activeNodeIds.add(selected.id);

  if (selected.kind === "task") {
    for (const edge of graph.edges) {
      if (edge.to === selected.id) {
        activeEdgeIds.add(edge.id);
        activeNodeIds.add(edge.from);
        directNeighborIds.add(edge.from);
        upstreamSet.add(edge.from);
      } else if (edge.from === selected.id) {
        activeEdgeIds.add(edge.id);
        activeNodeIds.add(edge.to);
        directNeighborIds.add(edge.to);
        downstreamSet.add(edge.to);
      }
    }
  } else if (selected.kind === "router") {
    // 1st hop: Router -> Tasks
    const linkedTasks = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.from === selected.id) {
        activeEdgeIds.add(edge.id);
        activeNodeIds.add(edge.to);
        directNeighborIds.add(edge.to);
        downstreamSet.add(edge.to);
        linkedTasks.add(edge.to);
      }
    }
    // 2nd hop: linked Tasks -> Workspaces
    for (const edge of graph.edges) {
      if (edge.kind === "task-workspace" && linkedTasks.has(edge.from)) {
        activeEdgeIds.add(edge.id);
        activeNodeIds.add(edge.to);
      }
    }
  } else {
    // Workspace selected: 1st hop Tasks -> Workspace
    const linkedTasks = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.to === selected.id) {
        activeEdgeIds.add(edge.id);
        activeNodeIds.add(edge.from);
        directNeighborIds.add(edge.from);
        upstreamSet.add(edge.from);
        linkedTasks.add(edge.from);
      }
    }
    // 2nd hop: Routers -> linked Tasks
    for (const edge of graph.edges) {
      if (edge.kind === "router-task" && linkedTasks.has(edge.to)) {
        activeEdgeIds.add(edge.id);
        activeNodeIds.add(edge.from);
      }
    }
  }

  const upstreamNodes = [...upstreamSet]
    .map((id) => nodeMap.get(id))
    .filter((node): node is TopologyNode => node !== undefined);
  const downstreamNodes = [...downstreamSet]
    .map((id) => nodeMap.get(id))
    .filter((node): node is TopologyNode => node !== undefined);

  return {
    activeNodeIds,
    activeEdgeIds,
    directNeighborIds,
    upstreamNodes,
    downstreamNodes,
  };
}
