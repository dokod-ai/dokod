import type {
  ConversationReadOptions,
  DokodClient,
  MessageContextOptions,
  RouterConversationPage,
} from "@dokod/sdk";
import type { ConversationSnapshot } from "../../../agent/contract";
import type { PalettePreviewPayload, PaletteSearchApi } from "../../ports/searchApi";

const PREVIEW_MAX_BODY_BYTES = 8192;

/** The palette uses these dokod reads for Task Thread previews. */
export interface PaletteReads {
  messageContext(
    threadId: string,
    messageId: string,
    signal: AbortSignal,
    options?: MessageContextOptions,
  ): Promise<ConversationSnapshot>;
  snapshot(
    threadId: string,
    historyCursor: string | undefined,
    signal: AbortSignal,
    options?: ConversationReadOptions,
  ): Promise<ConversationSnapshot>;
}

/** The palette uses these dokod reads for Router conversation previews (single round-trip with hydrated replies & suppression). */
export interface PaletteRouterReads {
  routerConversation(
    routerConversationId: string,
    historyCursor: string | undefined,
    signal: AbortSignal,
    options?: boolean | ConversationReadOptions,
  ): Promise<RouterConversationPage>;
  routerMessageContext(
    routerConversationId: string,
    messageId: string,
    signal: AbortSignal,
    options?: boolean | MessageContextOptions,
  ): Promise<RouterConversationPage>;
}

export function createPaletteSearchApi(
  reads: PaletteReads,
  routerReads: PaletteRouterReads,
  threadSearch: Pick<DokodClient["thread"], "search">,
  globalSearch: Pick<DokodClient["search"], "outputs" | "sources">,
): PaletteSearchApi {
  return {
    threads: (query, includeRouter, status, signal, cursor) =>
      threadSearch.search(query, signal, { includeRouter, status, ...(cursor ? { cursor } : {}) }),
    preview: async (target, signal): Promise<PalettePreviewPayload> => {
      if (target.threadOrigin === "router") {
        const page = target.messageId
          ? await routerReads.routerMessageContext(target.threadId, target.messageId, signal, {
              viewMode: "dialogue",
              around: true,
              summarizeTools: true,
              maxBodyBytes: PREVIEW_MAX_BODY_BYTES,
            })
          : await routerReads.routerConversation(target.threadId, undefined, signal, {
              viewMode: "dialogue",
              summarizeTools: true,
              maxBodyBytes: PREVIEW_MAX_BODY_BYTES,
            });
        return { kind: "router", page };
      }
      const snapshot = target.messageId
        ? await reads.messageContext(target.threadId, target.messageId, signal, {
            around: true,
            maxBodyBytes: PREVIEW_MAX_BODY_BYTES,
          })
        : await reads.snapshot(target.threadId, undefined, signal, {
            maxBodyBytes: PREVIEW_MAX_BODY_BYTES,
          });
      return { kind: "thread", snapshot };
    },
    outputs: (query, signal, cursor) =>
      globalSearch.outputs(query, signal, cursor ? { cursor } : undefined),
    sources: (query, signal, cursor) =>
      globalSearch.sources(query, signal, cursor ? { cursor } : undefined),
  };
}
