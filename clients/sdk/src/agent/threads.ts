import { createThreadSearchClient } from "./thread-search.js";
import type { AgentComposerOptions } from "./composer-models.js";
import {
  conversationChangesPage,
  normalizeConversationCursor,
  normalizeConversationSnapshot,
} from "./conversation-change.js";
import type { DokodTransport } from "../transport/client.js";
import type { Schemas } from "../transport/http.generated.js";
import { decodeImagePreview } from "../resources/image-preview.js";
import { decodeMediaMetadata } from "../resources/media-metadata.js";
import { DokodClientError } from "../transport/errors.js";
import type {
  BatchResolvedAttachment,
  ConversationReadOptions,
  ThreadClient,
  StopThreadResult,
} from "./threads-contract.js";

import type {
  Attachment,
  AttachmentScreenshot,
  DocumentHeight,
  ConversationMessage,
  ConversationSnapshot,
  Receipt,
  Thread,
  ThreadListPage,
  ThreadProgressPage,
  ThreadProgressCounts,
  ThreadDirectorySnapshot,
  ThreadPublishedFilePreview,
  SubTask,
} from "./models.js";

export const MAX_BATCH_RESOLVE_ATTACHMENTS = 64;

function conversationQuery(options?: boolean | ConversationReadOptions) {
  const { summarizeTools, viewMode, pageSize, maxBodyBytes } =
    typeof options === "boolean" ? { summarizeTools: options } : options ?? {};
  return {
    pageSize,
    summarizeTools: summarizeTools || undefined,
    viewMode: viewMode === "full" ? undefined : viewMode,
    maxBodyBytes: maxBodyBytes && maxBodyBytes > 0 ? maxBodyBytes : undefined,
  };
}

function decodeScreenshot(raw: Schemas["dokod.v1.Attachment"]["screenshot"]): AttachmentScreenshot | undefined {
  if (!raw?.url) return undefined;
  const preview = decodeImagePreview(raw.preview);
  return {
    url: raw.url,
    ...(raw.expiresAt ? { expiresAt: raw.expiresAt } : {}),
    ...(preview ? { preview } : {}),
    ...decodeMediaMetadata({ width: raw.width, height: raw.height }),
  };
}

function decodeDocumentHeights(
  raw: Schemas["dokod.v1.Attachment"]["documentHeights"],
): readonly DocumentHeight[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const points: DocumentHeight[] = [];
  for (const item of raw) {
    const width = item?.width;
    const height = item?.height;
    if (
      typeof width === "number" &&
      Number.isFinite(width) &&
      width > 0 &&
      typeof height === "number" &&
      Number.isFinite(height) &&
      height > 0
    ) {
      points.push({ width: Math.round(width), height: Math.round(height) });
    }
  }
  if (points.length === 0) return undefined;
  points.sort((left, right) => left.width - right.width);
  return points;
}

/** Thread lifecycle, conversation history and configuration. */
export function decodeAttachment(raw: Schemas["dokod.v1.Attachment"]): Attachment {
  const {
    preview: rawPreview,
    width: rawWidth,
    height: rawHeight,
    durationMs: rawDurationMs,
    expiresAt: rawExpiresAt,
    screenshot: rawScreenshot,
    documentHeights: rawDocumentHeights,
    ...rest
  } = raw;
  const preview = decodeImagePreview(rawPreview);
  const screenshot = decodeScreenshot(rawScreenshot);
  const media = decodeMediaMetadata({ width: rawWidth, height: rawHeight, durationMs: rawDurationMs });
  const documentHeights = decodeDocumentHeights(rawDocumentHeights);
  const hasDownloadUrl = typeof rest.downloadUrl === "string" && rest.downloadUrl.trim() !== "";
  const trimmedExpiresAt = typeof rawExpiresAt === "string" ? rawExpiresAt.trim() : "";
  const expiresAt = hasDownloadUrl && trimmedExpiresAt !== "" ? trimmedExpiresAt : undefined;
  return {
    ...rest,
    ...(expiresAt ? { expiresAt } : {}),
    ...(preview ? { preview } : {}),
    ...(screenshot ? { screenshot } : {}),
    ...(documentHeights ? { documentHeights } : {}),
    ...media,
  } as Attachment;
}

function decodeProgressCounts(counts: Partial<ThreadProgressCounts> | undefined): ThreadProgressCounts {
  return {
    needsMe: counts?.needsMe ?? 0,
    working: counts?.working ?? 0,
    done: counts?.done ?? 0,
    active: counts?.active ?? 0,
    completed: counts?.completed ?? 0,
    pinned: counts?.pinned ?? 0,
  };
}

