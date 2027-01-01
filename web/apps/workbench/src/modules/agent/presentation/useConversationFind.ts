import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { useSnapshot } from "valtio";
import { findOccurrences } from "../../../shared/findOccurrences";
import { paintHighlightLayer } from "../../../shared/paintMatches";
import { CHANNEL_REPLY_PREFIX, ROUTER_REPLY_REF_KIND } from "../../../shared/chat/messageContextTarget";
import { computeEffectiveViewportRect } from "../../../shared/chat/unreadAssistantReplyState";
import { readChatDockRect } from "../../../shared/chat/useUnreadAssistantReplyShimmer";
import type { ConversationFindService } from "../contract";
import { closestMatch, type FindDirection } from "../domain/conversationFind";
import type { JumpBackPoint } from "../domain/jumpBackState";
import type { JumpTranscript, useConversationJump } from "./useConversationJump";
import type { JumpBack } from "./useJumpBack";

const ROW_SELECTOR = "[data-chat-message], [data-chat-attachment]";
const MESSAGE_TEXT_SELECTOR = ".chat-markdown, .chat-input-bubble";
/** Marks a found message whose matching text is not drawn, such as the address behind a link. */
const FOUND_ROW_ATTRIBUTE = "data-conversation-find-row";
/** Rows stream and unfold while the find is open; they are painted again at most this often. */
const REPAINT_MS = 100;

/** Which occurrence inside the current message: counted from the top, or the last one. */
type Occurrence = number | "last";

const rowId = (row: Element) => row.getAttribute("data-chat-message") ?? row.getAttribute("data-chat-attachment") ?? "";

function occurrencesIn(row: HTMLElement, text: string): Range[] {
  const bodies = [...row.querySelectorAll<HTMLElement>(MESSAGE_TEXT_SELECTOR)].filter(
    (body) => !body.parentElement?.closest(MESSAGE_TEXT_SELECTOR),
  );
  return (bodies.length ? bodies : [row]).flatMap((body) => findOccurrences(body, text));
}

const pick = (ranges: readonly Range[], occurrence: Occurrence) =>
  ranges.at(occurrence === "last" ? -1 : Math.min(occurrence, ranges.length - 1));

export interface ConversationFindInput {
  readonly find: ConversationFindService;
  readonly onClose: () => void;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly viewportRef: RefObject<HTMLElement | null>;
  readonly transcriptRef: RefObject<JumpTranscript | null>;
  readonly jump: Pick<ReturnType<typeof useConversationJump>, "to" | "destination" | "cancel">;
  readonly jumpBack: Pick<JumpBack, "peek">;
  /** The down button already leads back to the end, so a find started there leaves no way back of its own. */
  readonly isEndOnScreen: () => boolean;
  /** Changes when live messages or Router replies update while the find bar is open. */
  readonly liveRevision?: string;
}

