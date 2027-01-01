import {
  createContext,
  Fragment,
  memo,
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../QuickTooltip";
import type { Item, Subagent } from "@dokod/sdk";

type FileEdit = NonNullable<NonNullable<Item["fileChange"]>["edits"]>[number];
type TodoStep = NonNullable<NonNullable<Item["todoList"]>["steps"]>[number];
type ToolOutputImage = NonNullable<NonNullable<Item["mcpToolCall"]>["images"]>[number];
import { HighlightedCode } from "@dokod/ui-system/components/highlighted-code";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { playUiSound } from "@dokod/ui-system/sound";
import {
  ArrowRightIcon,
  AskLinedIcon,
  ConnectorLinedIcon,
  CopyIcon,
  EditIcon,
  FailedLinedIcon,
  FileTextIcon,
  ImageGenerateIcon,
  SearchIcon,
  SuccessLinedIcon,
  TaskIcon,
  TerminalLinedIcon,
  ThinkingIcon,
  TodoLinedIcon,
  ToolsIcon,
  WebIcon,
} from "@dokod/ui-system/icons/system-icons";
import { AgentNavigationIcon } from "../WorkbenchSurfaceIcons";
import { t, useDokodI18n, type DokodTranslateFn } from "../../i18n";
import { fullModelLabel } from "./compactModelLabel";
import { subagentFailureMessage } from "./failure";
import { ModelLabel } from "./ModelLabel";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownArtifactFooterContext,
  AgentMarkdownMediaPreviewContext,
  AgentMessageMarkdown,
  useArtifactMediaLoader,
  usePreviewMediaRef,
} from "./ChatMarkdown";
import {
  evictDecodedImage,
  markImageDecoded,
  peekImageMetrics,
  preloadChatImageUrl,
} from "./imagePreloadCache";
import { useLightboxOriginalPreload } from "./lightboxOriginalPreload";
import { useCopyFeedback } from "../useCopyFeedback";
import { errorMessage } from "../errors";
import { useDelayedLoading } from "../useDelayedLoading";
import {
  conversationMessageText,
  isCompactionMessage,
  isRunningActivityStatus,
  type DokodTranscriptMessage,
} from "./conversation";
import {
  ChatMessageScopeContext,
  useChatExpandedState,
} from "./expansionState";
import { fileExtensionFromPath } from "./markdownPlugins";
import { stripMarkdownForPlainText } from "./textPreview";
import {
  humanizeIdentifier,
  isReplySkipToolCall,
  isTaskDelegationToolCall,
  assistantProgressTranslate,
  presentMcpToolCall,
  resolveMcpInvocation,
  type ChatAvatarActivity,
} from "./toolPresentation";
import {
  summarizeWorkGroup,
  type WorkLogIconKind,
} from "./workLogSummary";

export type { ChatAvatarActivity };

export const AgentToolDetailsContext = createContext<
  | ((
      refs: readonly { id: string; version: string }[],
      signal: AbortSignal,
    ) => Promise<void>)
  | null
>(null);

function summarizeDomain(url?: string): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./i, "") || null;
  } catch {
    return null;
  }
}

function shortPath(path?: string): string {
  if (!path) return "";
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length <= 2 ? path : parts.slice(-2).join("/");
}

