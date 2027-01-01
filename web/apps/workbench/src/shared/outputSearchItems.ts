import type { OutputSearchItem, OutputSearchResult, TaskPullRequest } from "@dokod/sdk";

/** The glyph a linked pull request shows, matching Inbox pull request glyphs. */
export type TaskPullRequestGlyph = "open" | "draft" | "merged" | "closed";

export function taskPullRequestGlyph(pr: TaskPullRequest): TaskPullRequestGlyph {
  switch (pr.state) {
    case "TASK_PULL_REQUEST_STATE_MERGED":
      return "merged";
    case "TASK_PULL_REQUEST_STATE_CLOSED":
      return "closed";
    case "TASK_PULL_REQUEST_STATE_OPEN":
      return pr.draft ? "draft" : "open";
  }
}

export type AuxOutputKind =
  | "pull-request"
  | "image"
  | "html"
  | "file"
  | "drive"
  | "web-preview";

export interface AuxOutputItem {
  readonly id: string;
  readonly kind: AuxOutputKind;
  readonly title: string;
  readonly subtitle: string;
  readonly timestampMs: number;
  readonly prState?: TaskPullRequestGlyph;
  readonly pullRequest?: TaskPullRequest;
  /** Run ID used to locate channel replies or messages across Router conversations. */
  readonly runId?: string;
  readonly taskThreadId?: string;
  readonly taskTitle?: string;
  /** Owning Router conversation (main chat or project) when known. */
  readonly sourceConversationId?: string;
  readonly sourceConversationTitle?: string;
  readonly attachmentId?: string;
  readonly screenshotAttachmentId?: string;
  readonly mimeType?: string;
  readonly sizeBytes?: string;
  readonly driveItemId?: string;
  readonly url?: string;
  readonly renderInline?: boolean;
}

export interface OutputConversationLocateTarget {
  readonly routerConversationId?: string;
  readonly taskThreadId?: string;
  readonly runId?: string;
}

export const MAX_EMPTY_OUTPUT_DEDUP_PAGES = 2;

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico|heic|heif)$/i;
const HTML_EXT_RE = /\.(?:html?|xhtml)$/i;

function classifyArtifactKind(
  name: string,
  mimeType: string | undefined,
): "html" | "image" | "file" {
  const normalizedMime = (mimeType ?? "").trim().toLowerCase();
  if (normalizedMime === "text/html" || HTML_EXT_RE.test(name)) {
    return "html";
  }
  if (normalizedMime.startsWith("image/") || IMAGE_EXT_RE.test(name)) {
    return "image";
  }
  return "file";
}

function urlHost(raw: string): string {
  try {
    return new URL(raw).host || raw;
  } catch {
    return raw;
  }
}

function driveFolderSubtitle(path: string | undefined, name: string): string {
  if (!path) return "";
  const trimmed = path.trim();
  if (!trimmed) return "";
  return (
    trimmed.endsWith(name) ? trimmed.slice(0, -name.length) : trimmed
  ).replace(/\/+$/, "");
}

function threadProvenance(item: OutputSearchItem): Pick<
  AuxOutputItem,
  "taskThreadId" | "taskTitle" | "sourceConversationId" | "sourceConversationTitle"
> {
  const threadId = item.threadId?.trim() || undefined;
  const title = item.taskTitle?.trim() || undefined;
  if (!threadId) return {};
  if (item.threadOrigin === "router") {
    return {
      sourceConversationId: threadId,
      ...(title ? { sourceConversationTitle: title } : {}),
    };
  }
  return {
    taskThreadId: threadId,
    ...(title ? { taskTitle: title } : {}),
  };
}

