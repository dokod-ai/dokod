import type { TaskPullRequest, TaskPullRequestState } from "../agent/models.js";
import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import type { Schemas } from "../transport/http.generated.js";

export type OutputSearchKind =
  | "pull_request"
  | "web_preview"
  | "published_file"
  | "drive_file";

export type OutputSearchPublishedFileKind = "deliverable" | "normal";
export type OutputSearchOutputKindFilter = "all" | OutputSearchPublishedFileKind;

export interface OutputSearchWebPreview {
  url: string;
  port: number;
  computerId: string;
  screenshotAttachmentId?: string;
}

export interface OutputSearchPublishedFile {
  attachmentId: string;
  screenshotAttachmentId?: string;
  mimeType: string;
  sizeBytes?: string;
  workspacePath?: string;
  outputKind?: OutputSearchPublishedFileKind;
}

export interface OutputSearchDriveFile {
  itemId: string;
  path: string;
  contentType: string;
  sizeBytes?: string;
  contentSourceType: string;
}

export interface OutputSearchItem {
  id: string;
  kind: OutputSearchKind;
  title: string;
  timestampMs: number;
  threadId?: string;
  threadOrigin?: string;
  taskTitle?: string;
  runId?: string;
  pullRequest?: TaskPullRequest;
  webPreview?: OutputSearchWebPreview;
  publishedFile?: OutputSearchPublishedFile;
  driveFile?: OutputSearchDriveFile;
}

export interface OutputSearchResult {
  items: OutputSearchItem[];
  nextCursor?: string;
}

export interface OutputSearchOptions {
  limit?: number;
  cursor?: string;
  outputKind?: OutputSearchOutputKindFilter;
}

export type SearchSourceKind = "workspace" | "repository" | "connector" | "channel";

export interface SearchWorkspaceSource {
  readonly workspaceId: string;
  readonly kind: "host" | "cloud" | "local";
  readonly platform: string;
  readonly defaultDirectory: string;
  readonly cpuCount: number;
  readonly memoryMib: number;
  readonly diskMib: number;
}

export interface SearchRepositorySource {
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly workspaceStatus: string;
  readonly repoRoot: string;
  readonly originUrl: string;
  readonly branch: string;
  readonly headOid: string;
  readonly branchAdditions: number;
  readonly branchDeletions: number;
  readonly observedAtMs: number;
}

export interface SearchConnectorSource {
  readonly key: string;
  readonly authorizationKind: string;
  readonly accountLabel: string;
  readonly connectedAccounts: number;
  readonly scopeCount: number;
  readonly description: string;
}

export interface SearchChannelSource {
  readonly channel: string;
  readonly brand: string;
  readonly connectionId: string;
  readonly displayName: string;
  readonly bound: boolean;
}

export interface SearchSourceItem {
  readonly id: string;
  readonly kind: SearchSourceKind;
  readonly name: string;
  readonly status: string;
  readonly live: boolean;
  readonly workspace?: SearchWorkspaceSource;
  readonly repository?: SearchRepositorySource;
  readonly connector?: SearchConnectorSource;
  readonly channel?: SearchChannelSource;
}

export interface SearchSourcesResult {
  readonly items: readonly SearchSourceItem[];
  readonly total: number;
  readonly nextCursor?: string;
}

export interface SearchSourcesOptions {
  readonly limit?: number;
  readonly cursor?: string;
}