function formatDurationMs(raw?: string): string | null {
  if (!raw) return null;
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

function countLines(text: string): number {
  if (!text) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

function countEditDiffLines(edit: FileEdit): { added: number; removed: number } {
  if (edit.diff) {
    const diff = edit.diff;
    let added = 0;
    let removed = 0;
    let lineStart = 0;
    while (lineStart <= diff.length) {
      const nl = diff.indexOf("\n", lineStart);
      const lineEnd = nl < 0 ? diff.length : nl;
      if (lineEnd > lineStart) {
        const ch = diff.charCodeAt(lineStart);
        if (ch === 43 /* '+' */) {
          if (
            lineEnd - lineStart < 3 ||
            diff.charCodeAt(lineStart + 1) !== 43 ||
            diff.charCodeAt(lineStart + 2) !== 43
          ) {
            added += 1;
          }
        } else if (ch === 45 /* '-' */) {
          if (
            lineEnd - lineStart < 3 ||
            diff.charCodeAt(lineStart + 1) !== 45 ||
            diff.charCodeAt(lineStart + 2) !== 45
          ) {
            removed += 1;
          }
        }
      }
      if (nl < 0) break;
      lineStart = nl + 1;
    }
    return { added, removed };
  }
  return {
    added: edit.newText ? countLines(edit.newText) : 0,
    removed: edit.oldText ? countLines(edit.oldText) : 0,
  };
}

function buildEditDiff(edit: FileEdit): { diff: string; added: number; removed: number } {
  if (edit.diff) {
    let added = 0;
    let removed = 0;
    for (const line of edit.diff.split(/\r?\n/)) {
      if (line.startsWith("+") && !line.startsWith("+++")) added += 1;
      else if (line.startsWith("-") && !line.startsWith("---")) removed += 1;
    }
    return { diff: edit.diff, added, removed };
  }
  const lines: string[] = [];
  let added = 0;
  let removed = 0;
  if (edit.oldText) {
    for (const line of edit.oldText.split(/\r?\n/)) {
      lines.push(`-${line}`);
      removed += 1;
    }
  }
  if (edit.newText) {
    for (const line of edit.newText.split(/\r?\n/)) {
      lines.push(`+${line}`);
      added += 1;
    }
  }
  return { diff: lines.join("\n"), added, removed };
}

function codeLanguageFromPath(path?: string): string {
  const ext = path ? fileExtensionFromPath(path) : "";
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    mjs: "javascript",
    cjs: "javascript",
    py: "python",
    go: "go",
    rs: "rust",
    rb: "ruby",
    sh: "bash",
    bash: "bash",
    zsh: "bash",
    yml: "yaml",
    yaml: "yaml",
    json: "json",
    md: "markdown",
    css: "css",
    scss: "scss",
    html: "html",
    htm: "html",
    sql: "sql",
    xml: "xml",
    java: "java",
    c: "c",
    cpp: "cpp",
    h: "c",
    hpp: "cpp",
    toml: "toml",
  };
  return map[ext] ?? "";
}

function subagentProgressText(
  status: string | undefined,
  subagent?: Subagent | null,
): string | undefined {
  const running =
    isRunningActivityStatus(status) || subagent?.state === "SUBAGENT_STATE_RUNNING";
  if (!running) return undefined;
  const progress = subagent?.progress?.trim();
  return progress || undefined;
}

export function toolDisplay(
  item?: Item | null,
  translate: DokodTranslateFn = t,
  subagent?: Subagent | null,
  status?: string,
  options?: { readonly includeDetail?: boolean },
) {
  const includeDetail = options?.includeDetail !== false;
  const listSeparator = translate("common.chat.tool.listSeparator");
  if (!item) {
    return {
      name: translate("common.chat.tool.defaultName"),
      summary: "",
      detail: undefined,
    };
  }
  if (item.commandExecution) {
    const c = item.commandExecution;
    return {
      name: translate("common.chat.tool.commandExecution"),
      summary: c.description || c.command || "",
      detail: includeDetail ? c.output : undefined,
      meta:
        c.exitCode === undefined
          ? undefined
          : translate("common.chat.tool.exitCode", { code: c.exitCode }),
    };
  }
  if (item.fileRead) {
    return {
      name: translate("common.chat.tool.fileRead"),
      summary: shortPath(item.fileRead.path),
      detail: includeDetail ? item.fileRead.text : undefined,
    };
  }
  if (item.fileChange) {
    return {
      name: translate("common.chat.tool.fileChange"),
      summary: item.fileChange.edits
        ?.map((e) => shortPath(e.path))
        .filter(Boolean)
        .join(listSeparator),
      detail: includeDetail
        ? item.fileChange.edits
            ?.map(
              (e) => e.diff || [e.oldText, e.newText].filter(Boolean).join("\n→\n"),
            )
            .join("\n")
        : undefined,
    };
  }
  if (item.fileSearch) {
    return {
      name: translate("common.chat.tool.fileSearch"),
      summary: item.fileSearch.query || item.fileSearch.glob || shortPath(item.fileSearch.path),
      detail: includeDetail ? (item.fileSearch.text || item.fileSearch.files?.join("\n")) : undefined,
    };
  }
  if (item.webFetch) {
    return {
      name: translate("common.chat.tool.webFetch"),
      summary: summarizeDomain(item.webFetch.url) || item.webFetch.url || "",
      detail: includeDetail ? item.webFetch.text : undefined,
    };
  }
  if (item.webSearch) {
    return {
      name: translate("common.chat.tool.webSearch"),
      summary: item.webSearch.queries?.join(listSeparator) || "",
      detail: includeDetail ? (item.webSearch.text || item.webSearch.results) : undefined,
    };
  }
  if (item.mcpToolCall) {
    const presentation = presentMcpToolCall(item.mcpToolCall, translate);
    return {
      name: presentation.title,
      summary: presentation.summary,
      detail: includeDetail
        ? { input: item.mcpToolCall.input, output: item.mcpToolCall.text || item.mcpToolCall.output }
        : undefined,
    };
  }
  if (item.otherTool) {
    const progress = subagent ? subagentProgressText(status, subagent) : undefined;
    return {
      name: item.otherTool.name || translate("common.chat.tool.defaultName"),
      summary: progress || subagent?.name || undefined,
      detail: includeDetail
        ? {
            input: item.otherTool.input,
            output: subagent?.result || item.otherTool.text || item.otherTool.output,
          }
        : undefined,
    };
  }
  if (item.subagentCall) {
    const progress = subagentProgressText(status, subagent);
    return {
      name:
        item.subagentCall.description ||
        subagent?.name ||
        item.subagentCall.name ||
        translate("common.chat.tool.subagentCall"),
      summary: progress || item.subagentCall.name || "",
      detail: includeDetail ? (subagent?.result || item.subagentCall.prompt) : undefined,
    };
  }
  if (item.todoList) {
    const steps = item.todoList.steps ?? [];
    const done = steps.filter((s) => s.status === "TODO_STATUS_COMPLETED").length;
    return {
      name: translate("common.chat.tool.todoList"),
      summary: steps.length > 0 ? `${done}/${steps.length}` : "",
      detail: includeDetail ? item.todoList : undefined,
    };
  }
  if (item.imageGeneration) {
    const cleanPrompt = item.imageGeneration.prompt
      ? stripMarkdownForPlainText(item.imageGeneration.prompt, { stripFencedCode: false })
      : "";
    return {
      name: translate("common.chat.tool.imageGeneration"),
      summary: cleanPrompt.slice(0, 60),
      detail: includeDetail ? item.imageGeneration : undefined,
    };
  }
  if (item.skillUse) {
    return {
      name: translate("common.chat.tool.skillUse"),
      summary: item.skillUse.name || "",
      detail: includeDetail ? item.skillUse : undefined,
    };
  }
  return {
    name: translate("common.chat.tool.defaultName"),
    summary: "",
    detail: includeDetail ? (item.interactionCall ?? item) : undefined,
  };
}

function ToolKindIcon({ item }: { item?: Item | null }) {
  if (item?.commandExecution) return <TerminalLinedIcon size={14} aria-hidden />;
  if (item?.fileRead) return <FileTextIcon size={14} aria-hidden />;
  if (item?.fileChange) return <EditIcon size={14} aria-hidden />;
  if (item?.fileSearch) return <SearchIcon size={14} aria-hidden />;
  if (item?.webFetch || item?.webSearch) return <WebIcon size={14} aria-hidden />;
  if (item?.subagentCall) return <AgentNavigationIcon size={14} aria-hidden />;
  if (item?.todoList) return <TaskIcon size={14} aria-hidden />;
  if (item?.imageGeneration) return <ImageGenerateIcon size={14} aria-hidden />;
  if (item?.mcpToolCall) return <ConnectorLinedIcon size={14} aria-hidden />;
  if (item?.interactionCall) return <AskLinedIcon size={14} aria-hidden />;
  return <ToolsIcon size={14} aria-hidden />;
}

export function WorkLogKindIcon({
  kind,
  size = 15,
}: {
  kind: WorkLogIconKind;
  size?: number;
}) {
  switch (kind) {
    case "search":
      return <SearchIcon size={size} aria-hidden />;
    case "file-read":
      return <FileTextIcon size={size} aria-hidden />;
    case "file-edit":
      return <EditIcon size={size} aria-hidden />;
    case "command":
      return <TerminalLinedIcon size={size} aria-hidden />;
    case "web":
      return <WebIcon size={size} aria-hidden />;
    case "subagent":
      return <AgentNavigationIcon size={size} aria-hidden />;
    case "connector":
      return <ConnectorLinedIcon size={size} aria-hidden />;
    case "thinking":
      return <ThinkingIcon size={size} aria-hidden />;
    default:
      return <ToolsIcon size={size} aria-hidden />;
  }
}

export function isGroupableToolMessage(
  m: DokodTranscriptMessage,
  options?: { includeSubagent?: boolean },
): boolean {
  if (m.kind !== "tool_call") return false;
  const item = m.agentItem?.item;
  if (item?.interactionCall) return false;
  if (item?.subagentCall && !options?.includeSubagent) return false;
  return true;
}

export { isActiveChatAvatarActivity } from "./conversation";

export interface RunningActivitySummary {
  readonly hasActiveTool: boolean;
  readonly hasFinishedTool: boolean;
  readonly replySkipped?: boolean;
  /** The running tool is `assistant_reply_skip`, which only closes the Run. */
  readonly skippingReply?: boolean;
  readonly label?: string;
  readonly fallbackLabel?: string;
  readonly activity?: ChatAvatarActivity;
}

function classifyRunningToolActivity(m: DokodTranscriptMessage): ChatAvatarActivity {
  const item = m.agentItem?.item;
  if (!item) return "working";
  if (item.subagentCall) return "orchestrating";
  if (item.commandExecution) return "executing";
  if (item.fileRead || item.fileSearch || item.webSearch || item.webFetch) {
    return "searching";
  }
  if (item.fileChange) return "editing";
  if (item.imageGeneration) return "creating";
  if (item.todoList) return "planning";
  if (item.interactionCall) return "waiting";
  if (item.skillUse) return "orchestrating";
  if (item.mcpToolCall) {
    return presentMcpToolCall(item.mcpToolCall).avatarActivity;
  }
  if (item.otherTool) {
    const name = item.otherTool.name ?? "";
    const normalized = name.toLowerCase().replace(/[^a-z0-9]+/gu, "");
    if (normalized.startsWith("browser")) return "browsing";
    if (
      normalized === "websearch" ||
      normalized === "webfetch" ||
      normalized === "read" ||
      normalized === "grep" ||
      normalized === "glob"
    ) {
      return "searching";
    }
    if (normalized === "write" || normalized === "edit") return "editing";
    if (
      normalized === "bash" ||
      normalized === "shell" ||
      normalized === "command"
    ) {
      return "executing";
    }
    if (normalized === "task" || normalized === "agent") return "orchestrating";
  }
  return "working";
}

export function describeRunningActivity(
  messages: readonly DokodTranscriptMessage[],
  activeRunId: string | undefined,
  translateCopy: DokodTranslateFn,
  /**
   * `assistantVoice`: the messages are the personal assistant's own, not an Agent's.
   * `runSettled`: `assistant_reply_skip` finished every input of the Run.
   */
  options?: {
    reasoningLabel?: string;
    assistantVoice?: boolean;
    runSettled?: boolean;
  },
): RunningActivitySummary {
  const assistantVoice = options?.assistantVoice ?? false;
  const translate = assistantVoice ? assistantProgressTranslate(translateCopy) : translateCopy;
  if (!activeRunId) return { hasActiveTool: false, hasFinishedTool: false };

  let latestCommentaryAfterTool: string | undefined;
  let sawSettledTool = false;
  // A completed `assistant_reply_skip` closes the Run; it is not work to show.
  let hasFinishedTool = false;
  let hasNonDelegationFinishedTool = false;
  let hasRunningReasoningAfterTool = false;
  let hasUserMessageAfterTool = false;
  let latestToolWasCompletedReplySkip = false;

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.runId !== activeRunId) continue;
    if (m.kind === "tool_call") {
      if (isRunningActivityStatus(m.status)) {
        return {
          hasActiveTool: true,
          hasFinishedTool,
          ...(isReplySkipToolCall(m.agentItem?.item) ? { skippingReply: true } : {}),
          label: describeRunningToolCall(m, translate, true, assistantVoice),
          activity: classifyRunningToolActivity(m),
        };
      }
      if (!sawSettledTool) {
        latestToolWasCompletedReplySkip =
          !hasUserMessageAfterTool &&
          m.status === "completed" &&
          isReplySkipToolCall(m.agentItem?.item);
      }
      sawSettledTool = true;
      if (m.status === "completed" && isReplySkipToolCall(m.agentItem?.item)) continue;
      hasFinishedTool = true;
      if (!isTaskDelegationToolCall(m.agentItem?.item)) {
        hasNonDelegationFinishedTool = true;
      }
      continue;
    }
    if (!m.child && isCompactionMessage(m)) {
      if (isRunningActivityStatus(m.status)) {
        return {
          hasActiveTool: true,
          hasFinishedTool,
          label: translate("common.chat.messages.contextCompacting"),
          activity: "thinking",
        };
      }
      sawSettledTool = true;
      hasFinishedTool = true;
      hasNonDelegationFinishedTool = true;
      continue;
    }
    if (
      !sawSettledTool &&
      m.role === "user" &&
      !m.child &&
      m.status !== "canceled" &&
      m.status !== "failed"
    ) {
      hasUserMessageAfterTool = true;
      continue;
    }
    if (
      !sawSettledTool &&
      !latestCommentaryAfterTool &&
      !hasRunningReasoningAfterTool &&
      m.role === "assistant" &&
      m.kind === "text" &&
      !m.child &&
      m.semantics?.userVisibleAssistantResponse === false &&
      m.status !== "failed" &&
      m.status !== "canceled" &&
      m.status !== "interrupted"
    ) {
      const label = summarizeCommentaryActivity(conversationMessageText(m));
      if (label) latestCommentaryAfterTool = label;
      continue;
    }
    if (
      !sawSettledTool &&
      m.kind === "reasoning" &&
      isRunningActivityStatus(m.status)
    ) {
      hasRunningReasoningAfterTool = true;
    }
  }

  // Once a skip has finished the whole Run, text and reasoning after it only close it.
  if (latestToolWasCompletedReplySkip && options?.runSettled) {
    return { hasActiveTool: false, hasFinishedTool: false, replySkipped: true };
  }
  if (latestCommentaryAfterTool) {
    return {
      hasActiveTool: false,
      hasFinishedTool,
      label: latestCommentaryAfterTool,
      activity: "responding",
    };
  }
  if (hasRunningReasoningAfterTool) {
    return {
      hasActiveTool: false,
      hasFinishedTool,
      label:
        options?.reasoningLabel || translate("common.chat.tool.progress.thinking"),
      activity: "thinking",
    };
  }
  if (latestToolWasCompletedReplySkip) {
    return {
      hasActiveTool: false,
      hasFinishedTool: false,
      replySkipped: true,
    };
  }
  if (hasFinishedTool) {
    return {
      hasActiveTool: false,
      hasFinishedTool: true,
      fallbackLabel: hasNonDelegationFinishedTool
        ? translate("common.chat.tool.progress.synthesizing")
        : translate("common.chat.tool.progress.preparingReply"),
      activity: "responding",
    };
  }
  return { hasActiveTool: false, hasFinishedTool: false };
}