/** One find, from opening the bar to closing it: the marks on the transcript and moving between matches. */
export function useConversationFind(input: ConversationFindInput) {
  const { find, viewportRef, inputRef, liveRevision } = input;
  const state = useSnapshot(find.store);
  const latest = useRef(input);
  latest.current = input;

  const view = useMemo(() => {
    let occurrence: Occurrence = "last";
    /** The view has been asked to show the current match. */
    let shown = false;
    /** Enter / Shift+Enter pressed before the answer for this exact trimmed query arrived. */
    let pendingStep: { readonly query: string; readonly direction: FindDirection } | null = null;
    /** Token of an in-flight jump started by this find; null when none is owned. */
    let ownedJumpToken: number | null = null;
    let nextJumpToken = 0;
    let disposed = false;
    /** Undefined before the first move; null once the way back to where the find started is settled. */
    let leftFrom: { readonly newest: JumpBackPoint | null } | null | undefined;
    let returnFocus: HTMLElement | null = null;
    let release = () => {};

    const now = () => latest.current;

    const cancelOwnedJump = () => {
      if (ownedJumpToken === null) return;
      ownedJumpToken = null;
      now().jump.cancel();
    };

    const drawnRow = (messageId: string): HTMLElement | null => {
      const place = now().jump.destination(messageId);
      if (!place) return null;
      const id = CSS.escape(place.id);
      return (
        now().viewportRef.current?.querySelector<HTMLElement>(
          `[data-chat-message="${id}"], [data-chat-attachment="${id}"]`,
        ) ?? null
      );
    };

    const clear = () => {
      release();
      release = () => {};
    };

    const paint = () => {
      clear();
      if (disposed) return;
      const { viewportRef, transcriptRef } = now();
      const viewport = viewportRef.current;
      const { foundQuery, matches, currentId } = find.store;
      if (!viewport || !foundQuery || matches.length === 0) return;
      const found = new Set(matches.map((match) => match.messageId));
      const drawn = new Map<string, string>();
      for (const message of transcriptRef.current?.loadedMessages ?? []) {
        if (!found.has(message.id)) continue;
        drawn.set(message.id, message.id);
        if (
          message.kind === "reference" &&
          message.reference?.refKind === ROUTER_REPLY_REF_KIND &&
          message.reference.refId
        ) {
          drawn.set(`${CHANNEL_REPLY_PREFIX}${message.reference.refId}`, message.id);
        }
      }
      const all: Range[] = [];
      const currentRanges: Range[] = [];
      let currentRow: HTMLElement | undefined;
      const seen = new Set<string>();
      for (const row of viewport.querySelectorAll<HTMLElement>(ROW_SELECTOR)) {
        const messageId = drawn.get(rowId(row));
        if (!messageId || seen.has(messageId)) continue;
        seen.add(messageId);
        const ranges = occurrencesIn(row, foundQuery);
        all.push(...ranges);
        if (messageId === currentId) {
          currentRow = row;
          currentRanges.push(...ranges);
        }
      }
      const active = pick(currentRanges, occurrence);
      const unmark = paintHighlightLayer(all, active ? [active] : []);
      if (currentRow && currentRanges.length === 0) currentRow.setAttribute(FOUND_ROW_ATTRIBUTE, "true");
      release = () => {
        unmark();
        currentRow?.removeAttribute(FOUND_ROW_ATTRIBUTE);
      };
    };

    const show = (messageId: string, which: Occurrence) => {
      const { jump, jumpBack, isEndOnScreen } = now();
      occurrence = which;
      shown = true;
      if (leftFrom === undefined) leftFrom = isEndOnScreen() ? null : { newest: jumpBack.peek() };
      paint();
      const token = ++nextJumpToken;
      ownedJumpToken = token;
      jump.to({
        targetId: messageId,
        locate: (row) => pick(occurrencesIn(row, find.store.foundQuery), which) ?? row,
        skipHighlight: true,
        // Only the first move that leaves the starting place needs a way back.
        oneWay: leftFrom === null,
        onLanded: () => {
          if (disposed || ownedJumpToken !== token) return;
          ownedJumpToken = null;
          if (leftFrom && now().jumpBack.peek() !== leftFrom.newest) leftFrom = null;
          paint();
        },
        onMissing: () => {
          if (ownedJumpToken === token) ownedJumpToken = null;
        },
      });
    };

    /** The message the reader is looking at: the current match while it is on screen, or else the lowest one. */
    const readingId = (): string | undefined => {
      const { viewportRef, transcriptRef } = now();
      const viewport = viewportRef.current;
      if (!viewport) return undefined;
      const area = computeEffectiveViewportRect(viewport.getBoundingClientRect(), readChatDockRect(viewport));
      const onScreen = (row: Element) => {
        const rect = row.getBoundingClientRect();
        return rect.height > 0 && rect.bottom > area.top && rect.top < area.bottom;
      };
      const { currentId } = find.store;
      const current = shown && currentId ? drawnRow(currentId) : null;
      if (current && onScreen(current)) return currentId;
      const ids = new Set([...viewport.querySelectorAll(ROW_SELECTOR)].filter(onScreen).map(rowId));
      return transcriptRef.current?.loadedMessages.findLast((message) => {
        if (ids.has(message.id)) return true;
        if (
          message.kind === "reference" &&
          message.reference?.refKind === ROUTER_REPLY_REF_KIND &&
          message.reference.refId
        ) {
          return ids.has(`${CHANNEL_REPLY_PREFIX}${message.reference.refId}`);
        }
        return false;
      })?.id;
    };

    /** Settles on a match for a new answer. Only Enter for this query may leave the page the reader is on. */
    const answer = () => {
      const { transcriptRef, jump } = now();
      const start = closestMatch(find.store.matches, transcriptRef.current?.loadedMessages ?? [], readingId());
      const intent = pendingStep && pendingStep.query === find.store.foundQuery ? pendingStep : null;
      pendingStep = null;
      shown = false;
      const initialOccurrence: Occurrence = intent?.direction === "newer" ? 0 : "last";
      occurrence = initialOccurrence;
      find.select(start?.messageId ?? "");
      if (start && (intent !== null || jump.destination(start.messageId))) show(start.messageId, initialOccurrence);
      else paint();
    };

    const type = (text: string) => {
      const before = find.store.query.trim();
      find.type(text);
      if (find.store.query.trim() !== before) {
        pendingStep = null;
        cancelOwnedJump();
      }
    };

    const step = (direction: FindDirection) => {
      const { phase, currentId, foundQuery, query } = find.store;
      if (phase === "searching" || phase === "failed") {
        pendingStep = { query: query.trim(), direction };
        if (phase === "failed" || find.waiting) void find.search();
        return;
      }
      if (currentId && !shown) return show(currentId, direction === "newer" ? 0 : "last");
      const row = currentId ? drawnRow(currentId) : null;
      const count = row ? occurrencesIn(row, foundQuery).length : 0;
      const at = occurrence === "last" ? count - 1 : occurrence;
      const next = direction === "older" ? at - 1 : at + 1;
      if (next >= 0 && next < count) return show(currentId, next);
      const match = find.step(direction);
      if (match) show(match.messageId, direction === "older" ? "last" : 0);
    };

    const start = () => {
      disposed = false;
      const input = inputRef.current;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused !== document.body && focused !== input) returnFocus = focused;
      input?.focus();
    };

    const teardown = () => {
      disposed = true;
      pendingStep = null;
      cancelOwnedJump();
      clear();
    };

    const close = () => {
      const hadFocus = Boolean(inputRef.current?.closest('[role="search"]')?.contains(document.activeElement));
      teardown();
      now().onClose();
      if (hadFocus && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    };

    return { start, answer, type, step, close, paint, clear, teardown };
  }, [find, inputRef]);

  useLayoutEffect(() => {
    view.start();
    return view.teardown;
  }, [view]);

  // Before the paint, so the count never shows an answer without its place.
  useLayoutEffect(() => {
    if (state.answers > 0) view.answer();
  }, [state.answers, view]);

  useEffect(() => {
    if (state.phase === "ready") find.syncLive();
  }, [find, liveRevision, state.phase]);

  const painting = state.matches.length > 0;
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!painting || !viewport) {
      view.clear();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      timer ??= setTimeout(() => {
        timer = undefined;
        view.paint();
      }, REPAINT_MS);
    });
    observer.observe(viewport, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [painting, view, viewportRef]);

  const current = state.matches.findIndex((match) => match.messageId === state.currentId) + 1;
  return {
    query: state.query,
    phase: state.phase,
    current,
    total: state.matches.length,
    truncated: state.truncated,
    type: view.type,
    retry: () => void find.search(),
    step: view.step,
    close: view.close,
  };
}