const invalid = () => new DokodClientError("Invalid search results", 200, "INVALID_RESPONSE", true);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number => {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};
const count = (value: unknown) => {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

function decodeOutputKind(raw: Schemas["dokod.v1.SearchOutputItem"]["kind"]): OutputSearchKind | null {
  switch (raw) {
    case "SEARCH_OUTPUT_KIND_PULL_REQUEST":
      return "pull_request";
    case "SEARCH_OUTPUT_KIND_WEB_PREVIEW":
      return "web_preview";
    case "SEARCH_OUTPUT_KIND_PUBLISHED_FILE":
      return "published_file";
    case "SEARCH_OUTPUT_KIND_DRIVE_FILE":
      return "drive_file";
    default:
      return null;
  }
}

function decodePullRequestState(raw: Schemas["dokod.v1.TaskPullRequest"]["state"]): TaskPullRequestState | null {
  switch (raw) {
    case "TASK_PULL_REQUEST_STATE_OPEN":
    case "TASK_PULL_REQUEST_STATE_CLOSED":
    case "TASK_PULL_REQUEST_STATE_MERGED":
      return raw;
    default:
      return null;
  }
}

function decodePullRequest(raw: Schemas["dokod.v1.TaskPullRequest"] | null | undefined): TaskPullRequest | undefined {
  if (!raw) return undefined;
  const state = decodePullRequestState(raw.state);
  const repository = text(raw.repository);
  const number = count(raw.number);
  const url = text(raw.url);
  if (!state || !repository || !number || !url) throw invalid();
  const additions = count(raw.additions);
  const deletions = count(raw.deletions);
  const checkedAt = text(raw.checkedAt);
  return {
    repository,
    number,
    url,
    title: text(raw.title),
    state,
    ...(raw.draft ? { draft: true } : {}),
    ...(additions > 0 ? { additions } : {}),
    ...(deletions > 0 ? { deletions } : {}),
    ...(checkedAt ? { checkedAt } : {}),
    linkedAt: text(raw.linkedAt),
  };
}

function decodeOutputItem(raw: Schemas["dokod.v1.SearchOutputItem"]): OutputSearchItem {
  const id = text(raw.id);
  const kind = decodeOutputKind(raw.kind);
  if (!id || !kind) throw invalid();
  const threadId = text(raw.threadId);
  const threadOrigin = text(raw.threadOrigin);
  const taskTitle = text(raw.taskTitle);
  const runId = text(raw.runId);
  const base: OutputSearchItem = {
    id,
    kind,
    title: text(raw.title),
    timestampMs: num(raw.timestampUnixMs),
    ...(threadId ? { threadId } : {}),
    ...(threadOrigin ? { threadOrigin } : {}),
    ...(taskTitle ? { taskTitle } : {}),
    ...(runId ? { runId } : {}),
  };
  if (kind === "pull_request") {
    const pullRequest = decodePullRequest(raw.pullRequest);
    if (!pullRequest) throw invalid();
    return { ...base, pullRequest };
  }
  if (kind === "web_preview") {
    const wp = raw.webPreview;
    if (!wp || !text(wp.url)) throw invalid();
    const screenshotAttachmentId = text(wp.screenshotAttachmentId);
    return {
      ...base,
      webPreview: {
        url: text(wp.url),
        port: count(wp.port),
        computerId: text(wp.computerId),
        ...(screenshotAttachmentId ? { screenshotAttachmentId } : {}),
      },
    };
  }
  if (kind === "published_file") {
    const pf = raw.publishedFile;
    if (!pf || !text(pf.attachmentId)) throw invalid();
    const screenshotAttachmentId = text(pf.screenshotAttachmentId);
    const sizeBytes = text(pf.sizeBytes);
    const workspacePath = text(pf.workspacePath);
    const outputKind =
      pf.outputKind === "deliverable" || pf.outputKind === "normal"
        ? pf.outputKind
        : undefined;
    return {
      ...base,
      publishedFile: {
        attachmentId: text(pf.attachmentId),
        ...(screenshotAttachmentId ? { screenshotAttachmentId } : {}),
        mimeType: text(pf.mimeType),
        ...(sizeBytes && sizeBytes !== "0" ? { sizeBytes } : {}),
        ...(workspacePath ? { workspacePath } : {}),
        ...(outputKind ? { outputKind } : {}),
      },
    };
  }
  const df = raw.driveFile;
  if (!df || !text(df.itemId)) throw invalid();
  const sizeBytes = text(df.sizeBytes);
  return {
    ...base,
    driveFile: {
      itemId: text(df.itemId),
      path: text(df.path),
      contentType: text(df.contentType),
      ...(sizeBytes && sizeBytes !== "0" ? { sizeBytes } : {}),
      contentSourceType: text(df.contentSourceType),
    },
  };
}

function isSourceKind(value: unknown): value is SearchSourceKind {
  return value === "workspace" || value === "repository" || value === "connector" || value === "channel";
}

function workspaceKind(value: unknown): "host" | "cloud" | "local" {
  if (value === "host" || value === "local") return value;
  return "cloud";
}

function parseSourceItem(raw: Schemas["dokod.v1.SearchSourceItem"]): SearchSourceItem {
  const id = text(raw.id);
  if (!id || !isSourceKind(raw.kind)) throw invalid();
  const base = {
    id,
    kind: raw.kind,
    name: text(raw.name),
    status: text(raw.status),
    live: raw.live === true,
  };
  if (raw.kind === "workspace" && raw.workspace) {
    return {
      ...base,
      workspace: {
        workspaceId: text(raw.workspace.workspaceId),
        kind: workspaceKind(raw.workspace.kind),
        platform: text(raw.workspace.platform),
        defaultDirectory: text(raw.workspace.defaultDirectory),
        cpuCount: num(raw.workspace.cpuCount),
        memoryMib: num(raw.workspace.memoryMib),
        diskMib: num(raw.workspace.diskMib),
      },
    };
  }
  if (raw.kind === "repository" && raw.repository) {
    return {
      ...base,
      repository: {
        workspaceId: text(raw.repository.workspaceId),
        workspaceName: text(raw.repository.workspaceName),
        workspaceStatus: text(raw.repository.workspaceStatus),
        repoRoot: text(raw.repository.repoRoot),
        originUrl: text(raw.repository.originUrl),
        branch: text(raw.repository.branch),
        headOid: text(raw.repository.headOid),
        branchAdditions: num(raw.repository.branchAdditions),
        branchDeletions: num(raw.repository.branchDeletions),
        observedAtMs: num(raw.repository.observedAtUnixMs),
      },
    };
  }
  if (raw.kind === "connector" && raw.connector) {
    return {
      ...base,
      connector: {
        key: text(raw.connector.key),
        authorizationKind: text(raw.connector.authorizationKind),
        accountLabel: text(raw.connector.accountLabel),
        connectedAccounts: num(raw.connector.connectedAccounts),
        scopeCount: num(raw.connector.scopeCount),
        description: text(raw.connector.description),
      },
    };
  }
  if (raw.kind === "channel" && raw.channel) {
    return {
      ...base,
      channel: {
        channel: text(raw.channel.channel),
        brand: text(raw.channel.brand),
        connectionId: text(raw.channel.connectionId),
        displayName: text(raw.channel.displayName),
        bound: raw.channel.bound === true,
      },
    };
  }
  return base;
}

export function createSearchClient({ api }: DokodTransport<"search">) {
  return {
    /** Read-only: searches the caller's own outputs across PRs, web previews, published files, and Drive files. */
    async outputs(query: string, signal: AbortSignal, options: OutputSearchOptions = {}): Promise<OutputSearchResult> {
      const data = await api.searchOutputs(signal, {
        query: {
          q: query || undefined,
          limit: options.limit,
          cursor: options.cursor || undefined,
          outputKind: options.outputKind || undefined,
        },
        timeoutMs: 8_000,
      });
      if (!data || (data.items != null && !Array.isArray(data.items))) throw invalid();
      const nextCursor = text(data.nextCursor);
      return {
        items: (data.items ?? []).map(decodeOutputItem),
        ...(nextCursor ? { nextCursor } : {}),
      };
    },

    /**
     * Read-only global Sources search across Workspaces, observed Git
     * repositories, Connectors (connected & disconnected), and IM Channels
     * (bound & unbound). Reads dokod DB metadata only; never wakes a sandbox.
     */
    async sources(
      query: string,
      signal: AbortSignal,
      options: SearchSourcesOptions = {},
    ): Promise<SearchSourcesResult> {
      const q = query.trim();
      const data = await api.searchSources(signal, {
        query: {
          ...(q ? { q } : {}),
          ...(options.limit !== undefined ? { limit: options.limit } : {}),
          ...(options.cursor ? { cursor: options.cursor } : {}),
        },
        timeoutMs: 8_000,
      });
      if (!data || (data.items != null && !Array.isArray(data.items))) throw invalid();
      const items = (data.items ?? []).map(parseSourceItem);
      const nextCursor = text(data.nextCursor);
      return {
        items,
        total: num(data.total) || items.length,
        ...(nextCursor ? { nextCursor } : {}),
      };
    },
  };
}

export type SearchClient = ReturnType<typeof createSearchClient>;