function describeRunningToolCall(
  m: DokodTranscriptMessage,
  translate: DokodTranslateFn,
  allowUnknown = true,
  assistantVoice = false,
): string | undefined {
  const item = m.agentItem?.item;
  const subagent = m.agentItem?.subagent;
  if (item?.subagentCall || subagent) {
    const name = compactTarget(item?.subagentCall?.name || subagent?.name || item?.otherTool?.name, 32);
    return (
      subagent?.progress?.trim() ||
      (name
        ? translate("common.chat.tool.progress.delegatingTaskNamed", { name })
        : translate("common.chat.tool.progress.delegatingTask"))
    );
  }
  if (item?.commandExecution) {
    return describeCommandProgress(
      item.commandExecution.command,
      item.commandExecution.description,
      translate,
    );
  }
  if (item?.fileRead) {
    const file = baseNameTarget(item.fileRead.path);
    return file
      ? translate("common.chat.tool.progress.readingFileNamed", { file })
      : translate("common.chat.tool.progress.readingFiles");
  }
  if (item?.fileChange) {
    const firstPath = item.fileChange.edits?.[0]?.path ?? "";
    return describeFileWriteProgress(firstPath, translate);
  }
  if (item?.fileSearch) {
    const query = compactTarget(item.fileSearch.query || item.fileSearch.glob, 32);
    return query
      ? translate("common.chat.tool.progress.searchingFilesFor", { query })
      : translate("common.chat.tool.progress.searchingFiles");
  }
  if (item?.webSearch) {
    const query = compactTarget(item.webSearch.queries?.[0], 32);
    return query
      ? translate("common.chat.tool.progress.searchingWebFor", { query })
      : translate("common.chat.tool.progress.searchingWeb");
  }
  if (item?.webFetch) {
    const site = summarizeDomain(item.webFetch.url);
    return site
      ? translate("common.chat.tool.progress.readingSite", { site })
      : translate("common.chat.tool.progress.readingWeb");
  }
  if (item?.imageGeneration) {
    return translate("common.chat.tool.progress.generatingImage");
  }
  if (item?.skillUse) {
    const name = compactTarget(item.skillUse.name, 32);
    return name
      ? translate("common.chat.tool.progress.usingSkillNamed", { name })
      : translate("common.chat.tool.progress.usingSkill");
  }
  if (item?.todoList) {
    return translate("common.chat.tool.progress.updatingPlan");
  }
  if (item?.interactionCall) {
    return translate("common.chat.tool.progress.waitingApproval");
  }
  if (item?.mcpToolCall) {
    return presentMcpToolCall(item.mcpToolCall, translate, assistantVoice).runningLabel;
  }
  if (item?.otherTool) {
    return describeRunningOtherTool(
      item.otherTool.name ?? "",
      item.otherTool.input ?? undefined,
      translate,
      allowUnknown,
    );
  }
  return allowUnknown ? translate("common.chat.tool.progress.runningTool") : undefined;
}

export function describeTaskPeekToolAction(
  message: DokodTranscriptMessage,
  translate: DokodTranslateFn,
): string | undefined {
  const item = message.agentItem?.item;
  if (!item || item.todoList || item.interactionCall) return undefined;
  if (item.mcpToolCall) {
    const invocation = resolveMcpInvocation(item.mcpToolCall);
    if (invocation.kind === "dokod-search" ||
      (invocation.kind === "dokod-builtin" &&
        (!invocation.spec || invocation.tool === "thread_queue_read" || invocation.spec.avatarActivity === "waiting")) ||
      (invocation.kind === "external-mcp" && !invocation.connectorName)) {
      return undefined;
    }
  }
  return describeRunningToolCall(message, translate, false);
}

function summarizeCommentaryActivity(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  for (const line of raw.split(/\r?\n/u)) {
    const cleaned = stripMarkdownForPlainText(line, { stripFencedCode: false });
    if (cleaned) return cleaned;
  }
  return undefined;
}

function stringField(
  input: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = input?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function compactTarget(value: string | undefined, maxChars: number): string | undefined {
  const normalized = value?.replace(/\s+/gu, " ").trim();
  if (!normalized) return undefined;
  const chars = Array.from(normalized);
  return chars.length <= maxChars
    ? normalized
    : `${chars.slice(0, maxChars - 1).join("").replace(/[\s.]+$/u, "")}…`;
}

function baseNameTarget(path: string | undefined): string | undefined {
  const trimmed = path?.trim();
  if (!trimmed) return undefined;
  const leaf = trimmed.replace(/[\\/]+$/u, "").split(/[\\/]/u).pop();
  return compactTarget(leaf, 36);
}

const OPAQUE_SHELL_RUNNERS = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "fish",
  "pwsh",
  "powershell",
  "cmd",
]);

