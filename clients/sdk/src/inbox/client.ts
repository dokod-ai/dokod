import type { DokodTransport } from "../transport/client.js";
import { decodeImagePreview } from "../resources/image-preview.js";
import { decodeMediaMetadata } from "../resources/media-metadata.js";
import type {
  InboxArchiveBatchInput,
  InboxAssetContentURL,
  InboxBatchResolveNotesInput,
  InboxItem,
  InboxListPage,
  InboxMarkReadInput,
  InboxNoteInput,
  InboxListQuery,
  InboxPullRequestCommit,
  InboxPullRequestDetail,
  InboxPullRequestFile,
  InboxPullRequestFilesPage,
  InboxPullRequestMergeInput,
  InboxRefreshMode,
  InboxResolvedMessageNote,
  InboxRevertPullRequestReply,
  InboxRefreshResult,
  InboxSaveMessageInput,
  InboxUpdateInput,
  InboxSettings,
  InboxSettingsInput,
} from "./models.js";

type InboxItemResponse = Omit<InboxItem, "unread" | "group"> & {
  unread?: boolean;
  group?: Omit<NonNullable<InboxItem["group"]>, "members"> & { members?: readonly InboxItemResponse[] };
};
type PullRequestCommitResponse = Partial<InboxPullRequestCommit>;
type PullRequestDetailResponse =
  Pick<InboxPullRequestDetail, "pullRequest"> &
  Partial<Omit<InboxPullRequestDetail, "item" | "pullRequest" | "commits">> &
  { item?: InboxItemResponse; commits?: readonly PullRequestCommitResponse[] };
type PullRequestFileResponse = Pick<InboxPullRequestFile, "path" | "status"> & Partial<InboxPullRequestFile>;
type PullRequestFilesResponse = { files?: PullRequestFileResponse[]; hasMore?: boolean };

function decodeItem({ group, ...item }: InboxItemResponse): InboxItem {
  return {
    ...item,
    unread: item.unread === true,
    ...(group ? { group: { ...group, members: group.members?.map(decodeItem) } } : {}),
  };
}

function decodePullRequestDetail(raw: PullRequestDetailResponse): InboxPullRequestDetail {
  return {
    ...(raw.item ? { item: decodeItem(raw.item) } : {}),
    pullRequest: raw.pullRequest,
    body: raw.body ?? "",
    mergeable: raw.mergeable ?? "unknown",
    reviewDecision: raw.reviewDecision ?? "",
    checks: raw.checks ?? [],
    activity: raw.activity ?? [],
    commits: (raw.commits ?? []).map((commit) => ({
      sha: commit.sha ?? "",
      messageHeadline: commit.messageHeadline ?? "",
      ...(commit.authorLogin ? { authorLogin: commit.authorLogin } : {}),
      ...(commit.authorName ? { authorName: commit.authorName } : {}),
      committedAt: commit.committedAt ?? "",
      ...(commit.url ? { url: commit.url } : {}),
    })),
    headSha: raw.headSha ?? "",
    viewerCanMerge: raw.viewerCanMerge ?? false,
    viewerCanClose: raw.viewerCanClose === true,
    viewerCanRevert: raw.viewerCanRevert === true,
    allowedMergeMethods: raw.allowedMergeMethods ?? [],
    mergeStateStatus: raw.mergeStateStatus ?? "",
    autoMergeAllowed: raw.autoMergeAllowed === true,
    ...(raw.autoMergeRequest?.mergeMethod
      ? {
          autoMergeRequest: {
            mergeMethod: raw.autoMergeRequest.mergeMethod,
            enabledAt: raw.autoMergeRequest.enabledAt ?? "",
            ...(raw.autoMergeRequest.enabledBy ? { enabledBy: raw.autoMergeRequest.enabledBy } : {}),
          },
        }
      : {}),
  };
}

function decodePullRequestFiles(raw: PullRequestFilesResponse): InboxPullRequestFilesPage {
  return {
    files: (raw.files ?? []).map((file) => ({
      ...file,
      additions: file.additions ?? 0,
      deletions: file.deletions ?? 0,
    })),
    hasMore: raw.hasMore ?? false,
  };
}

