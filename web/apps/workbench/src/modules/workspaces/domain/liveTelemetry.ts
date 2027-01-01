import { conversationMessageText } from "../../../shared/chat/conversation";
import { stripMarkdownForPlainText } from "../../../shared/chat/textPreview";
import { presentMcpToolCall } from "../../../shared/chat/toolPresentation";
import { t } from "../../../i18n";
import { isWorkThreadVisible, listThreads } from "../../agent/contract";
import type { ConversationMessage, Thread } from "../../agent/domain/models";

/** Cap concurrent LiveDemand subscriptions so multi-tile streaming stays light. */
export const MAX_LIVE_OBSERVED_THREADS = 20;

export type LiveTelemetryKind = "tool" | "edit" | "cmd" | "think";

export interface LiveTelemetryEntry {
  readonly id: string;
  readonly kind: LiveTelemetryKind;
  readonly badge: string;
  readonly text: string;
  readonly mono: boolean;
  readonly additions?: number;
  readonly deletions?: number;
  readonly streaming: boolean;
}

/** Whether a Thread is actively running in dokod's read-only projection. */
export function isThreadWorking(thread: Pick<Thread, "status" | "currentRunState" | "progress">): boolean {
  if (thread.progress?.section) {
    return thread.progress.section === "working";
  }
  return (
    thread.status === "open" &&
    (thread.currentRunState === "pending" ||
      thread.currentRunState === "running" ||
      thread.currentRunState === "cancel_requested")
  );
}

/** Running Tasks in list order; before that list loads, the ones the directory already holds. */
export function selectWorkingThreads(
  threadsById: Readonly<Record<string, Thread>>,
  active: { readonly ids: readonly string[]; readonly loaded: boolean },
  showRouterThreads: boolean,
): Thread[] {
  const listed = active.loaded
    ? listThreads(active.ids, threadsById)
    : Object.values(threadsById).filter((thread) => isWorkThreadVisible(thread, showRouterThreads));
  return listed.filter(isThreadWorking);
}