const SLEEP_UNIT_SECONDS: Readonly<Record<string, number>> = {
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
};

function normalizeCommandDescription(
  description: string | undefined,
): string | undefined {
  const firstLine = description
    ?.split(/\r?\n/u)
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .find(Boolean);
  return firstLine || undefined;
}

function stripLeadingEnvAssignments(segment: string): string {
  return segment.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)+/u, "").trim();
}

function isSleepSegment(segment: string): boolean {
  const head = segment.split(/\s+/u)[0]?.split("/").pop();
  return head === "sleep";
}

function parseSleepSeconds(segment: string): number | undefined {
  const tokens = segment.split(/\s+/u).filter(Boolean);
  if (tokens[0]?.split("/").pop() !== "sleep") return undefined;
  const commentIdx = tokens.findIndex(
    (token, idx) => idx > 0 && token.startsWith("#"),
  );
  let args = commentIdx >= 0 ? tokens.slice(1, commentIdx) : tokens.slice(1);
  if (args[0] === "--") args = args.slice(1);
  if (args.length === 0) return undefined;

  let total = 0;
  for (const rawArg of args) {
    const arg =
      (rawArg.startsWith('"') && rawArg.endsWith('"')) ||
      (rawArg.startsWith("'") && rawArg.endsWith("'"))
        ? rawArg.slice(1, -1)
        : rawArg;
    const match = /^(?:(\d+(?:\.\d+)?|\.\d+))([smhd])?$/u.exec(arg);
    if (!match) return undefined;
    const value = Number(match[1]);
    const multiplier = match[2] ? SLEEP_UNIT_SECONDS[match[2]] : 1;
    if (!Number.isFinite(value) || multiplier === undefined) return undefined;
    total += value * multiplier;
  }

  if (!Number.isFinite(total)) return undefined;
  const rounded = Number(total.toFixed(6));
  if (
    !Number.isFinite(rounded) ||
    (total > 0 && rounded === 0) ||
    String(rounded).includes("e")
  ) {
    return undefined;
  }
  return rounded;
}

function summarizeCommandSegment(segment: string): string | undefined {
  if (!segment || segment.includes("<<")) return undefined;
  const tokens = segment.split(/\s+/u).filter(Boolean);
  const head = tokens[0]?.split("/").pop();
  if (!head || OPAQUE_SHELL_RUNNERS.has(head.toLowerCase())) return undefined;
  const second = tokens[1];
  if (second && (second === "-c" || second === "-e" || second === "-lc")) {
    return undefined;
  }
  const summary =
    second &&
    !second.startsWith("-") &&
    !second.includes("'") &&
    !second.includes('"')
      ? `${head} ${second.split("/").pop() || second}`
      : head;
  return compactTarget(summary, 32);
}

function describeCommandProgress(
  command: string | undefined,
  description: string | undefined,
  translate: DokodTranslateFn,
): string {
  const normalizedDescription = normalizeCommandDescription(description);
  if (normalizedDescription) {
    return normalizedDescription;
  }

  const lines = command
    ?.split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && !line.startsWith("#"));
  if (!lines || lines.length === 0) {
    return translate("common.chat.tool.progress.runningCommand");
  }

  let firstSleepSegment: string | undefined;
  let sleepCount = 0;

  for (const line of lines) {
    const parts = line.split(/\s*(?:\|\||&&|\||;)\s*/u);
    for (const rawPart of parts) {
      const trimmed = rawPart.trim();
      if (!trimmed || /^cd(?:\s|$)/u.test(trimmed)) continue;
      const segment = stripLeadingEnvAssignments(trimmed);
      if (!segment) continue;
      if (isSleepSegment(segment)) {
        if (!firstSleepSegment) firstSleepSegment = segment;
        sleepCount += 1;
        continue;
      }
      const target = summarizeCommandSegment(segment);
      return target
        ? translate("common.chat.tool.progress.runningCommandNamed", { command: target })
        : translate("common.chat.tool.progress.runningCommand");
    }
  }

  if (sleepCount === 1 && firstSleepSegment) {
    const seconds = parseSleepSeconds(firstSleepSegment);
    if (seconds !== undefined) {
      return translate("common.chat.tool.progress.waitingSeconds", { count: seconds });
    }
  }

  if (firstSleepSegment) {
    const target = summarizeCommandSegment(firstSleepSegment);
    return target
      ? translate("common.chat.tool.progress.runningCommandNamed", { command: target })
      : translate("common.chat.tool.progress.runningCommand");
  }

  return translate("common.chat.tool.progress.runningCommand");
}

function describeFileWriteProgress(
  path: string,
  translate: DokodTranslateFn,
): string {
  const file = baseNameTarget(path);
  const ext = fileExtensionFromPath(path);
  if (ext === "html" || ext === "htm") {
    return file
      ? translate("common.chat.tool.progress.buildingPageNamed", { file })
      : translate("common.chat.tool.progress.buildingPage");
  }
  if (
    ext === "md" ||
    ext === "markdown" ||
    ext === "docx" ||
    ext === "doc" ||
    ext === "odt" ||
    ext === "rtf" ||
    ext === "pdf"
  ) {
    return file
      ? translate("common.chat.tool.progress.writingDocumentNamed", { file })
      : translate("common.chat.tool.progress.writingDocument");
  }
  return file
    ? translate("common.chat.tool.progress.editingFileNamed", { file })
    : translate("common.chat.tool.progress.editingFiles");
}

function describeRunningOtherTool(
  name: string,
  input: Record<string, unknown> | undefined,
  translate: DokodTranslateFn,
  allowUnknown = true,
): string | undefined {
  const normalized = name.toLowerCase().replace(/[^a-z0-9]+/gu, "");
  switch (normalized) {
    case "websearch": {
      const query = compactTarget(stringField(input, "query"), 32);
      return query
        ? translate("common.chat.tool.progress.searchingWebFor", { query })
        : translate("common.chat.tool.progress.searchingWeb");
    }
    case "webfetch": {
      const site = summarizeDomain(stringField(input, "url"));
      return site
        ? translate("common.chat.tool.progress.readingSite", { site })
        : translate("common.chat.tool.progress.readingWeb");
    }
    case "read": {
      const file = baseNameTarget(
        stringField(input, "file_path") ?? stringField(input, "path"),
      );
      return file
        ? translate("common.chat.tool.progress.readingFileNamed", { file })
        : translate("common.chat.tool.progress.readingFiles");
    }
    case "write":
    case "edit": {
      const path =
        stringField(input, "file_path") ?? stringField(input, "path") ?? "";
      return describeFileWriteProgress(path, translate);
    }
    case "grep":
    case "glob": {
      const query = compactTarget(
        stringField(input, "pattern") ?? stringField(input, "query"),
        32,
      );
      return query
        ? translate("common.chat.tool.progress.searchingFilesFor", { query })
        : translate("common.chat.tool.progress.searchingFiles");
    }
    case "bash":
    case "shell":
    case "command": {
      return describeCommandProgress(
        stringField(input, "command"),
        stringField(input, "description") ?? stringField(input, "toolSummary"),
        translate,
      );
    }
    case "task":
    case "agent":
      return translate("common.chat.tool.progress.delegatingTask");
    default: {
      if (normalized.startsWith("browser")) {
        return translate("common.chat.tool.progress.usingBrowser");
      }
      if (!allowUnknown) return undefined;
      const displayName = humanizeIdentifier(name);
      const lowerDisplay = displayName.toLowerCase();
      if (displayName && lowerDisplay !== "tool" && lowerDisplay !== "tool call") {
        return translate("common.chat.tool.progress.usingToolNamed", {
          name: displayName,
        });
      }
      return translate("common.chat.tool.progress.runningTool");
    }
  }
}

