import type { DokodTranslateFn } from "../../i18n";
import {
  conversationMessageText,
  isCompactionMessage,
  isRunningActivityStatus,
  type DokodTranscriptMessage,
} from "./conversation";
import { stripMarkdownForPlainText } from "./textPreview";
import {
  isOwnMcpServer,
  presentMcpToolCall,
  type WorkLogActionBucket as ActionBucket,
} from "./toolPresentation";

export { isOwnMcpServer };

export type WorkLogIconKind =
  | "search"
  | "file-read"
  | "file-edit"
  | "command"
  | "web"
  | "subagent"
  | "connector"
  | "thinking"
  | "tool";

function stringField(
  input: Record<string, unknown> | undefined,
  keys: readonly string[],
): string | undefined {
  if (!input) return undefined;
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function classifyToolMessage(m: DokodTranscriptMessage): {
  bucket: ActionBucket;
  connector?: string;
  files: string[];
} {
  const item = m.agentItem?.item;
  if (!item) return { bucket: "other", files: [] };

  if (item.fileRead) {
    return {
      bucket: "read",
      files: item.fileRead.path?.trim() ? [item.fileRead.path.trim()] : [],
    };
  }
  if (item.fileChange) {
    const files = (item.fileChange.edits ?? [])
      .map((edit) => edit.path?.trim() ?? "")
      .filter(Boolean);
    return { bucket: "edit", files };
  }
  if (item.commandExecution) {
    return { bucket: "command", files: [] };
  }
  if (item.fileSearch) {
    return { bucket: "code-search", files: [] };
  }
  if (item.webSearch) {
    return { bucket: "web-search", files: [] };
  }
  if (item.webFetch) {
    return { bucket: "web-fetch", files: [] };
  }
  if (item.subagentCall) {
    return { bucket: "subagent", files: [] };
  }
  if (item.mcpToolCall) {
    const presentation = presentMcpToolCall(item.mcpToolCall);
    return {
      bucket: presentation.workLogBucket,
      connector: presentation.connectorName,
      files: [],
    };
  }
  if (item.otherTool) {
    const rawName = (item.otherTool.name ?? "").trim();
    const input = item.otherTool.input ?? undefined;
    const normalized = rawName.toLowerCase().replace(/[^a-z0-9]+/gu, "");
    if (normalized === "read" || normalized === "readfile" || normalized === "viewfile") {
      const file = stringField(input, ["path", "file_path", "filePath", "Path"]);
      return { bucket: "read", files: file ? [file] : [] };
    }
    if (
      normalized === "edit" ||
      normalized === "write" ||
      normalized === "editfile" ||
      normalized === "writefile" ||
      normalized === "multiedit" ||
      normalized === "applypatch"
    ) {
      const file = stringField(input, ["path", "file_path", "filePath", "Path"]);
      return { bucket: "edit", files: file ? [file] : [] };
    }
    if (
      normalized === "grep" ||
      normalized === "glob" ||
      normalized === "find" ||
      normalized === "search" ||
      normalized === "codesearch" ||
      normalized === "filesearch" ||
      normalized === "ripgrep"
    ) {
      return { bucket: "code-search", files: [] };
    }
    if (normalized === "websearch" || normalized === "searchweb") {
      return { bucket: "web-search", files: [] };
    }
    if (normalized === "webfetch" || normalized === "fetchurl" || normalized === "readurl") {
      return { bucket: "web-fetch", files: [] };
    }
    if (
      normalized === "bash" ||
      normalized === "shell" ||
      normalized === "command" ||
      normalized === "runcommand"
    ) {
      return { bucket: "command", files: [] };
    }
    if (normalized.startsWith("browser") || normalized.startsWith("preview")) {
      return { bucket: "browser", files: [] };
    }
    if (normalized === "agent" || normalized === "task" || normalized === "subagent") {
      return { bucket: "subagent", files: [] };
    }
  }
  return { bucket: "other", files: [] };
}

function actionPriority(bucket: ActionBucket): number {
  switch (bucket) {
    case "edit":
    case "command":
    case "subagent":
      return 0;
    case "other":
      return 2;
    default:
      return 1;
  }
}

function iconForBucket(bucket: ActionBucket): WorkLogIconKind {
  switch (bucket) {
    case "code-search":
      return "search";
    case "read":
      return "file-read";
    case "edit":
      return "file-edit";
    case "command":
      return "command";
    case "web-search":
    case "web-fetch":
    case "browser":
      return "web";
    case "subagent":
      return "subagent";
    default:
      return "tool";
  }
}

function formatBucketLabel(
  bucket: ActionBucket,
  count: number,
  translate: DokodTranslateFn,
): string {
  switch (bucket) {
    case "read":
      return translate("common.chat.tool.groupReadFiles", { count });
    case "edit":
      return translate("common.chat.tool.groupEditedFiles", { count });
    case "command":
      return translate("common.chat.tool.groupRanCommands", { count });
    case "code-search":
      return translate("common.chat.tool.groupSearchedCode", { count });
    case "web-search":
      return translate("common.chat.tool.groupSearchedWeb", { count });
    case "web-fetch":
      return translate("common.chat.tool.groupFetchedPages", { count });
    case "browser":
      return translate("common.chat.tool.groupUsedBrowser", { count });
    case "subagent":
      return translate("common.chat.tool.groupDelegatedSubagents", { count });
    case "other":
      return translate("common.chat.tool.groupUsedTools", { count });
  }
}

function joinClauses(
  items: readonly string[],
  translate: DokodTranslateFn,
): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0]!;
  if (items.length === 2) {
    return translate("common.chat.tool.clauseAnd", {
      first: items[0]!,
      second: items[1]!,
    });
  }
  const sep = translate("common.chat.tool.listSeparator");
  return translate("common.chat.tool.clauseList", {
    items: items.slice(0, -1).join(sep),
    last: items[items.length - 1]!,
  });
}