export function createThreadClient(
  transport: DokodTransport<"thread">,
): ThreadClient {
  const { api } = transport;
  return {
    ...createThreadSearchClient(transport),
    composerOptions: async (input, signal) => {
      const wire = await api.queryComposerOptions<Partial<AgentComposerOptions>>(signal, { body: input });
      if (wire.commands !== undefined && !Array.isArray(wire.commands))
        throw new DokodClientError("Invalid command directory", 200, "INVALID_RESPONSE");
      return {
        commands: (wire.commands ?? []).map((command) => {
          if (typeof command?.name !== "string")
            throw new DokodClientError("Invalid command", 200, "INVALID_RESPONSE");
          const name = command.name.trim().replace(/^\/+/, "");
          if (!name || /\s/.test(name))
            throw new DokodClientError("Invalid command", 200, "INVALID_RESPONSE");
          return { name, description: command.description ?? "", inputHint: command.inputHint ?? "" };
        }),
        commandsKnown: wire.commandsKnown === true,
        observedAt: wire.observedAt ?? "",
      };
    },
    composerPrewarmEnabled: async (signal) =>
      (await api.getThreadPrewarm<{ enabled?: boolean }>(signal)).enabled === true,
    prewarmComposer: async (input, signal) => {
      await api.prewarmThread(signal, { body: input });
    },
    suggestPrompt: async (id, runId, signal) => {
      const reply = await api.suggestThreadPrompt<{ text?: string }>(signal, {
        path: { id },
        body: { runId },
      });
      return { text: typeof reply.text === "string" ? reply.text : "" };
    },
    stop: (id, signal) =>
      api.stopThread<StopThreadResult>(signal, { path: { id }, body: {} }),
    close: (id, signal) =>
      api.closeThread<Thread>(signal, { path: { id }, body: {} }),
    reopen: (id, signal) =>
      api.reopenThread<Thread>(signal, { path: { id }, body: {} }),
    delete: (id, signal) =>
      api.deleteThread<Receipt>(signal, { path: { id } }),
    directory: async (options, signal) => {
      const reply = await api.getThreadDirectory<Partial<ThreadDirectorySnapshot>>(signal, {
        query: {
          includeRouter: options?.includeRouter || undefined,
          includePreview: options?.includePreview || undefined,
        },
      });
      return {
        threads: reply.threads ?? [],
        olderActiveCursor: reply.olderActiveCursor ?? "",
        olderCompletedCursor: reply.olderCompletedCursor ?? "",
        olderPinnedCursor: reply.olderPinnedCursor ?? "",
        counts: decodeProgressCounts(reply.counts),
      };
    },
    threadsPage: async (options, signal) => {
      const page = await api.listThreads<ThreadListPage>(signal, {
        query: {
          workspaceComputerId: options?.workspaceComputerId || undefined,
          cursor: options?.cursor || undefined,
          limit: options?.limit || undefined,
        },
      });
      return { threads: page.threads ?? [], nextCursor: page.nextCursor ?? "" };
    },
    threadsByProgress: async (input, signal) => {
      const page = await api.listThreadsByProgress<ThreadProgressPage>(signal, {
        query: {
          section: input.section,
          includeRouter: input.includeRouter || undefined,
          cursor: input.cursor || undefined,
          limit: input.limit || undefined,
          includePreview: input.includePreview || undefined,
        },
      });
      return { ...page, threads: page.threads ?? [] };
    },
    progressCounts: async (includeRouter, signal) => {
      const counts = await api.getThreadProgressCounts<Partial<ThreadProgressCounts>>(signal, {
        query: { includeRouter: includeRouter || undefined },
      });
      return decodeProgressCounts(counts);
    },
    markThreadDone: (id, runId, done, signal) =>
      api.markThreadDone(signal, { path: { id }, body: { runId, done } }),
    thread: (id, signal, options) =>
      api.getThread<Thread>(signal, {
        path: { id },
        query: {
          includeActivity: options?.includeActivity || undefined,
          includePreview: options?.includePreview || undefined,
        },
      }),
    publishedFiles: async (id, signal, options) => {
      const reply = await api.listThreadPublishedFiles(signal, {
        path: { id },
        query: { outputKind: options?.outputKind || undefined },
      });
      return (reply?.files ?? []).map((f): ThreadPublishedFilePreview => ({
        attachmentId: f.attachmentId ?? "",
        name: f.name ?? "",
        mimeType: f.mimeType ?? "",
        sizeBytes: f.sizeBytes ?? "0",
        ...(f.screenshotId ? { screenshotId: f.screenshotId } : {}),
        ...(f.runId ? { runId: f.runId } : {}),
      }));
    },
    updateThreadSettings: (id, input, signal) =>
      api.updateThreadSettings<Thread>(signal, { path: { id }, body: input }),
    moveExecution: (id, input, signal) =>
      api.moveThreadExecution<Thread>(signal, { path: { id }, body: input }),
    renameThread: (id, title, signal) =>
      api.renameThread<Thread>(signal, { path: { id }, body: { title } }),
    setThreadPinned: (threadId, pinned, signal) =>
      api.setThreadPinned<Thread>(signal, { path: { threadId }, body: { pinned } }),
    reportReadPosition: async (id, readOrdinal, signal, options) => {
      await api.reportThreadReadPosition(signal, {
        path: { id },
        body: { readOrdinal },
        keepalive: options?.keepalive,
      });
    },
    messageContext: async (id, messageId, signal, options) => {
      const query = conversationQuery(options);
      let referenceKind: string | undefined;
      let requestCardKind: string | undefined;
      if (typeof options === "object") {
        if (options.referenceKind !== undefined && options.requestCardKind !== undefined) {
          throw new DokodClientError("referenceKind and requestCardKind are mutually exclusive", 0, "INVALID_INPUT");
        }
        if (options.referenceKind !== undefined) {
          referenceKind = options.referenceKind.trim();
          if (!referenceKind) throw new DokodClientError("referenceKind must be non-empty", 0, "INVALID_INPUT");
        }
        if (options.requestCardKind !== undefined) {
          requestCardKind = options.requestCardKind.trim();
          if (!requestCardKind) throw new DokodClientError("requestCardKind must be non-empty", 0, "INVALID_INPUT");
        }
      }
      const snapshot = await api.getConversationMessageContext<ConversationSnapshot>(signal, {
        path: { id, messageId },
        query: {
          ...query,
          around: (typeof options === "object" && options.around) || undefined,
          referenceKind,
          requestCardKind,
        },
      });
      return normalizeConversationSnapshot(snapshot);
    },
    message: (id, messageId, version, signal) =>
      api.getConversationMessage<ConversationMessage>(signal, {
        path: { id, messageId },
        query: { version: version || undefined },
      }),
    toolCall: (id, messageId, version, signal) =>
      api.getConversationToolCall<ConversationMessage>(signal, { path: { id, messageId }, query: { version } }),
    runSteps: async (id, runId, after, signal, options) => {
      const { pageSize, summarizeTools, maxBodyBytes } = conversationQuery(options);
      const page = await api.listConversationRunSteps<{ messages?: ConversationMessage[]; nextAfter?: string }>(signal, {
        path: { id, runId },
        query: { after, pageSize, summarizeTools, maxBodyBytes },
      });
      return {
        messages: page.messages ?? [],
        ...(page.nextAfter && page.nextAfter !== "0" ? { nextAfter: page.nextAfter } : {}),
      };
    },
    snapshot: async (id, cursor, signal, options) => {
      const query = conversationQuery(options);
      const newerCursor = typeof options === "object" ? options.newerCursor || undefined : undefined;
      const snapshot = await api.getConversation<ConversationSnapshot>(signal, {
        path: { id },
        query: { ...query, pageSize: query.pageSize ?? 50, historyCursor: cursor || undefined, newerCursor },
      });
      return normalizeConversationSnapshot(snapshot);
    },
    changes: async (id, after, signal, options) => {
      const { pageSize, summarizeTools, maxBodyBytes } = conversationQuery(options);
      const page = await api.listConversationChanges(signal, {
        path: { id },
        query: {
          afterCursor: normalizeConversationCursor(after),
          pageSize: pageSize ?? 100,
          summarizeTools,
          maxBodyBytes,
        },
      });
      return conversationChangesPage(page, id);
    },
    attachment: async (id, signal, options) =>
      decodeAttachment(await api.getAttachment(signal, { path: { id }, query: options })),
    batchResolveAttachments: async (ids, signal) => {
      signal?.throwIfAborted();
      if (ids.length === 0) return [];
      const reply = await api.batchResolveAttachments(signal, {
        body: { ids: [...ids] },
        readOnly: true,
      });
      return (reply.items ?? []).map((item): BatchResolvedAttachment => ({
        id: item.id ?? "",
        ...(item.attachment ? { attachment: decodeAttachment(item.attachment) } : {}),
        ...(item.errorCode ? { errorCode: item.errorCode } : {}),
      }));
    },
    subTask: async (id, childId, signal, options) => {
      const query = conversationQuery(options);
      const result = await api.getSubTask<SubTask>(signal, {
        path: { id, childId },
        query: {
          cursor: options?.cursor || undefined,
          pageSize: query.pageSize,
          viewMode: query.viewMode,
          summarizeTools: query.summarizeTools,
          maxBodyBytes: query.maxBodyBytes,
          includeConversation: options?.includeConversation || undefined,
        },
      });
      if (result.conversation) {
        result.conversation = normalizeConversationSnapshot(result.conversation);
      }
      return { ...result, files: result.files ?? [] };
    },
    stopSubTask: (id, childId, signal) =>
      api.stopSubTask<SubTask>(signal, {
        path: { id, childId },
        body: {},
      }),
  };
}
