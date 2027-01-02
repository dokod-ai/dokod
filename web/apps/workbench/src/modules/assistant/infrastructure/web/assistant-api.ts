import type { DokodClient } from "@dokod/sdk";
import { sharedDraftFileUploader } from "../../../../shared/chat/draftUploadQueue.ts";
import type { AssistantApiPort } from "../../ports/assistant";

export function createAssistantApi(dokod: DokodClient): AssistantApiPort {
  const api = dokod.assistant;
  return {
    taskHandoff: api.workDetail,
    routerDialogue: (id, signal, cursor) => dokod.thread.snapshot(id, cursor, signal, {
      viewMode: "dialogue", pageSize: 12, summarizeTools: true, maxBodyBytes: 2048,
    }),
    taskDialogue: (id, cursor, signal) => dokod.thread.snapshot(id, cursor, signal, {
      viewMode: "dialogue", pageSize: 200, summarizeTools: true, maxBodyBytes: 4800,
    }),
    originalPrompts: api.originalPrompts,
    guestSettings: api.guestSettings,
    saveGuestSettings: api.saveGuestSettings,
    guestParticipants: api.guestParticipants,
    get: api.state,
    pendingItems: api.pendingItems,
    activeRouter: api.activeRouter,
    listActiveRouters: (after, limit, signal) => api.listRouters("active", signal, after, limit),
    home: (signal, id, options) => api.home(signal, options?.pageSize, options?.maxBodyBytes, id),
    initialize: api.initialize,
    uploadFile: sharedDraftFileUploader(dokod.upload),
    async replies(id, after, signal, runIds) {
      const page = await api.replies(id, signal, after, runIds);
      return {
        replies: page.replies,
        toolSettledRunIds: page.toolSettledRunIds,
        suppressedNativeReplyRunIds: page.suppressedNativeReplyRunIds,
        dispatchReceiptRunIds: page.dispatchReceiptRunIds,
        nextCursor: page.nextCursor ?? "",
      };
    },
    routerConversation: api.routerConversation,
    routerMessageContext: api.routerMessageContext,
    routerConversationContext: api.routerConversationContext,
    matterAttribution: api.matterAttribution,
    dismissQuestion: api.dismissQuestion,
    answerQuestion: (routerConversationId, replyId, answer, inputId, signal) =>
      api.sendInput(routerConversationId, inputId, [{ type: "text", text: answer.label }], signal,
        undefined, undefined, undefined, { replyId, ...(answer.id ? { optionId: answer.id } : {}) }),
    archive: api.archiveRouter,
    resetMain: api.resetMainRouter,
    stopRouter: api.stopRouter,
    routerProfile: api.routerProfile.get,
    saveRouterProfile: api.routerProfile.save,
    async rename(id, title, signal) { await dokod.thread.renameThread(id, title, signal); },
    queuedInput: dokod.agentExecute.queuedInput,
    sendRecovery: (routerConversationId, failedRunId, inputId, text, signal) =>
      api.sendInput({ routerConversationId, failedRunId }, inputId, [{ type: "text", text }], signal),
    createAndSend: (profile, inputId, content, signal, mentions) =>
      api.sendInput(profile, inputId, [...content], signal, undefined, "auto", mentions),
    unbind: dokod.channel.disconnect,
    channelPermissions: dokod.channel.permissions,
    updateTelegramSettings: dokod.channel.updateTelegramSettings,
    repairTelegramWebhook: dokod.channel.telegram.restart,
    slackOAuthConfig: dokod.channel.slack.oauthConfig,
    startSlackOAuth: dokod.channel.slack.startOAuth,
  };
}