/** Projects a server `GET /v1/search/outputs` hit into a normalized output item. */
export function mapOutputSearchItem(item: OutputSearchItem): AuxOutputItem {
  const provenance = threadProvenance(item);

  if (item.kind === "pull_request" && item.pullRequest) {
    const pr = item.pullRequest;
    const rawTitle = pr.title.trim() || item.title.trim();
    const prNumberLabel = `PR #${pr.number}`;
    const title =
      rawTitle && rawTitle !== prNumberLabel
        ? `${prNumberLabel} ${rawTitle}`
        : prNumberLabel;
    return {
      id: item.id,
      kind: "pull-request",
      title,
      subtitle: pr.repository.trim(),
      timestampMs: item.timestampMs,
      prState: taskPullRequestGlyph(pr),
      pullRequest: pr,
      url: pr.url,
      ...provenance,
    };
  }

  if (item.kind === "web_preview" && item.webPreview) {
    const wp = item.webPreview;
    const host = urlHost(wp.url);
    return {
      id: item.id,
      kind: "web-preview",
      title: item.title.trim() || host,
      subtitle: host,
      timestampMs: item.timestampMs,
      ...(item.runId ? { runId: item.runId } : {}),
      ...(wp.screenshotAttachmentId ? { screenshotAttachmentId: wp.screenshotAttachmentId } : {}),
      url: wp.url,
      ...provenance,
    };
  }

  if (item.kind === "published_file" && item.publishedFile) {
    const pf = item.publishedFile;
    const name = item.title.trim() || pf.attachmentId;
    const mimeType = pf.mimeType || undefined;
    const kind = classifyArtifactKind(name, mimeType);
    return {
      id: item.id,
      kind,
      title: name,
      subtitle: provenance.taskTitle || provenance.sourceConversationTitle || "",
      timestampMs: item.timestampMs,
      ...(item.runId ? { runId: item.runId } : {}),
      attachmentId: pf.attachmentId,
      ...(pf.screenshotAttachmentId ? { screenshotAttachmentId: pf.screenshotAttachmentId } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(pf.sizeBytes ? { sizeBytes: pf.sizeBytes } : {}),
      ...provenance,
    };
  }

  const df = item.driveFile;
  const name = item.title.trim() || df?.itemId || item.id;
  return {
    id: item.id,
    kind: "drive",
    title: name,
    subtitle: driveFolderSubtitle(df?.path, name),
    timestampMs: item.timestampMs,
    ...(df?.itemId ? { driveItemId: df.itemId } : {}),
    ...(df?.contentType ? { mimeType: df.contentType } : {}),
    ...(df?.sizeBytes ? { sizeBytes: df.sizeBytes } : {}),
  };
}

/** Where "Locate in conversation" leads for an output item, or `null` when it belongs to no conversation. */
export function buildOutputLocateTarget(
  item: AuxOutputItem,
): OutputConversationLocateTarget | null {
  if (item.sourceConversationId) {
    return {
      routerConversationId: item.sourceConversationId,
      ...(item.runId ? { runId: item.runId } : {}),
    };
  }
  return item.taskThreadId ? { taskThreadId: item.taskThreadId } : null;
}

export async function fetchNextDedupedOutputPage<T extends { readonly id: string }>(input: {
  readonly existingIds: Iterable<string>;
  readonly initialCursor: string;
  readonly fetchPage: (cursor: string) => Promise<OutputSearchResult>;
  readonly mapItems: (items: readonly OutputSearchItem[]) => readonly T[];
  readonly isCancelled: () => boolean;
  readonly onCursorAdvance?: (nextCursor: string) => void;
  readonly maxEmptyPages?: number;
}): Promise<{
  readonly cancelled: boolean;
  readonly added: T[];
  readonly nextCursor: string;
  readonly paused: boolean;
}> {
  const maxEmptyPages = input.maxEmptyPages ?? MAX_EMPTY_OUTPUT_DEDUP_PAGES;
  const seen = new Set(input.existingIds);
  const added: T[] = [];
  let cursor = input.initialCursor;

  for (let attempt = 0; attempt < maxEmptyPages && cursor; attempt += 1) {
    const result = await input.fetchPage(cursor);
    if (input.isCancelled()) {
      return { cancelled: true, added: [], nextCursor: cursor, paused: false };
    }
    for (const mapped of input.mapItems(result.items)) {
      if (seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      added.push(mapped);
    }
    cursor = result.nextCursor ?? "";
    input.onCursorAdvance?.(cursor);
    if (added.length > 0 || !cursor) break;
  }

  if (input.isCancelled()) {
    return { cancelled: true, added: [], nextCursor: cursor, paused: false };
  }
  return {
    cancelled: false,
    added,
    nextCursor: cursor,
    paused: added.length === 0 && Boolean(cursor),
  };
}

export interface OutputOpenPorts {
  readonly onBeforeOpen?: () => void;
  readonly openPullRequest?: (
    repository: string,
    number: number,
    externalUrl?: string,
  ) => boolean;
  readonly openDriveItem: (driveItemId: string) => void;
  readonly openAttachment: (item: AuxOutputItem) => void;
  readonly openWebPreview: (url: string) => boolean;
  readonly openExternalUrl: (url: string) => void;
  readonly locateOutput: (item: AuxOutputItem) => void;
}

/** Opens an Output item via its primary target (PR drawer, Drive viewer, HTML/attachment preview, web preview, external link, or locate fallback). */
export function openOutputSearchItem(
  item: AuxOutputItem,
  ports: OutputOpenPorts,
): void {
  if (item.kind === "pull-request") {
    const pr = item.pullRequest;
    if (pr && ports.openPullRequest?.(pr.repository, pr.number, pr.url)) {
      ports.onBeforeOpen?.();
      return;
    }
    if (item.url) {
      ports.onBeforeOpen?.();
      ports.openExternalUrl(item.url);
      return;
    }
  }
  if (item.kind === "drive" && item.driveItemId) {
    ports.onBeforeOpen?.();
    ports.openDriveItem(item.driveItemId);
    return;
  }
  if (item.attachmentId) {
    ports.onBeforeOpen?.();
    ports.openAttachment(item);
    return;
  }
  if (item.kind === "web-preview" && item.url) {
    ports.onBeforeOpen?.();
    if (ports.openWebPreview(item.url)) return;
    ports.openExternalUrl(item.url);
    return;
  }
  if (item.url) {
    ports.onBeforeOpen?.();
    ports.openExternalUrl(item.url);
    return;
  }
  ports.locateOutput(item);
}