function compactPath(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return "";
  const stripped = value
    .replace(/^\/workspace\//, "")
    .replace(/^\/Users\/[^/]+\//, "~/")
    .replace(/^\/home\/[^/]+\//, "~/");
  const segments = stripped.split("/").filter(Boolean);
  if (segments.length <= 3) return stripped;
  return `${segments.slice(-3).join("/")}`;
}

function singleLine(raw: string | undefined, maxChars = 110): string {
  const cleaned = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1)}…`;
}

function singleLineMarkdown(raw: string | undefined, maxChars = 110): string {
  if (!raw) return "";
  const cleaned = stripMarkdownForPlainText(raw, { stripFencedCode: false });
  if (!cleaned) return "";
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return `${chars.slice(0, maxChars - 1).join("").trimEnd()}…`;
}

function extractEntry(message: ConversationMessage): LiveTelemetryEntry | null {
  if (message.role === "user") return null;

  const item = message.agentItem?.item;
  const counts = message.agentItem?.fileEditCounts;
  const itemInProgress =
    item?.status === "ITEM_STATUS_RUNNING" ||
    message.status === "running" ||
    message.status === "pending";

  if (item) {
    if (item.fileChange) {
      const edits = item.fileChange.edits ?? [];
      const first = edits[0];
      const isCreate = edits.length === 1 && first?.operation === "FILE_OPERATION_ADD";
      const fileLabel = compactPath(first?.path) || t("workspaces.liveWall.telemetry.fileFallback");
      const suffix = edits.length > 1 ? t("workspaces.liveWall.telemetry.moreFiles", { count: edits.length }) : "";
      let additions = 0;
      let deletions = 0;
      if (counts?.length) {
        for (const count of counts) {
          additions += count.additions ?? 0;
          deletions += count.deletions ?? 0;
        }
      }
      return {
        id: `${message.id}:${isCreate ? "WRITE" : "EDIT"}`,
        kind: "edit",
        badge: isCreate
          ? t("workspaces.liveWall.telemetry.actions.createFile")
          : t("workspaces.liveWall.telemetry.actions.editFile"),
        text: `${fileLabel}${suffix}`,
        mono: true,
        additions: additions > 0 ? additions : undefined,
        deletions: deletions > 0 ? deletions : undefined,
        streaming: itemInProgress,
      };
    }

    if (item.commandExecution) {
      const cmd = singleLine(item.commandExecution.command || item.commandExecution.description, 88);
      if (!cmd) return null;
      return {
        id: `${message.id}:BASH`,
        kind: "cmd",
        badge: t("workspaces.liveWall.telemetry.actions.command"),
        text: cmd,
        mono: true,
        streaming: itemInProgress,
      };
    }

    if (item.fileRead) {
      const path = compactPath(item.fileRead.path);
      if (!path) return null;
      return {
        id: `${message.id}:READ`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.readFile"),
        text: path,
        mono: true,
        streaming: itemInProgress,
      };
    }

    if (item.fileSearch) {
      const query = singleLine(item.fileSearch.query || item.fileSearch.glob, 64);
      const target = compactPath(item.fileSearch.path);
      const label = [query, target ? `in ${target}` : ""].filter(Boolean).join(" ");
      if (!label) return null;
      return {
        id: `${message.id}:GREP`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.searchFiles"),
        text: label,
        mono: true,
        streaming: itemInProgress,
      };
    }

    if (item.subagentCall) {
      const label = singleLineMarkdown(
        item.subagentCall.description || item.subagentCall.name || message.agentItem?.subagent?.name || t("workspaces.liveWall.telemetry.subagentRunning"),
        88,
      );
      return {
        id: `${message.id}:AGENT`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.subagent"),
        text: label,
        mono: false,
        streaming: itemInProgress,
      };
    }

    if (item.mcpToolCall) {
      const presentation = presentMcpToolCall(item.mcpToolCall, t);
      const label = singleLine(
        presentation.liveWallText || t("workspaces.liveWall.telemetry.mcpToolCall"),
        88,
      );
      return {
        id: `${message.id}:MCP`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.tool"),
        text: label,
        mono: presentation.liveWallMono,
        streaming: itemInProgress,
      };
    }

    if (item.webSearch) {
      const q = singleLine(item.webSearch.queries?.[0], 88);
      if (!q) return null;
      return {
        id: `${message.id}:WEB`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.webSearch"),
        text: q,
        mono: false,
        streaming: itemInProgress,
      };
    }

    if (item.webFetch) {
      const url = singleLine(item.webFetch.url, 88);
      if (!url) return null;
      return {
        id: `${message.id}:FETCH`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.webPage"),
        text: url,
        mono: true,
        streaming: itemInProgress,
      };
    }

    if (item.skillUse) {
      const label = singleLine(item.skillUse.name, 80);
      if (!label) return null;
      return {
        id: `${message.id}:SKILL`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.skill"),
        text: label,
        mono: true,
        streaming: itemInProgress,
      };
    }

    if (item.todoList) {
      const activeStep =
        item.todoList.steps?.find((step) => step.status === "TODO_STATUS_IN_PROGRESS")?.text ||
        item.todoList.explanation ||
        item.todoList.steps?.[0]?.text;
      const label = singleLineMarkdown(activeStep, 90);
      if (!label) return null;
      return {
        id: `${message.id}:PLAN`,
        kind: "think",
        badge: t("workspaces.liveWall.telemetry.actions.plan"),
        text: label,
        mono: false,
        streaming: itemInProgress,
      };
    }

    if (item.imageGeneration) {
      const label =
        singleLineMarkdown(item.imageGeneration.prompt, 88) ||
        t("workspaces.liveWall.telemetry.generatingImage");
      return {
        id: `${message.id}:IMG`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.image"),
        text: label,
        mono: false,
        streaming: itemInProgress,
      };
    }

    if (item.otherTool) {
      const label = singleLine(item.otherTool.name || item.otherTool.text || t("workspaces.liveWall.telemetry.toolExecution"), 88);
      return {
        id: `${message.id}:TOOL`,
        kind: "tool",
        badge: t("workspaces.liveWall.telemetry.actions.tool"),
        text: label,
        mono: true,
        streaming: itemInProgress,
      };
    }

    if (item.reasoning) {
      const text = singleLineMarkdown(item.reasoning.text, 108);
      if (!text) return null;
      return {
        id: `${message.id}:THINK`,
        kind: "think",
        badge: t("workspaces.liveWall.telemetry.actions.thinking"),
        text,
        mono: false,
        streaming: itemInProgress,
      };
    }

    if (item.assistantText) {
      const text = singleLineMarkdown(item.assistantText.text, 108);
      if (!text) return null;
      return {
        id: `${message.id}:LIVE`,
        kind: "think",
        badge: t("workspaces.liveWall.telemetry.actions.replying"),
        text,
        mono: false,
        streaming: itemInProgress,
      };
    }
  }

  const fallback = singleLineMarkdown(conversationMessageText(message), 108);
  if (!fallback) return null;
  const reasoning = message.kind === "reasoning";
  return {
    id: `${message.id}:${reasoning ? "THINK" : "LIVE"}`,
    kind: "think",
    badge: reasoning
      ? t("workspaces.liveWall.telemetry.actions.thinking")
      : t("workspaces.liveWall.telemetry.actions.replying"),
    text: fallback,
    mono: false,
    streaming: itemInProgress,
  };
}

/** Projects the newest structured actions of a live Thread into compact ticker rows. */
export function projectLiveTelemetry(
  messages: readonly ConversationMessage[],
  maxEntries = 4,
): readonly LiveTelemetryEntry[] {
  const result: LiveTelemetryEntry[] = [];
  for (let index = messages.length - 1; index >= 0 && result.length < maxEntries; index -= 1) {
    const entry = extractEntry(messages[index]!);
    if (entry) result.push(entry);
  }
  result.reverse();
  if (result.length > 0 && !result.some((entry) => entry.streaming)) {
    const last = result[result.length - 1]!;
    result[result.length - 1] = { ...last, streaming: true };
  }
  return result;
}

/** Collects active background tasks and running subagent chips for a tile header. */
export function activeSubagentLabels(
  thread: Pick<Thread, "backgroundTasks">,
  messages: readonly ConversationMessage[],
): readonly string[] {
  const labels: string[] = [];
  const bgTasks = thread.backgroundTasks ?? [];
  const bgSubagents = bgTasks.filter((task) => task.kind === "subagent");
  if (bgSubagents.length > 0) {
    labels.push(t("workspaces.liveWall.telemetry.parallelSubagents", { count: bgSubagents.length }));
  }
  for (const task of bgTasks) {
    if (task.kind === "subagent") continue;
    const text = singleLine(task.description || task.command, 28);
    if (text) labels.push(text);
    if (labels.length >= 3) break;
  }
  if (bgSubagents.length === 0 && labels.length < 3) {
    let runningSubagents = 0;
    for (const message of messages) {
      const subagent = message.agentItem?.subagent;
      if (
        subagent &&
        (subagent.state === "SUBAGENT_STATE_RUNNING" || subagent.state === "SUBAGENT_STATE_WAITING")
      ) {
        runningSubagents += 1;
      }
    }
    if (runningSubagents > 0) {
      labels.unshift(t("workspaces.liveWall.telemetry.parallelSubagents", { count: runningSubagents }));
    }
  }
  return labels.slice(0, 3);
}

/** Whole seconds since a task's work began; null when that is unknown. */
export function elapsedSecondsSince(startMs: number | null | undefined, nowMs: number): number | null {
  return startMs == null ? null : Math.max(0, Math.floor((nowMs - startMs) / 1000));
}

export function formatElapsedTimer(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "--:--";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens < 0) return "0";
  if (tokens >= 1_000_000) {
    const value = tokens / 1_000_000;
    return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (tokens >= 1_000) {
    const value = tokens / 1_000;
    return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(tokens));
}