export interface WorkGroupSummary {
  readonly summary: string;
  readonly iconKind: WorkLogIconKind;
  /** Whether the last tool call failed or was declined; earlier failures do not count. */
  readonly hasFailure: boolean;
}

/**
 * Summarizes a contiguous run of tool calls and reasoning into one concise
 * natural-language line (e.g. "已搜索代码 12 次" or "Read 4 files and changed 2 files").
 * Adapted from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.):
 * packages/client-runtime/src/work-log/presentation.ts. See NOTICE.
 */
export function summarizeWorkGroup(
  messages: readonly DokodTranscriptMessage[],
  translate: DokodTranslateFn,
): WorkGroupSummary {
  const toolMessages = messages.filter((m) => m.kind === "tool_call");
  if (toolMessages.length === 0) {
    const compactionMessages = messages.filter(isCompactionMessage);
    const hasReasoning = messages.some((m) => m.kind === "reasoning");
    if (compactionMessages.length > 0 && !hasReasoning) {
      const running = compactionMessages.some((m) =>
        isRunningActivityStatus(m.status),
      );
      return {
        summary: running
          ? translate("common.chat.messages.contextCompacting")
          : translate("common.chat.messages.contextCompacted"),
        iconKind: "thinking",
        hasFailure: compactionMessages.some((m) => m.status === "failed"),
      };
    }
    const count = messages.length;
    return {
      summary:
        count <= 1
          ? translate("common.chat.tool.groupThought")
          : translate("common.chat.tool.groupThoughtCount", { count }),
      iconKind: "thinking",
      hasFailure: false,
    };
  }

  const lastStatus = toolMessages[toolMessages.length - 1]!.status;
  const hasFailure = lastStatus === "failed" || lastStatus === "declined";
  const connectors = new Set<string>();
  let connectorEntryCount = 0;
  const buckets = new Map<
    ActionBucket,
    {
      index: number;
      count: number;
      files: Set<string>;
      entriesWithoutFiles: number;
    }
  >();

  let bucketOrder = 0;
  for (const m of toolMessages) {
    const classified = classifyToolMessage(m);
    if (classified.connector) {
      connectors.add(classified.connector);
      connectorEntryCount += 1;
      continue;
    }
    let entry = buckets.get(classified.bucket);
    if (!entry) {
      entry = {
        index: bucketOrder++,
        count: 0,
        files: new Set<string>(),
        entriesWithoutFiles: 0,
      };
      buckets.set(classified.bucket, entry);
    }
    entry.count += 1;
    if (classified.bucket === "read" || classified.bucket === "edit") {
      if (classified.files.length === 0) {
        entry.entriesWithoutFiles += 1;
      } else {
        for (const file of classified.files) entry.files.add(file);
      }
    }
  }

  const bucketItems = [...buckets.entries()].map(([bucket, info]) => {
    const effectiveCount =
      bucket === "read" || bucket === "edit"
        ? info.files.size + info.entriesWithoutFiles
        : info.count;
    return {
      bucket,
      index: info.index,
      priority: actionPriority(bucket),
      entryCount: info.count,
      label: formatBucketLabel(bucket, effectiveCount, translate),
    };
  });

  const selected = [...bucketItems]
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .slice(0, 2)
    .sort((a, b) => a.index - b.index);

  const labels: string[] = [];
  if (connectors.size > 0) {
    const sep = translate("common.chat.tool.listSeparator");
    labels.push(
      translate("common.chat.tool.groupUsedConnector", {
        name: [...connectors].join(sep),
      }),
    );
  }
  for (const item of selected) {
    labels.push(item.label);
  }

  const coveredEntries =
    connectorEntryCount + selected.reduce((sum, item) => sum + item.entryCount, 0);
  const remaining = toolMessages.length - coveredEntries;
  if (remaining > 0) {
    labels.push(
      translate("common.chat.tool.groupOtherActions", { count: remaining }),
    );
  }

  let iconKind: WorkLogIconKind = "tool";
  if (connectors.size > 0 && buckets.size === 0) {
    iconKind = "connector";
  } else if (buckets.size === 1 && connectors.size === 0) {
    iconKind = iconForBucket(selected[0]!.bucket);
  } else if (selected.length > 0 && connectors.size === 0) {
    const dominant = [...bucketItems].sort((a, b) => b.entryCount - a.entryCount)[0];
    if (dominant && dominant.entryCount >= toolMessages.length * 0.7) {
      iconKind = iconForBucket(dominant.bucket);
    }
  }

  return {
    summary: joinClauses(labels, translate),
    iconKind,
    hasFailure,
  };
}

/** Extracts a single clean plain-text line from a reasoning block for live status display. */
export function liveThoughtPreview(message: DokodTranscriptMessage): string | undefined {
  const raw = (conversationMessageText(message) ?? "").trim();
  if (!raw) return undefined;
  const headingMatch = /^\s*\*\*([^*\r\n]+)\*\*[ \t]*\r?(?:\n|$)/.exec(raw);
  const candidate = headingMatch?.[1] ?? raw;
  const cleaned = stripMarkdownForPlainText(candidate, { stripFencedCode: false });
  if (!cleaned) return undefined;
  if (headingMatch) return cleaned;
  const sentenceEnd = /[.?!]["'”’)]?(?=\s)|[。！？]["'”’）」』]?/u.exec(cleaned);
  return sentenceEnd ? cleaned.slice(0, sentenceEnd.index + sentenceEnd[0].length) : cleaned;
}