function TodoListBody({ steps, explanation }: { steps: readonly TodoStep[]; explanation?: string }) {
  return (
    <div className="chat-tool-section">
      {explanation && <p className="chat-tool-note">{explanation}</p>}
      <ul className="chat-tool-todos">
        {steps.map((step, i) => {
          const completed = step.status === "TODO_STATUS_COMPLETED";
          const inProgress = step.status === "TODO_STATUS_IN_PROGRESS";
          return (
            <li
              key={`${step.text ?? ""}:${i}`}
              className="chat-tool-todo"
              data-status={completed ? "completed" : inProgress ? "in-progress" : "pending"}
            >
              <span className="chat-tool-todo__icon" aria-hidden>
                {completed ? (
                  <SuccessLinedIcon size={14} />
                ) : inProgress ? (
                  <Spinner size={12} />
                ) : (
                  <TodoLinedIcon size={14} />
                )}
              </span>
              <span>{step.text ? stripMarkdownForPlainText(step.text, { stripFencedCode: false }) || step.text : ""}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FileChangeBody({ edits }: { edits: readonly FileEdit[] }) {
  const { t: tr } = useDokodI18n();
  const opLabel = (op?: FileEdit["operation"]) => {
    if (op === "FILE_OPERATION_ADD") return tr("common.chat.tool.fileOpAdd");
    if (op === "FILE_OPERATION_DELETE") return tr("common.chat.tool.fileOpDelete");
    if (op === "FILE_OPERATION_MODIFY") return tr("common.chat.tool.fileOpModify");
    return null;
  };
  return (
    <div className="chat-tool-edits">
      {edits.map((edit, idx) => {
        const { diff, added, removed } = buildEditDiff(edit);
        const op = opLabel(edit.operation);
        return (
          <div key={`${edit.path ?? ""}:${idx}`} className="chat-tool-edit">
            <div className="chat-tool-edit__header">
              <OverflowTooltip label={edit.path}>
                <span className="chat-tool-edit__path">
                  {edit.path || shortPath(edit.oldPath)}
                </span>
              </OverflowTooltip>
              <span className="chat-tool-edit__meta">
                {op && <span className="chat-tool-badge">{op}</span>}
                {added > 0 && <span className="chat-tool-diff-add">+<RollingNumber value={added} /></span>}
                {removed > 0 && <span className="chat-tool-diff-del">-<RollingNumber value={removed} /></span>}
              </span>
            </div>
            {diff && (
              <pre className="chat-tool-code">
                <HighlightedCode className="language-diff">{diff}</HighlightedCode>
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SubagentBody({
  call,
  subagent,
  status,
  onLinkClick,
}: {
  call: NonNullable<Item["subagentCall"]>;
  subagent?: Subagent | null;
  status: string;
  onLinkClick?: (href: string) => void;
}) {
  const { t: tr } = useDokodI18n();
  const progress = subagentProgressText(status, subagent);
  const rawModel = subagent?.model || call.model;
  const model = rawModel ? fullModelLabel(rawModel, rawModel) : "";
  return (
    <div className="chat-tool-section">
      {(model || call.name || progress) && (
        <div className="chat-tool-chips">
          {call.name && <span className="chat-tool-badge">{call.name}</span>}
          {model && <ModelLabel className="chat-tool-badge" label={model} />}
          {progress && <span className="chat-tool-progress">{progress}</span>}
        </div>
      )}
      {subagent?.failure && (
        <p role="alert" className="chat-tool-error">
          {subagentFailureMessage(subagent.failure.class, tr)}
        </p>
      )}
      {call.prompt && (
        <div className="chat-tool-block">
          <small className="chat-tool-label">{tr("common.chat.tool.promptLabel")}</small>
          <AgentMessageMarkdown content={call.prompt} onLinkClick={onLinkClick} />
        </div>
      )}
      {subagent?.result && (
        <div className="chat-tool-block">
          <small className="chat-tool-label">{tr("common.chat.tool.resultLabel")}</small>
          <AgentMessageMarkdown content={subagent.result} onLinkClick={onLinkClick} />
        </div>
      )}
    </div>
  );
}

/** A command or its output, with a button that copies all of it once all of it is here. */
function CopyableToolText({
  className,
  text,
  complete,
  children,
}: {
  className: string;
  text: string;
  complete: boolean;
  children: ReactNode;
}) {
  const { t: tr } = useDokodI18n();
  const { copied, copy } = useCopyFeedback();
  const label = tr(copied ? "common.actions.copied" : "common.actions.copy");
  return (
    <div className="chat-tool-copyable">
      <pre className={className}>{children}</pre>
      {complete ? (
        <QuickTooltip label={label} side="top">
          <BareIconButton
            size="sm"
            className="chat-tool-copyable__button"
            aria-label={label}
            onClick={() => void copy(text, { inlineSuccess: true })}
          >
            <CopyStateIcon copied={copied} idleIcon={<CopyIcon size={13} />} />
          </BareIconButton>
        </QuickTooltip>
      ) : null}
    </div>
  );
}

function ToolDetailBody({
  item,
  subagent,
  status,
  complete,
  onLinkClick,
}: {
  item?: Item | null;
  subagent?: Subagent | null;
  status: string;
  /** False while the item is the shortened version of a collapsed row. */
  complete: boolean;
  onLinkClick?: (href: string) => void;
}): ReactNode {
  const { t: tr } = useDokodI18n();
  if (!item) return null;

  if (item.commandExecution) {
    const c = item.commandExecution;
    const duration = formatDurationMs(c.durationMs);
    return (
      <div className="chat-tool-section">
        {c.command && (
          <CopyableToolText className="chat-tool-cmd" text={c.command} complete={complete}>
            $ {c.command}
          </CopyableToolText>
        )}
        {(c.cwd || c.exitCode !== undefined || duration) && (
          <div className="chat-tool-chips">
            {c.cwd && <span className="chat-tool-badge">{c.cwd}</span>}
            {c.exitCode !== undefined && (
              <span
                className="chat-tool-badge"
                data-error={c.exitCode !== 0 ? "true" : undefined}
              >
                {tr("common.chat.tool.exitCode", { code: c.exitCode })}
              </span>
            )}
            {duration && <span className="chat-tool-badge">{duration}</span>}
          </div>
        )}
        {c.output && (
          <CopyableToolText className="chat-tool-code" text={c.output} complete={complete && !isRunningActivityStatus(status)}>
            {c.output}
          </CopyableToolText>
        )}
      </div>
    );
  }

  if (item.fileChange?.edits?.length) {
    return <FileChangeBody edits={item.fileChange.edits} />;
  }

  if (item.fileRead) {
    const lang = codeLanguageFromPath(item.fileRead.path);
    return (
      <div className="chat-tool-section">
        {item.fileRead.path && (
          <div className="chat-tool-chips">
            <span className="chat-tool-badge">{item.fileRead.path}</span>
            {item.fileRead.offset && (
              <span className="chat-tool-badge">L{item.fileRead.offset}</span>
            )}
          </div>
        )}
        {item.fileRead.text && (
          <pre className="chat-tool-code">
            {lang ? (
              <HighlightedCode className={`language-${lang}`}>
                {item.fileRead.text}
              </HighlightedCode>
            ) : (
              item.fileRead.text
            )}
          </pre>
        )}
      </div>
    );
  }

  if (item.fileSearch) {
    const s = item.fileSearch;
    return (
      <div className="chat-tool-section">
        {(s.query || s.glob || s.path) && (
          <div className="chat-tool-chips">
            {s.query && <span className="chat-tool-badge">{s.query}</span>}
            {s.glob && <span className="chat-tool-badge">{s.glob}</span>}
            {s.path && <span className="chat-tool-badge">{s.path}</span>}
          </div>
        )}
        {s.files && s.files.length > 0 ? (
          <ul className="chat-tool-files">
            {s.files.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
        ) : s.text ? (
          <pre className="chat-tool-code">{s.text}</pre>
        ) : null}
      </div>
    );
  }

  if (item.todoList) {
    return (
      <TodoListBody
        steps={item.todoList.steps ?? []}
        explanation={item.todoList.explanation}
      />
    );
  }

  if (item.subagentCall) {
    return (
      <SubagentBody
        call={item.subagentCall}
        subagent={subagent}
        status={status}
        onLinkClick={onLinkClick}
      />
    );
  }

  if (item.imageGeneration) {
    const img = item.imageGeneration;
    return (
      <div className="chat-tool-section">
        {img.prompt && (
          <div className="chat-tool-block">
            <small className="chat-tool-label">{tr("common.chat.tool.promptLabel")}</small>
            <AgentMessageMarkdown content={img.prompt} onLinkClick={onLinkClick} />
          </div>
        )}
        {img.paths && img.paths.length > 0 && (
          <ul className="chat-tool-files">
            {img.paths.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (item.webSearch) {
    const ws = item.webSearch;
    return (
      <div className="chat-tool-section">
        {ws.queries && ws.queries.length > 0 && (
          <div className="chat-tool-chips">
            {ws.queries.map((q) => (
              <span key={q} className="chat-tool-badge">
                {q}
              </span>
            ))}
          </div>
        )}
        {ws.results && ws.results.length > 0 && (
          <ul className="chat-tool-links">
            {ws.results.map((r, idx) => (
              <li key={`${r.url ?? ""}:${idx}`}>
                {r.url ? (
                  <a href={r.url} target="_blank" rel="noreferrer">
                    {r.title || summarizeDomain(r.url) || r.url}
                  </a>
                ) : (
                  <span>{r.title}</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {ws.text && <pre className="chat-tool-code">{ws.text}</pre>}
      </div>
    );
  }

  if (item.webFetch) {
    return (
      <div className="chat-tool-section">
        {item.webFetch.url && (
          <a
            href={item.webFetch.url}
            target="_blank"
            rel="noreferrer"
            className="chat-link"
          >
            {item.webFetch.url}
          </a>
        )}
        {item.webFetch.text && <pre className="chat-tool-code">{item.webFetch.text}</pre>}
      </div>
    );
  }

  if (item.skillUse) {
    const sk = item.skillUse;
    return (
      <div className="chat-tool-section">
        <div className="chat-tool-chips">
          {sk.name && <span className="chat-tool-badge">{sk.name}</span>}
          {sk.args && <span className="chat-tool-badge">{sk.args}</span>}
        </div>
        {sk.text && <pre className="chat-tool-code">{sk.text}</pre>}
      </div>
    );
  }

  if (item.mcpToolCall || item.otherTool) {
    const call = item.mcpToolCall ?? item.otherTool;
    const output = call?.text || call?.output;
    const images = call?.images ?? [];
    const subagentProgress = subagent ? subagentProgressText(status, subagent) : undefined;
    const rawSubagentModel = subagent?.model;
    const subagentModel = rawSubagentModel
      ? fullModelLabel(rawSubagentModel, rawSubagentModel)
      : "";
    return (
      <div className="chat-tool-section">
        {subagent && (subagent.name || subagentModel || subagentProgress) && (
          <div className="chat-tool-chips">
            {subagent.name && <span className="chat-tool-badge">{subagent.name}</span>}
            {subagentModel && <ModelLabel className="chat-tool-badge" label={subagentModel} />}
            {subagentProgress && <span className="chat-tool-progress">{subagentProgress}</span>}
          </div>
        )}
        {subagent?.failure && (
          <p role="alert" className="chat-tool-error">
            {subagentFailureMessage(subagent.failure.class, tr)}
          </p>
        )}
        {call?.input != null && (
          <div className="chat-tool-block">
            <small className="chat-tool-label">{tr("common.chat.tool.inputLabel")}</small>
            <pre className="chat-tool-code">
              {typeof call.input === "string"
                ? call.input
                : JSON.stringify(call.input, null, 2)}
            </pre>
          </div>
        )}
        {subagent?.result && (
          <div className="chat-tool-block">
            <small className="chat-tool-label">{tr("common.chat.tool.resultLabel")}</small>
            <AgentMessageMarkdown content={subagent.result} onLinkClick={onLinkClick} />
          </div>
        )}
        {output != null && (
          <div className="chat-tool-block">
            <small className="chat-tool-label">{tr("common.chat.tool.outputLabel")}</small>
            <pre className="chat-tool-code">
              {typeof output === "string" ? output : JSON.stringify(output, null, 2)}
            </pre>
          </div>
        )}
        {images.length > 0 && (
          <div className="chat-tool-block">
            <small className="chat-tool-label">{tr("common.chat.tool.imagesLabel")}</small>
            <ToolOutputImages images={images} />
          </div>
        )}
      </div>
    );
  }

  if (item.interactionCall) {
    return (
      <pre className="chat-tool-code">
        {JSON.stringify(item.interactionCall, null, 2)}
      </pre>
    );
  }
  return null;
}

function formatImageMimeLabel(mimeType?: string): string {
  if (!mimeType) return "IMAGE";
  const slash = mimeType.indexOf("/");
  const subtype = (slash >= 0 ? mimeType.slice(slash + 1) : mimeType)
    .split(";", 1)[0]
    ?.trim()
    .toUpperCase();
  return subtype || "IMAGE";
}

function ToolOutputImages({ images }: { images: readonly ToolOutputImage[] }) {
  return (
    <div className="chat-tool-images">
      {images.map((image, index) => (
        <ToolOutputImageCard
          key={image.attachmentId || `${image.mimeType ?? "image"}-${image.sizeBytes ?? "0"}-${index}`}
          image={image}
          index={index}
        />
      ))}
    </div>
  );
}

const TOOL_IMAGE_MAX_WIDTH_PX = 226;
const TOOL_IMAGE_MAX_HEIGHT_PX = 160;
const TOOL_IMAGE_SKELETON_FALLBACK_HEIGHT_PX = 128;

function buildToolImageThumbStyle(
  metrics: { width: number; height: number } | null,
): CSSProperties | undefined {
  if (!metrics || metrics.width <= 0 || metrics.height <= 0) return undefined;
  const scale = Math.min(
    1,
    TOOL_IMAGE_MAX_WIDTH_PX / metrics.width,
    TOOL_IMAGE_MAX_HEIGHT_PX / metrics.height,
  );
  return {
    width: `${Math.max(1, Math.round(metrics.width * scale))}px`,
    aspectRatio: `${metrics.width} / ${metrics.height}`,
  };
}

function ToolOutputImageCard({
  image,
  index,
}: {
  image: ToolOutputImage;
  index: number;
}) {
  const { t: tr } = useDokodI18n();
  const renderFooter = useContext(AgentMarkdownArtifactFooterContext);
  const artifacts = useContext(AgentMarkdownArtifactContext);
  const media = useContext(AgentMarkdownMediaPreviewContext);
  const attachmentId = image.attachmentId?.trim() ?? "";
  const scopeId = artifacts?.scopeId ?? "dokod";
  const artifactKey = `${scopeId}:${attachmentId}`;
  const mimeLabel = formatImageMimeLabel(image.mimeType);
  const { content, failed, attachRef, handleMediaError, retry, canLoad } =
    useArtifactMediaLoader({
      id: attachmentId || undefined,
      scope: scopeId,
      requireImage: true,
    });
  const lightboxOriginal = useLightboxOriginalPreload();
  const previewFileName =
    content?.fileName || tr("common.chat.markdown.imageFallback");
  const previewMime = content?.mimeType || image.mimeType || "image/*";
  const previewButtonRef = usePreviewMediaRef(
    media,
    media && attachmentId && canLoad && !failed && content
      ? {
          kind: "artifact",
          artifactId: attachmentId,
          scopeId,
          url: content.url,
          fileName: previewFileName,
          mimeType: previewMime,
        }
      : null,
  );

  const fileFooter = attachmentId && canLoad ? renderFooter?.({
    artifactId: attachmentId,
    fileName: previewFileName,
    mimeType: previewMime,
    sizeBytes: content?.sizeBytes || image.sizeBytes,
    deferMetadata: true,
  }) : null;
  const footerSlot = <Fragment key="file-actions">{fileFooter}</Fragment>;
  const showMetaSpinner = useDelayedLoading(!content, 120);

  if (!attachmentId || !canLoad) {
    return (
      <div className="chat-tool-image-meta">
        <span className="chat-tool-badge">{mimeLabel}</span>
        {!attachmentId && (
          <span className="chat-tool-image-meta__status">
            {tr("common.chat.tool.imageNotSaved")}
          </span>
        )}
      </div>
    );
  }

  if (failed) {
    return (
      <div ref={attachRef} className="chat-tool-image-card">
        <div className="chat-tool-image-meta" data-error="true" role="status">
          <span className="chat-tool-badge" data-error="true">{mimeLabel}</span>
          <span>{tr("common.chat.tool.imageLoadFailed")}</span>
          <button type="button" className="chat-tool-image-retry" onClick={retry}>
            {tr("common.actions.retry")}
          </button>
        </div>
        {footerSlot}
      </div>
    );
  }

  if (!content) {
    const cachedMetrics = peekImageMetrics(undefined, artifactKey);
    const skeletonStyle: CSSProperties =
      buildToolImageThumbStyle(cachedMetrics) ?? {
        width: `${TOOL_IMAGE_MAX_WIDTH_PX}px`,
        aspectRatio: `${TOOL_IMAGE_MAX_WIDTH_PX} / ${TOOL_IMAGE_SKELETON_FALLBACK_HEIGHT_PX}`,
      };
    return (
      <div ref={attachRef} className="chat-tool-image-card" data-loading="true">
        <div
          className="chat-tool-image-skeleton"
          style={skeletonStyle}
          role="status"
          aria-label={tr("common.chat.markdown.previewLoading")}
        >
          {showMetaSpinner ? <Spinner size={14} aria-hidden /> : null}
        </div>
        <div className="chat-tool-image-caption">
          <span className="chat-tool-badge">{mimeLabel}</span>
        </div>
        {footerSlot}
      </div>
    );
  }

  const displayUrl = content.previewUrl ?? content.url;
  const fileName = content.fileName || `tool-output-${index + 1}`;
  const effectiveMime = content.mimeType || image.mimeType || "image/png";
  const active = Boolean(
    media?.isImageActive?.({
      kind: "artifact",
      artifactId: attachmentId,
      scopeId,
      url: content.url,
      fileName,
      mimeType: effectiveMime,
    }),
  );
  const warmImageOpen = (priority: "high" | "intent" = "intent") => {
    artifacts?.preloadPreview?.("lightbox");
    const targetUrl = content.previewUrl ?? content.url;
    if (targetUrl) {
      void preloadChatImageUrl(targetUrl, {
        artifactKey,
        priority,
      });
    }
  };
  const thumbMetrics =
    peekImageMetrics(displayUrl, artifactKey) ??
    (content.width && content.height && content.width > 0 && content.height > 0
      ? { width: content.width, height: content.height }
      : null);
  const thumbStyle = buildToolImageThumbStyle(thumbMetrics);
  const imgEl = (
    <img
      className="chat-tool-image-thumb"
      decoding="async"
      src={displayUrl}
      alt={fileName}
      width={thumbMetrics?.width}
      height={thumbMetrics?.height}
      style={thumbStyle}
      referrerPolicy="no-referrer"
      onLoad={(event) => {
        const el = event.currentTarget;
        const nextMetrics =
          el.naturalWidth > 0 && el.naturalHeight > 0
            ? { width: el.naturalWidth, height: el.naturalHeight }
            : null;
        markImageDecoded(displayUrl, nextMetrics, artifactKey);
      }}
      onError={() => {
        evictDecodedImage(displayUrl);
        handleMediaError();
      }}
    />
  );

  return (
    <div ref={attachRef} className="chat-tool-image-card" data-active={active ? "true" : undefined}>
      {media ? (
        <QuickTooltip label={fileName}>
          <button
            ref={previewButtonRef}
            type="button"
            className="chat-tool-image-button"
            aria-label={tr("common.chat.tool.imagePreviewAria", { name: fileName })}
            onPointerEnter={(e) => {
              if (e.pointerType !== "mouse") return;
              warmImageOpen("intent");
              lightboxOriginal.hover({
                ...content,
                sizeBytes: content.sizeBytes || image.sizeBytes,
              });
            }}
            onPointerLeave={lightboxOriginal.leave}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse" && e.button !== 0) return;
              warmImageOpen("high");
            }}
            onFocus={() => warmImageOpen("intent")}
            onClick={(e) => {
              lightboxOriginal.open();
              media.openImage({
                kind: "artifact",
                artifactId: attachmentId,
                scopeId,
                url: content.url,
                fileName,
                mimeType: effectiveMime,
                opener: e.currentTarget,
              });
            }}
          >
            {imgEl}
          </button>
        </QuickTooltip>
      ) : (
        imgEl
      )}
      <div className="chat-tool-image-caption">
        <span className="chat-tool-badge">{mimeLabel}</span>
      </div>
      {footerSlot}
    </div>
  );
}

export const ToolResult = memo(function ToolResult({
  message: m,
  onLinkClick,
  minimal = false,
}: {
  message: DokodTranscriptMessage;
  onLinkClick?: (href: string) => void;
  minimal?: boolean;
}) {
  const { t: tr } = useDokodI18n();
  const load = useContext(AgentToolDetailsContext);
  const artifacts = useContext(AgentMarkdownArtifactContext);
  const [open, setOpen] = useChatExpandedState(`tool:${m.id}`),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [busy, setBusy] = useState(false);

  useEffect(() => {
    if (
      !open ||
      !load ||
      !m.toolDetailVersion ||
      m.toolDetailVersion === "0" ||
      m.toolDetailLoaded
    ) {
      return;
    }
    const controller = new AbortController();
    setBusy(true);
    setError("");
    void load([{ id: m.id, version: m.toolDetailVersion }], controller.signal)
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(e, tr("common.chat.tool.loadDetailsFailed")));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [open, load, m.id, m.toolDetailVersion, m.toolDetailLoaded, retry, tr]);

  const item = m.agentItem?.item;
  const subagent = m.agentItem?.subagent;
  const tool = toolDisplay(item, tr, subagent, m.status, { includeDetail: false });
  const running = isRunningActivityStatus(m.status);
  const failed = m.status === "failed";
  const declined = m.status === "declined";
  const showStatus =
    declined ||
    m.status === "interrupted" ||
    m.status === "canceled" ||
    m.status === "waiting";
  const diffStats = (() => {
    if (!item?.fileChange || failed || declined) return null;
    const counts = m.agentItem?.fileEditCounts;
    if (counts && counts.length > 0) {
      let added = 0;
      let removed = 0;
      for (const c of counts) {
        added += c.additions ?? 0;
        removed += c.deletions ?? 0;
      }
      if (added > 0 || removed > 0) return { added, removed };
    }
    let added = 0;
    let removed = 0;
    for (const edit of item.fileChange.edits ?? []) {
      const stats = countEditDiffLines(edit);
      added += stats.added;
      removed += stats.removed;
    }
    return added > 0 || removed > 0 ? { added, removed } : null;
  })();
  const statusLabels: Record<string, string> = {
    completed: tr("common.chat.tool.status.completed"),
    running: tr("common.chat.tool.status.running"),
    working: tr("common.chat.tool.status.running"),
    failed: tr("common.chat.tool.status.failed"),
    declined: tr("common.chat.tool.status.declined"),
    interrupted: tr("common.chat.tool.status.interrupted"),
    canceled: tr("common.chat.tool.status.canceled"),
    waiting: tr("common.chat.tool.status.waiting"),
  };

  const warmToolImages = (priority: "high" | "intent" = "intent") => {
    if (open || !artifacts?.resolveContent) return;
    const toolImages = item?.mcpToolCall?.images;
    if (!toolImages?.length) return;
    const scopeId = artifacts.scopeId;
    for (const img of toolImages) {
      const id = img.attachmentId?.trim();
      if (!id) continue;
      const peeked = artifacts.peekContent?.({ artifactId: id, scopeId });
      if (peeked) {
        const target = peeked.previewUrl ?? peeked.url;
        if (target) {
          void preloadChatImageUrl(target, {
            artifactKey: `${scopeId}:${id}`,
            priority,
          });
        }
        continue;
      }
      void artifacts
        .resolveContent({
          artifactId: id,
          scopeId,
          signal: AbortSignal.timeout(10_000),
        })
        .then((resolved) => {
          const target = resolved.previewUrl ?? resolved.url;
          if (target) {
            void preloadChatImageUrl(target, {
              artifactKey: `${scopeId}:${id}`,
              priority,
            });
          }
        })
        .catch(() => {});
    }
  };

  return (
    <details
      className={minimal ? "chat-tool chat-tool--minimal" : "chat-tool"}
      data-tool-status={running ? "running" : m.status}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary
        data-agent-transcript-scroll-away-intent
        onClick={(event) => playUiSound("tick", { event })}
        onPointerEnter={() => warmToolImages("intent")}
        onPointerDown={(e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          warmToolImages("high");
        }}
        onFocus={() => warmToolImages("intent")}
      >
        <span
          className="chat-tool__icon"
          role={failed ? "img" : undefined}
          aria-label={failed ? statusLabels.failed : undefined}
        >
          {running ? (
            <Spinner size={14} />
          ) : declined ? (
            <FailedLinedIcon size={15} aria-hidden />
          ) : (
            <ToolKindIcon item={item} />
          )}
        </span>
        <strong className="chat-tool__name">{tool.name}</strong>
        {tool.summary && (
          <span className="chat-tool__summary">
            {item?.todoList ? <RollingText text={tool.summary} /> : tool.summary}
          </span>
        )}
        {diffStats && (
          <span className="chat-tool__diff-stats">
            {diffStats.added > 0 && (
              <span className="chat-tool-diff-add">+<RollingNumber value={diffStats.added} /></span>
            )}
            {diffStats.removed > 0 && (
              <span className="chat-tool-diff-del">-<RollingNumber value={diffStats.removed} /></span>
            )}
          </span>
        )}
        {showStatus && (
          <small className="chat-tool__status">
            {statusLabels[m.status] ?? m.status}
          </small>
        )}
        <ArrowRightIcon size={12} aria-hidden className="chat-tool__chevron" />
      </summary>
      {open && (
        <div className="chat-tool__body">
          {item?.error && (
            <p role="alert" className="chat-tool-error">
              {item.error}
            </p>
          )}
          {!m.toolDetailLoaded && busy && !error && (
            <small className="chat-tool-loading">
              {tr("common.chat.tool.loadingDetails")}
            </small>
          )}
          {error && (
            <p role="alert" className="chat-tool-error">
              {error}{" "}
              <button type="button" onClick={() => setRetry((n) => n + 1)}>
                {tr("common.actions.retry")}
              </button>
            </p>
          )}
          <ToolDetailBody
            item={item}
            subagent={subagent}
            status={m.status}
            complete={
              m.toolDetailLoaded || !m.toolDetailVersion || m.toolDetailVersion === "0"
            }
            onLinkClick={onLinkClick}
          />
        </div>
      )}
    </details>
  );
});

export const ToolGroupReasoningItem = memo(function ToolGroupReasoningItem({
  message: m,
  thinkingLabel,
  onLinkClick,
  minimal = false,
}: {
  message: DokodTranscriptMessage;
  thinkingLabel: string;
  onLinkClick?: (href: string) => void;
  minimal?: boolean;
}) {
  const [open, setOpen] = useChatExpandedState(`reasoning:${m.id}`);
  return (
    <div data-chat-message={m.id}>
      <details
        className={minimal ? "chat-reasoning chat-reasoning--minimal" : "chat-reasoning"}
        open={open}
        onToggle={(e) => setOpen(e.currentTarget.open)}
      >
        <summary
          data-agent-transcript-scroll-away-intent
          onClick={(event) => playUiSound("tick", { event })}
        >
          {minimal ? (
            <>
              <span className="chat-worklog-row__icon">
                <ThinkingIcon size={14} aria-hidden />
              </span>
              <span className="chat-worklog-row__label">{thinkingLabel}</span>
              <ArrowRightIcon size={12} aria-hidden className="chat-tool__chevron" />
            </>
          ) : (
            <>
              {thinkingLabel}
              <ArrowRightIcon size={12} aria-hidden />
            </>
          )}
        </summary>
        {open && (
          <div className="chat-reasoning__body">
            <ChatMessageScopeContext.Provider value={m.id}>
              <AgentMessageMarkdown
                content={
                  m.textBody?.text ??
                  m.agentItem?.item?.reasoning?.text ??
                  m.agentItem?.text ??
                  ""
                }
                onLinkClick={onLinkClick}
              />
            </ChatMessageScopeContext.Provider>
          </div>
        )}
      </details>
    </div>
  );
});

export const ToolGroup = memo(function ToolGroup({
  groupKey,
  messages,
  toolCallsLabel,
  thinkingLabel,
  onLinkClick,
  minimal = false,
  timestamp,
}: {
  groupKey?: string;
  messages: readonly DokodTranscriptMessage[];
  toolCallsLabel: (count: number) => string;
  thinkingLabel: string;
  onLinkClick?: (href: string) => void;
  minimal?: boolean;
  timestamp?: string;
}) {
  const { t: tr } = useDokodI18n();
  const expansionKey = `tool-group:${groupKey || messages[0]?.id || ""}`;
  const [open, setOpen] = useChatExpandedState(expansionKey);
  const semantic = useMemo(
    () => (minimal ? summarizeWorkGroup(messages, tr) : null),
    [messages, minimal, tr],
  );
  let toolCount = 0;
  let running = false;

  for (const m of messages) {
    if (isRunningActivityStatus(m.status)) running = true;
    if (m.kind === "tool_call") toolCount += 1;
  }

  if (minimal && semantic) {
    const failed = !running && semantic.hasFailure;
    return (
      <div
        className="chat-worklog-group"
        data-tool-status={
          running ? "running" : failed ? "failed" : "completed"
        }
        data-expanded={open ? "true" : undefined}
      >
        <button
          type="button"
          className="chat-worklog-row"
          aria-expanded={open}
          data-agent-transcript-scroll-away-intent
          onClick={() => setOpen((prev) => !prev)}
        >
          <span
            className="chat-worklog-row__icon"
            role={failed ? "img" : undefined}
            aria-label={failed ? tr("common.chat.tool.groupLatestFailed") : undefined}
          >
            {running ? (
              <Spinner size={14} />
            ) : (
              <WorkLogKindIcon kind={semantic.iconKind} size={15} />
            )}
          </span>
          <span className="chat-worklog-row__label">{semantic.summary}</span>
          {timestamp ? (
            <time className="chat-worklog-row__time">{timestamp}</time>
          ) : null}
        </button>
        {open && (
          <div className="chat-worklog-group__list" role="region">
            {messages.map((m) =>
              m.kind === "reasoning" ? (
                <ToolGroupReasoningItem
                  key={m.id}
                  message={m}
                  thinkingLabel={thinkingLabel}
                  onLinkClick={onLinkClick}
                  minimal
                />
              ) : (
                <div key={m.id} data-chat-message={m.id}>
                  <ToolResult message={m} onLinkClick={onLinkClick} minimal />
                </div>
              ),
            )}
          </div>
        )}
      </div>
    );
  }

  const label = toolCallsLabel(toolCount);

  return (
    <details
      className="chat-tool chat-tool-group"
      data-tool-status={running ? "running" : "completed"}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary
        data-agent-transcript-scroll-away-intent
        onClick={(event) => playUiSound("tick", { event })}
      >
        <span className="chat-tool__icon">
          {running ? <Spinner size={14} /> : <ToolsIcon size={14} aria-hidden />}
        </span>
        <strong className="chat-tool__name">
          <RollingText text={label} />
        </strong>
        <ArrowRightIcon size={12} aria-hidden className="chat-tool__chevron" />
      </summary>
      {open && (
        <div className="chat-tool-group__items">
          {messages.map((m) =>
            m.kind === "reasoning" ? (
              <ToolGroupReasoningItem
                key={m.id}
                message={m}
                thinkingLabel={thinkingLabel}
                onLinkClick={onLinkClick}
              />
            ) : (
              <div key={m.id} data-chat-message={m.id}>
                <ChatMessageScopeContext.Provider value={m.id}>
                  <ToolResult message={m} onLinkClick={onLinkClick} />
                </ChatMessageScopeContext.Provider>
              </div>
            ),
          )}
        </div>
      )}
    </details>
  );
});