export function createInboxClient(transport: DokodTransport<"inbox">) {
  const { api } = transport;
  return {
    getSettings: (signal: AbortSignal): Promise<InboxSettings> =>
      api.getInboxSettings<InboxSettings>(signal),
    saveSettings: (input: InboxSettingsInput, signal: AbortSignal): Promise<InboxSettings> =>
      api.saveInboxSettings<InboxSettings>(signal, { body: input }),
    list: async (query: InboxListQuery, signal: AbortSignal): Promise<InboxListPage> => {
      const raw = await api.listInboxItems<Omit<InboxListPage, "items"> & { items?: InboxItemResponse[] }>(signal, {
        query: {
          section: query.section,
          state: query.state || undefined,
          pageSize: query.pageSize,
          cursor: query.cursor || undefined,
          pinnedOnly: query.pinnedOnly || undefined,
        },
      });
      return {
        items: raw.items?.map(decodeItem) ?? [],
        nextCursor: raw.nextCursor ?? "",
        connectors: raw.connectors ?? [],
      };
    },
    get: (itemId: string, signal: AbortSignal): Promise<InboxItem> =>
      api.getInboxItem<InboxItemResponse>(signal, { path: { itemId } }).then(decodeItem),
    getPullRequest: (
      itemId: string,
      signal: AbortSignal,
      refresh = false,
    ): Promise<InboxPullRequestDetail> =>
      api.getInboxPullRequest<PullRequestDetailResponse>(signal, {
        path: { itemId },
        query: { refresh: refresh || undefined },
      }).then(decodePullRequestDetail),
    closePullRequest: (itemId: string, signal: AbortSignal): Promise<InboxPullRequestDetail> =>
      api.closeInboxPullRequest<PullRequestDetailResponse>(signal, {
        path: { itemId },
        body: {},
      }).then(decodePullRequestDetail),
    revertPullRequest: (itemId: string, signal: AbortSignal): Promise<InboxRevertPullRequestReply> =>
      api.revertInboxPullRequest<InboxRevertPullRequestReply>(signal, { path: { itemId }, body: {} }),
    mergePullRequest: (
      itemId: string,
      input: InboxPullRequestMergeInput,
      signal: AbortSignal,
    ): Promise<InboxPullRequestDetail> =>
      api.mergeInboxPullRequest<PullRequestDetailResponse>(signal, {
        path: { itemId },
        body: input,
      }).then(decodePullRequestDetail),
    disablePullRequestAutoMerge: (
      itemId: string,
      signal: AbortSignal,
    ): Promise<InboxPullRequestDetail> =>
      api.disableInboxPullRequestAutoMerge<PullRequestDetailResponse>(signal, {
        path: { itemId },
        body: {},
      }).then(decodePullRequestDetail),
    listPullRequestFiles: (
      itemId: string,
      page: number,
      signal: AbortSignal,
    ): Promise<InboxPullRequestFilesPage> =>
      api.listInboxPullRequestFiles<PullRequestFilesResponse>(signal, {
        path: { itemId },
        query: { page },
      }).then(decodePullRequestFiles),
    getPullRequestByRef: (
      repository: string,
      number: number,
      signal: AbortSignal,
      refresh = false,
    ): Promise<InboxPullRequestDetail> =>
      api.getInboxPullRequestByRef<PullRequestDetailResponse>(signal, {
        path: { number },
        query: { repository, refresh: refresh || undefined },
      }).then(decodePullRequestDetail),
    closePullRequestByRef: (repository: string, number: number, signal: AbortSignal): Promise<InboxPullRequestDetail> =>
      api.closeInboxPullRequestByRef<PullRequestDetailResponse>(signal, {
        path: { number },
        body: { repository },
      }).then(decodePullRequestDetail),
    revertPullRequestByRef: (repository: string, number: number, signal: AbortSignal): Promise<InboxRevertPullRequestReply> =>
      api.revertInboxPullRequestByRef<InboxRevertPullRequestReply>(signal, {
        path: { number },
        body: { repository },
      }),
    mergePullRequestByRef: (
      repository: string,
      number: number,
      input: InboxPullRequestMergeInput,
      signal: AbortSignal,
    ): Promise<InboxPullRequestDetail> =>
      api.mergeInboxPullRequestByRef<PullRequestDetailResponse>(signal, {
        path: { number },
        body: { repository, ...input },
      }).then(decodePullRequestDetail),
    disablePullRequestAutoMergeByRef: (
      repository: string,
      number: number,
      signal: AbortSignal,
    ): Promise<InboxPullRequestDetail> =>
      api.disableInboxPullRequestAutoMergeByRef<PullRequestDetailResponse>(signal, {
        path: { number },
        body: { repository },
      }).then(decodePullRequestDetail),
    listPullRequestFilesByRef: (
      repository: string,
      number: number,
      page: number,
      signal: AbortSignal,
    ): Promise<InboxPullRequestFilesPage> =>
      api.listInboxPullRequestFilesByRef<PullRequestFilesResponse>(signal, {
        path: { number },
        query: { repository, page },
      }).then(decodePullRequestFiles),
    createNote: (input: InboxNoteInput, signal: AbortSignal): Promise<InboxItem> =>
      api.createInboxNote<InboxItemResponse>(signal, { body: input }).then(decodeItem),
    saveMessage: (input: InboxSaveMessageInput, signal: AbortSignal): Promise<InboxItem> =>
      api.saveMessageToInbox<InboxItemResponse>(signal, { body: input }).then(decodeItem),
    batchResolveNotes: async (
      input: InboxBatchResolveNotesInput,
      signal: AbortSignal,
    ): Promise<readonly InboxResolvedMessageNote[]> => {
      if (input.messageIds.length === 0) return [];
      const raw = await api.batchResolveInboxNotes(signal, {
        body: { threadId: input.threadId, messageIds: [...input.messageIds] },
        readOnly: true,
      });
      return (raw.notes ?? []).map((note) => ({
        messageId: note.messageId ?? "",
        itemId: note.itemId ?? "",
      })).filter((note) => note.messageId && note.itemId);
    },
    update: (itemId: string, input: InboxUpdateInput, signal: AbortSignal): Promise<InboxItem> =>
      api.updateInboxItem<InboxItemResponse>(signal, { path: { itemId }, body: input }).then(decodeItem),
    archive: (itemId: string, signal: AbortSignal, groupKey?: string): Promise<InboxItem> =>
      api.archiveInboxItem<InboxItemResponse>(signal, { path: { itemId }, body: { groupKey } }).then(decodeItem),
    markRead: async (input: InboxMarkReadInput, signal: AbortSignal): Promise<{ markedCount: number }> => {
      const raw = await api.markInboxItemsRead(signal, { body: input });
      return { markedCount: raw.markedCount ?? 0 };
    },
    archiveBatch: async (input: InboxArchiveBatchInput, signal: AbortSignal): Promise<{ archivedCount: number }> => {
      const raw = await api.archiveInboxItems(signal, { body: input });
      return { archivedCount: raw.archivedCount ?? 0 };
    },
    refresh: async (mode: InboxRefreshMode, signal: AbortSignal): Promise<InboxRefreshResult> => {
      const raw = await api.refreshInbox<InboxRefreshResult>(signal, { body: { mode } });
      return { throttled: raw.throttled === true };
    },
    assetContentURL: async (
      itemId: string,
      assetId: string,
      mode: "inline" | "download",
      signal: AbortSignal,
    ): Promise<InboxAssetContentURL> => {
      const raw = await api.getInboxAssetContentURL(signal, {
        path: { itemId, assetId },
        query: { mode },
      });
      const preview = decodeImagePreview(raw.preview);
      const media = decodeMediaMetadata(raw);
      return {
        url: raw.url ?? "",
        expiresAt: raw.expiresAt ?? "",
        ...(preview ? { preview } : {}),
        ...media,
      };
    },
  };
}

export type InboxClient = ReturnType<typeof createInboxClient>;
