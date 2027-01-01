import type { AutomationRun } from "../automation/models.js";
import type { MemoryEditJobStatus, MemoryEditScope } from "../memory/client.js";
import type { Thread, ThreadProgress, WorkspaceGitSummary } from "./models.js";
import type {
  ConversationDelta,
  RealtimeHintName,
  RouterResource,
  RunOutputsChanged,
  SubTaskChanged,
} from "./realtime-events.generated.js";

export type { RealtimeHintName } from "./realtime-events.generated.js";

/** Account summary of one committed change. Every field is a fact present in
 * this publication; absent facts are omitted rather than sent empty. */
export interface ThreadSummary {
  threadId: string;
  /** Thread change cursor version (decimal uint64) of the facts in this hint; matches Thread.version. */
  version?: string;
  /** The Thread's current Run state (see Thread.currentRunState), resolved
   * by dokod when publishing; omitted before the Thread's first Run. */
  currentRunState?: string;
  progress?: ThreadProgress;
  threadState?: Pick<Thread, "id"> &
    Partial<Pick<Thread, "agentComputerId" | "workspaceComputerId" | "agentKey" | "status" | "createdAt" | "origin" | "title" | "pinned" | "latestRunModel">>;
}

/** Identifies a hidden child Thread whose SubTask view changed. */
export type SubTaskChange = Required<SubTaskChanged>;

/** Identifies a Run whose published files or delivery changed. */
export type RunOutputsChange = Required<RunOutputsChanged>;

/** A Router resource as pages name it: the contract's RouterResource without
 * its prefix, lowercased. */
export type RouterResourceName = RouterResource extends infer R
  ? R extends `ROUTER_RESOURCE_${infer Name}`
    ? Name extends "UNSPECIFIED"
      ? never
      : Lowercase<Name>
    : never
  : never;

/** Account-scoped Router read to refresh after a committed change. */
export interface RouterStateChange {
  resource: RouterResourceName;
  routerConversationId?: string;
  /** The Router Run the change belongs to, when one is known. */
  runId?: string;
  /** The Task the change belongs to, when one is known. */
  taskThreadId?: string;
  /** The specific Router reply whose state changed, when one is known. */
  replyId?: string;
  /** The specific guest conversation Thread whose state changed, when one is known. */
  guestThreadId?: string;
  /** The server itself just chose the account's first Router profile. */
  initialProfile?: true;
}

/** Signals that the owner's Inbox is ready to reread. */
export type InboxChange = Record<string, never>;

/** Signals that one of the owner's Matters changed. */
export interface MatterChange {
  matterId: string;
}

/** A committed state change of one of the owner's automation Runs. */
export interface AutomationRunChange {
  runId: string;
  automationId: string;
  state: AutomationRun["state"];
  reason?: string;
  threadId?: string;
  changedAt: string;
}

/** An observed or cleared Git diff summary for one directory of a Workspace. */
export interface WorkspaceGitSummaryChange {
  computerId: string;
  dir: string;
  summary?: WorkspaceGitSummary;
}

/** The pull requests linked to one of the owner's Task Threads changed; read the Thread again. */
export interface TaskPullRequestsChange {
  threadId: string;
}

/** A new usage limits snapshot of an Agent's official subscription was recorded; read that Cloud Computer's Agents again. */
export interface AgentUsageLimitsChange {
  computerId: string;
  agentKey: string;
}

/** A committed write changed what one of the owner's computers shows; read the computer again. */
export interface ComputerChange {
  computerId: string;
}

/** The owner's MemoryTree changed substantively from Web, Web Edit, or an Agent Thread (dream commits do not emit this hint). */
export interface MemoryChange {
  revision: number;
  source: string;
  threadId?: string;
  runId?: string;
}

/** An asynchronous natural-language memory edit job reached a terminal state. */
export interface MemoryEditChange {
  editId: string;
  scope: MemoryEditScope;
  projectKey?: string;
  status: Exclude<MemoryEditJobStatus, "running">;
  revision?: number;
  errorCode?: string;
}

/** A transient UTF-8 byte range of a visible conversation item. */
export type ConversationDeltaHint = Required<Omit<ConversationDelta, "kind">> & {
  kind: Exclude<ConversationDelta["kind"], "KIND_UNSPECIFIED" | undefined>;
};

/** The decoded value of each hint. */
export interface RealtimeHints {
  "dokod.thread.changed": ThreadSummary;
  "dokod.task.subtask.changed": SubTaskChange;
  "dokod.thread.run.outputs.changed": RunOutputsChange;
  "dokod.thread.conversation.delta": ConversationDeltaHint;
  "dokod.router.state.changed": RouterStateChange;
  "dokod.inbox.changed": InboxChange;
  "dokod.assistant.matter.changed": MatterChange;
  "dokod.account_skill.changed": Record<string, never>;
  "dokod.github_connection.changed": Record<string, never>;
  "dokod.automation.run.changed": AutomationRunChange;
  "dokod.workspace.git_summary.changed": WorkspaceGitSummaryChange;
  "dokod.task.pull_requests.changed": TaskPullRequestsChange;
  "dokod.agent.usage_limits.changed": AgentUsageLimitsChange;
  "dokod.browser.tabs.changed": Record<string, never>;
  "dokod.computer.changed": ComputerChange;
  "dokod.memory.changed": MemoryChange;
  "dokod.memory.edit.changed": MemoryEditChange;
}

/**
 * A page's interest in one hint. Hints are best-effort: apply receives each
 * decoded hint, and reread is called instead when a hint arrives that this
 * SDK cannot decode and after the connection recovers, when hints may have
 * been missed. reread reads the resource again over HTTP.
 */
export interface RealtimeHintSubscription<N extends RealtimeHintName> {
  apply(value: RealtimeHints[N]): void;
  reread(): void;
}

export interface RealtimeConnection {
  on(
    event: string,
    callback: (payload: Record<string, unknown>) => void,
  ): () => void;
  onStateChange(callback: (state: string) => void): () => void;
  onReadyChange(callback: (ready: boolean) => void): () => void;
  connect(): Promise<void>;
  close(): void;
}
export type RealtimeConnectionFactory = (url: string) => RealtimeConnection;
