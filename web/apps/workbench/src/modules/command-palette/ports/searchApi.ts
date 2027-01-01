import type {
  OutputSearchResult,
  RouterConversationPage,
  SearchSourcesResult,
  ThreadSearchResult,
} from "@dokod/sdk";
import type { ConversationSnapshot } from "../../agent/contract";

export interface PalettePreviewTarget {
  readonly threadId: string;
  readonly threadOrigin?: string;
  readonly messageId?: string;
}

export type PalettePreviewPayload =
  | { readonly kind: "thread"; readonly snapshot: ConversationSnapshot }
  | { readonly kind: "router"; readonly page: RouterConversationPage };

/** Everything the palette reads. All reads are dokod-database snapshots: none wakes a sandbox or renews a lease. */
export interface PaletteSearchApi {
  threads(
    query: string,
    includeRouter: boolean,
    status: "open" | "closed",
    signal: AbortSignal,
    cursor?: string,
  ): Promise<ThreadSearchResult>;
  /** A read-only window around a message, or the latest messages when there is none. */
  preview(target: PalettePreviewTarget, signal: AbortSignal): Promise<PalettePreviewPayload>;
  /** Server-side Outputs search across linked PRs, web previews, published outputs, and Drive files. */
  outputs(query: string, signal: AbortSignal, cursor?: string): Promise<OutputSearchResult>;
  /** Server-side Sources search (workspaces, git repos, connectors, IM channels). Pure DB snapshot; never wakes a sandbox. */
  sources(query: string, signal: AbortSignal, cursor?: string): Promise<SearchSourcesResult>;
}
