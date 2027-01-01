import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import type { Schemas } from "../transport/http.generated.js";

/** The newest finalized visible message of a Thread that contains every search term. */
export interface ThreadBodyMatch {
  /** The Conversation message to open, absent when the matching text has none. */
  messageId?: string;
  runId: string;
  authorRole: string;
  atMs: number;
  /** One line around the first match, with an ellipsis where it was cut. */
  snippet: string;
}

export interface ThreadSearchHit {
  threadId: string;
  title: string;
  initialTitle?: string;
  threadOrigin: string;
  /** "title" when the title or initial handoff title contains every term, otherwise "body". */
  matchKind: "title" | "body";
  createdAtMs: number;
  bodyMatch?: ThreadBodyMatch;
}

export interface ThreadSearchResult {
  hits: ThreadSearchHit[];
  /** The body search was skipped or cut short: only titles are certain. */
  truncated: boolean;
  /** Opaque pagination cursor for the next page; absent when no more Threads remain. */
  nextCursor?: string;
}

export interface ThreadSearchOptions {
  limit?: number;
  includeRouter?: boolean;
  status?: "open" | "closed";
  cursor?: string;
}

/** One message of the open conversation whose text contains the query. */
export interface ConversationFindMatch {
  messageId: string;
  ordinal: number;
}

export interface ConversationFindResult {
  /** Oldest first, in conversation order. */
  matches: ConversationFindMatch[];
  /** Older matches were left out. */
  truncated: boolean;
  /** Conversation change version covered by the text index when the find ran. */
  indexedThroughVersion: number;
}

const invalid = () => new DokodClientError("Invalid Thread search results", 200, "INVALID_RESPONSE", true);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const millis = (value: unknown) => {
  // int64 fields arrive as JSON numbers or decimal strings.
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};

function bodyMatch(value: Schemas["dokod.v1.ThreadSearchHit"]["bodyMatch"]): ThreadBodyMatch | undefined {
  if (!value) return undefined;
  return {
    ...(text(value.conversationMessageId) ? { messageId: text(value.conversationMessageId) } : {}),
    runId: text(value.runId),
    authorRole: text(value.authorRole),
    atMs: millis(value.atUnixMs),
    snippet: text(value.snippet),
  };
}

function hit(value: Schemas["dokod.v1.ThreadSearchHit"]): ThreadSearchHit {
  if (!text(value.threadId) || (value.matchKind !== "title" && value.matchKind !== "body")) throw invalid();
  const match = bodyMatch(value.bodyMatch);
  const initialTitle = text(value.initialTitle);
  return {
    threadId: text(value.threadId),
    title: text(value.title),
    ...(initialTitle ? { initialTitle } : {}),
    threadOrigin: text(value.threadOrigin),
    matchKind: value.matchKind,
    createdAtMs: millis(value.createdAtUnixMs),
    ...(match ? { bodyMatch: match } : {}),
  };
}

export function createThreadSearchClient({ api }: DokodTransport<"thread">) {
  return {
    /** Read-only: searches titles and finalized visible text of the caller's own Threads. */
    async search(query: string, signal: AbortSignal, options: ThreadSearchOptions = {}): Promise<ThreadSearchResult> {
      const data = await api.searchThreads(signal, {
        query: {
          q: query,
          limit: options.limit,
          includeRouter: options.includeRouter || undefined,
          status: options.status,
          cursor: options.cursor || undefined,
        },
        timeoutMs: 8_000,
      });
      if (!data || (data.hits != null && !Array.isArray(data.hits))) throw invalid();
      const nextCursor = text(data.nextCursor);
      return {
        hits: (data.hits ?? []).map(hit),
        truncated: data.truncated === true,
        ...(nextCursor ? { nextCursor } : {}),
      };
    },
    /** Read-only: finds text in the finished messages of one Thread. */
    async findInConversation(threadId: string, query: string, signal: AbortSignal): Promise<ConversationFindResult> {
      const data = await api.findInConversation(signal, { path: { id: threadId }, query: { q: query }, timeoutMs: 8_000 });
      if (!data || (data.matches != null && !Array.isArray(data.matches))) throw invalid();
      return {
        matches: (data.matches ?? []).map((match) => {
          if (!text(match.messageId)) throw invalid();
          return { messageId: text(match.messageId), ordinal: millis(match.ordinal) };
        }),
        truncated: data.truncated === true,
        indexedThroughVersion: millis(data.indexedThroughVersion),
      };
    },
  };
}

export type ThreadSearchClient = ReturnType<typeof createThreadSearchClient>;
