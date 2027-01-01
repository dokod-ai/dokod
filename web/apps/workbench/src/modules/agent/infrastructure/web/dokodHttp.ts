import type { DokodClient } from "@dokod/sdk";
import { sharedDraftFileUploader } from "../../../../shared/chat/draftUploadQueue.ts";
import type { DokodPort } from "../../ports/dokodPort";
import type { DriveItemSummary } from "../../domain/models";
export function createDokodHttp(client: DokodClient): DokodPort {
  let prewarmEnabled: boolean | undefined;
  return {
    ...client.thread,
    ...client.agentExecute,
    ...client.realtime,
    stopThread: client.thread.stop,
    closeThread: client.thread.close,
    reopenThread: client.thread.reopen,
    searchThreads: client.thread.search,
    messageContext: (id, message, signal, options) =>
      client.thread.messageContext(id, message, signal, {
        summarizeTools: true,
        maxBodyBytes: 2048,
        ...options,
      }),
    message: (id, messageId, version, signal) => client.thread.message(id, messageId, version, signal),
    snapshot: (id, cursor, signal, options) => client.thread.snapshot(id, cursor, signal, { summarizeTools: true, ...options }),
    changes: (id, after, signal) => client.thread.changes(id, after, signal, { summarizeTools: true, maxBodyBytes: 2048 }),
    composerOptions: client.thread.composerOptions,
    prewarmComposer: async (input, signal) => {
      prewarmEnabled ??= await client.thread.composerPrewarmEnabled(signal);
      if (prewarmEnabled && !signal.aborted)
        await client.thread.prewarmComposer(input, signal);
    },
    driveItems: async (query, signal) => {
      const page = await client.drive.search({ query, pageSize: 40 }, signal);
      return page.items.map((item): DriveItemSummary => ({
        id: item.id, name: item.name, kind: item.kind, contentSourceType: item.contentSourceType,
        path: item.path, contentType: item.contentType,
      }));
    },
    uploadFile: sharedDraftFileUploader(client.upload),
    routerInputs: {
      acceptInput: async (id, inputId, content, signal, replyTo, deliveryMode, mentions, answer, inputOrigin, matterId) =>
        (await client.assistant.sendInput(id, inputId, content, signal, replyTo, deliveryMode, mentions, answer, inputOrigin, matterId)).queuedInput,
      steer: async (runId, inputId, content, signal, replyTo, mentions, answer, matterId) => {
        const reply = await client.assistant.steer(runId, inputId, content, signal, replyTo, mentions, answer, matterId);
        return { id: reply.commandId, runId: reply.runId, state: reply.state };
      },
    },
  };
}
