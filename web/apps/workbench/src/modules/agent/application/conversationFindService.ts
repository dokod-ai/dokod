import { proxy } from "valtio/vanilla";
import type {
  ConversationFindLiveContext,
  ConversationFindService as ConversationFindContract,
  ConversationFindState,
} from "../contract";
import type { ConversationMessage } from "../domain/models";
import {
  nextMatch,
  withLiveMatches,
  type ConversationFindMatch,
  type FindDirection,
} from "../domain/conversationFind";
import type { DokodPort } from "../ports/dokodPort";

const TYPING_PAUSE_MS = 150;
const MAX_QUERY_CODE_POINTS = 128;

const NOTHING_FOUND = { matches: [], foundQuery: "", truncated: false, currentId: "" };

function clampCodePoints(text: string, max: number): string {
  if (text.length <= max) return text;
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(0, max).join("");
}

/** What the find needs to know about the conversation it belongs to. */
export interface FindableConversation extends ConversationFindLiveContext {
  readonly threadId: string;
  /** The newest messages, whichever page the reader is on. */
  readonly live: readonly ConversationMessage[];
}

/** One find inside an open conversation, from opening the bar to closing it. The server covers indexed history; loaded messages cover newer updates. */
export class ConversationFindService implements ConversationFindContract {
  readonly store = proxy<ConversationFindState>({ query: "", phase: "idle", answers: 0, ...NOTHING_FOUND });
  private timer: ReturnType<typeof setTimeout> | undefined;
  private request: AbortController | null = null;
  private serverMatches: readonly ConversationFindMatch[] = [];
  private indexedThroughVersion = 0;

  constructor(
    private readonly port: Pick<DokodPort, "findInConversation">,
    private readonly conversation: () => FindableConversation,
  ) {}

  close(): void {
    this.cancel();
  }

  type(text: string): void {
    const clamped = clampCodePoints(text, MAX_QUERY_CODE_POINTS);
    if (clamped === this.store.query) return;
    const before = this.store.query.trim();
    this.store.query = clamped;
    const query = clamped.trim();
    if (query === before) return;
    this.cancel();
    if (!query) {
      this.serverMatches = [];
      this.indexedThroughVersion = 0;
      Object.assign(this.store, { phase: "idle", ...NOTHING_FOUND });
      return;
    }
    this.store.phase = "searching";
    this.timer = setTimeout(() => void this.search(), TYPING_PAUSE_MS);
  }

  async search(): Promise<void> {
    const query = this.store.query.trim();
    this.cancel();
    if (!query) return;
    const request = new AbortController();
    this.request = request;
    this.store.phase = "searching";
    const { threadId } = this.conversation();
    try {
      const result = await this.port.findInConversation(threadId, query, request.signal);
      if (request.signal.aborted) return;
      this.serverMatches = result.matches;
      this.indexedThroughVersion = result.indexedThroughVersion;
      this.store.foundQuery = query;
      this.store.truncated = result.truncated;
      this.refresh();
      if (!this.store.matches.some((match) => match.messageId === this.store.currentId)) this.store.currentId = "";
      this.store.phase = "ready";
      this.store.answers += 1;
    } catch {
      if (request.signal.aborted) return;
      this.serverMatches = [];
      this.indexedThroughVersion = 0;
      Object.assign(this.store, { phase: "failed", ...NOTHING_FOUND });
    } finally {
      if (this.request === request) this.request = null;
    }
  }

  get waiting(): boolean {
    return this.timer !== undefined;
  }

  select(messageId: string): void {
    this.store.currentId = messageId;
  }

  syncLive(): void {
    if (this.store.phase !== "ready" || !this.store.foundQuery) return;
    this.refresh();
  }

  step(direction: FindDirection): ConversationFindMatch | undefined {
    if (this.store.phase !== "ready") return undefined;
    this.refresh();
    const next = nextMatch(this.store.matches, this.store.currentId, direction);
    if (next) this.store.currentId = next.messageId;
    return next;
  }

  private refresh(): void {
    const { live, publishedReplies, suppressedNativeReplyRunIds } = this.conversation();
    const matches = withLiveMatches(this.serverMatches, live, {
      query: this.store.foundQuery,
      indexedThroughVersion: this.indexedThroughVersion,
      publishedReplies,
      suppressedNativeReplyRunIds,
    });
    const shown = this.store.matches;
    const same =
      matches.length === shown.length &&
      matches.every((match, i) => match.messageId === shown[i]!.messageId && match.ordinal === shown[i]!.ordinal);
    if (!same) this.store.matches = matches;
  }

  private cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.request?.abort();
    this.request = null;
  }
}
