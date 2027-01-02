import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { toast } from "@dokod/ui-system/components/sonner";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { useDokodI18n } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { firstMatchElement, paintMatches } from "../../../shared/paintMatches";
import type {
  AttachmentNavigation,
  ConversationScrollRestoreHandle,
} from "../../../shared/chat/ConversationMessages";
import { shouldRunPostHydrateReveal } from "../../../shared/chat/revealScrollMotion";
import {
  useAgentTranscriptNavigation,
  type RevealMessageOptions,
} from "../../../shared/chat/transcriptNavigation";
import {
  computeEffectiveViewportRect,
  computeRevealScrollDeltaInViewport,
  isTargetComfortablyVisibleInViewport,
} from "../../../shared/chat/unreadAssistantReplyState";
import { readChatDockRect } from "../../../shared/chat/useUnreadAssistantReplyShimmer";
import type { ThreadService } from "../contract";
import {
  isDrawnOnlyTarget,
  matchesMessageContextTarget,
  parseMessageContextTarget,
} from "../../../shared/chat/messageContextTarget";
import {
  resolveJumpDestination,
  type DrawnTranscript,
  type JumpDestination,
} from "../domain/conversationJump";
import {
  restoreMessageQuoteRange,
  type ConversationQuotePayload,
} from "../domain/messageQuoteMentions";
import type { JumpBackPoint } from "../domain/jumpBackState";
import type { JumpBack } from "./useJumpBack";

function findPublishedReplyQuoteSource(row: HTMLElement) {
  return row.querySelector<HTMLElement>("[data-agent-quote-source-message]");
}

export function locateQuoteInRow(payload: ConversationQuotePayload) {
  return (row: HTMLElement) => {
    const escapedId = CSS.escape(payload.messageId);
    const root =
      row.querySelector<HTMLElement>(`[data-agent-quote-source-message="${escapedId}"]`) ??
      row.querySelector<HTMLElement>(`[data-agent-annotation-source-message="${escapedId}"]`) ??
      findPublishedReplyQuoteSource(row);
    return (root ? restoreMessageQuoteRange(root, payload) : null) ?? root ?? row;
  };
}

/** How many frames a page that was just swapped may take to draw its rows. */
const DRAW_FRAMES = 20;
/** How long a restored place may take to come fully into reach. */
const RESTORE_FRAMES = 12;
/** The transcript draws revealed rows over a few frames; search matches are painted once it has settled. */
const PAINT_MATCHES_DELAY_MS = 120;
const COLLAPSED_REPLY_SELECTOR =
  '.chat-markdown-collapsible[data-collapsed="true"], .chat-markdown-collapsible[data-reply-collapsed="true"]';

type LocateInRow = (row: HTMLElement) => HTMLElement | Range | null;

export interface JumpRequest {
  /** A message, a published reply, a card, or an open question. */
  readonly targetId: string;
  /** The part of the target to land on; all of it by default. */
  readonly locate?: LocateInRow;
  readonly alignment?: Pick<RevealMessageOptions, "align" | "topOffset" | "bottomClearance">;
  readonly instant?: boolean;
  /**
   * Where to look for a target that is not on the current page:
   * - `load`: the page around it;
   * - `live-then-load`: it belongs to the live conversation, so leave an earlier page first;
   * - `live`: it is only ever drawn at the live end.
   */
  readonly offPage?: "load" | "live-then-load" | "live";
  /** Moving along the conversation rather than away from a place: leaves no way back. */
  readonly oneWay?: boolean;
  /** The caller marks the place itself, so the row does not flash. */
  readonly skipHighlight?: boolean;
  readonly onLanded?: (row: HTMLElement) => void;
  /** Replaces the message that the target could not be found. */
  readonly onMissing?: () => void;
}

/** What the conversation draws, filled in during render once it is known. */
export interface JumpTranscript extends Omit<DrawnTranscript, "hasAttachment"> {
  /** Unfolds a reply. True when it was folded, so the rows still have to be redrawn. */
  expand(targetId: string): boolean;
  /** Loads the rest of a shortened reply. True when its text changed. */
  hydrate(messageId: string, signal: AbortSignal): Promise<boolean>;
}

interface ConversationJumpInput {
  readonly service: ThreadService;
  readonly visible: boolean;
  readonly state: {
    readonly threadId: string;
    readonly ready: boolean;
    readonly locating: boolean;
    readonly historyFocus: string | undefined;
    readonly matchTerms: readonly string[];
    readonly locateQuote?: ConversationQuotePayload;
    readonly scrollTarget:
      | {
          readonly messageId: string;
          readonly revision: number;
          readonly align?: "center" | "top";
          readonly instant?: boolean;
          readonly oneWay?: boolean;
        }
      | undefined;
  };
  readonly jumpBack: JumpBack;
  readonly transcriptRef: RefObject<JumpTranscript | null>;
  readonly attachmentsRef: RefObject<AttachmentNavigation | null>;
  readonly scrollRestoreRef: RefObject<ConversationScrollRestoreHandle | null>;
  readonly viewportRef: RefObject<HTMLElement | null>;
  readonly detach: () => void;
  readonly syncProgrammaticScroll: () => void;
  /** The reader, or something they asked for, is about to move the view. */
  readonly onDepart: () => void;
  /** Optional hook to await auxiliary data (e.g. Router replies) for a newly loaded page before polling the DOM. */
  readonly ensureTargetReady?: (targetId: string, signal: AbortSignal) => Promise<void>;
}

/** `left` means the reader or the page took over: nothing to report. */
type Arrival = HTMLElement | "missing" | "left";

interface ActiveJump {
  readonly controller: AbortController;
  /** The page this jump is loading; the service reports its arrival like any other. */
  loading: string | null;
  /** The target asked for outside this view, through the service. */
  readonly arrivingAt?: string;
}

const nextFrame = () => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

/** Polls once per frame while a swapped page is drawn. */
async function whenDrawn<T>(find: () => T | null | false, signal: AbortSignal): Promise<T | null> {
  for (let frame = 0; frame <= DRAW_FRAMES; frame += 1) {
    if (frame > 0) await nextFrame();
    signal.throwIfAborted();
    const found = find();
    if (found) return found;
  }
  return null;
}

/** Tells a reveal the reader interrupted by scrolling from one that found nothing. */
function watchReader(viewport: HTMLElement | null) {
  let moved = false;
  const onInput = () => {
    moved = true;
  };
  const intents = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  for (const intent of intents) viewport?.addEventListener(intent, onInput, { passive: true, once: true });
  return {
    moved: () => moved,
    stop: () => {
      for (const intent of intents) viewport?.removeEventListener(intent, onInput);
    },
  };
}

/**
 * The one way to take the reader to a place in the conversation, whoever asks: a quote, a pin, an unread reply, the way
 * back, or another page through the thread service. At most one jump is under way; starting another, or `cancel`, ends
 * it, and an ended jump never moves the view.
 */
export function useConversationJump(input: ConversationJumpInput) {
  const { service, jumpBack, state, visible } = input;
  const { t } = useDokodI18n();
  const navigation = useAgentTranscriptNavigation();
  const latest = useRef({ ...input, navigation, t });
  latest.current = { ...input, navigation, t };
  const active = useRef<ActiveJump | null>(null);
  const releaseMatches = useRef<(() => void) | null>(null);
  /** The arrivals the service has reported that this view has already acted on. */
  const seen = useRef<{ threadId?: string; revision?: number; focus?: string; terms?: readonly string[]; quote?: ConversationQuotePayload }>({});

  const engine = useMemo(() => {
    const now = () => latest.current;

    const destination = (targetId: string): JumpDestination | null => {
      const { transcriptRef, attachmentsRef } = now();
      const transcript = transcriptRef.current;
      if (!transcript) return null;
      return resolveJumpDestination(targetId, {
        loadedMessages: transcript.loadedMessages,
        hasMessage: (id) => transcript.hasMessage(id),
        hasAttachment: (id) => attachmentsRef.current?.has(id) ?? false,
      });
    };

    const end = () => {
      active.current?.controller.abort();
      active.current = null;
    };

    /** Ends the jump under way and runs this one; reports what the reader has to know. */
    const run = (
      travel: (jump: ActiveJump, signal: AbortSignal) => Promise<Arrival | void>,
      options: { readonly arrivingAt?: string; readonly onMissing?: () => void } = {},
    ) => {
      const jump: ActiveJump = {
        controller: new AbortController(),
        loading: null,
        arrivingAt: options.arrivingAt,
      };
      active.current = jump;
      const { signal } = jump.controller;
      const failed = (error?: unknown) => {
        const text = now().t("agent.conversation.locateMessageFailed");
        toast.error(error === undefined ? text : errorMessage(error, text));
      };
      // The transcript may have to swap its rows synchronously, which a commit or effect does not allow.
      void Promise.resolve()
        .then(() => {
          signal.throwIfAborted();
          return travel(jump, signal);
        })
        .then((arrival) => {
          if (signal.aborted || arrival !== "missing") return;
          now().jumpBack.discard();
          (options.onMissing ?? failed)();
        })
        .catch((error: unknown) => {
          if (signal.aborted) return;
          now().jumpBack.discard();
          failed(error);
        })
        .finally(() => {
          if (active.current === jump) active.current = null;
        });
    };

    const begin = () => {
      end();
      service.cancelLocate();
      now().onDepart();
    };

    const loadPageAround = async (jump: ActiveJump, messageId: string, signal: AbortSignal) => {
      jump.loading = messageId;
      const outcome = await service.loadMessageContext(messageId, [], signal);
      signal.throwIfAborted();
      if (outcome === "located") return "loaded" as const;
      jump.loading = null;
      return outcome === "missing" ? ("missing" as const) : ("left" as const);
    };

    const revealMessage = async (
      messageId: string,
      signal: AbortSignal,
      reader: ReturnType<typeof watchReader>,
      { locate, alignment, instant, skipHighlight }: Pick<JumpRequest, "locate" | "alignment" | "instant" | "skipHighlight">,
    ): Promise<HTMLElement | null> => {
      const { navigation, transcriptRef, viewportRef } = now();
      const threadId = service.store.thread.id;
      if (!navigation) return null;
      const behavior = instant || prefersReducedMotion() ? "instant" : "smooth";
      const waitForExpanded = transcriptRef.current?.expand(messageId) ?? false;
      const hydrating = transcriptRef.current?.hydrate(messageId, signal);
      const row = await navigation.revealMessage(threadId, messageId, signal, locate, {
        ...(waitForExpanded ? { waitForExpanded } : {}),
        behavior,
        ...(skipHighlight ? { skipHighlight } : {}),
        ...alignment,
      });
      if (!row || signal.aborted) return row;
      now().jumpBack.land();
      if (!(await hydrating) || signal.aborted || reader.moved()) return row;

      // The full text can push the place to land on away: follow it once it is drawn.
      const viewport = viewportRef.current;
      if (viewport && viewport.clientHeight > 0) {
        let current: HTMLElement = row;
        for (let frame = 0; frame < 8; frame += 1) {
          current =
            viewport.querySelector<HTMLElement>(`[data-chat-message="${CSS.escape(messageId)}"]`) ?? current;
          if (
            current.getAttribute("data-body-truncated") !== "true" &&
            !current.querySelector(COLLAPSED_REPLY_SELECTOR)
          ) {
            break;
          }
          await nextFrame();
          if (signal.aborted || reader.moved()) return current;
        }
        if (current.isConnected) {
          const viewportRect = computeEffectiveViewportRect(
            viewport.getBoundingClientRect(),
            readChatDockRect(viewport),
          );
          const targetRect = (locate?.(current) ?? current).getBoundingClientRect();
          if (
            !shouldRunPostHydrateReveal({
              revealDeltaPx: computeRevealScrollDeltaInViewport(viewportRect, targetRect, alignment),
              comfortablyVisible: isTargetComfortablyVisibleInViewport(viewportRect, targetRect),
              hasExplicitAlignmentOrSubtarget: Boolean(locate || alignment),
            })
          ) {
            return current;
          }
        }
      }
      return (
        (await navigation.revealMessage(threadId, messageId, signal, locate, {
          waitForExpanded: true,
          waitForBodyHydrated: true,
          behavior: prefersReducedMotion() ? "instant" : "smooth",
          skipHighlight: true,
          ...alignment,
        })) ?? row
      );
    };

    const land = async (
      place: JumpDestination,
      signal: AbortSignal,
      how: Pick<JumpRequest, "locate" | "alignment" | "instant" | "onLanded" | "skipHighlight">,
    ): Promise<Arrival> => {
      const { attachmentsRef, transcriptRef, viewportRef } = now();
      const reader = watchReader(viewportRef.current);
      try {
        let row: HTMLElement | null | undefined;
        if (place.kind === "message") {
          row = await revealMessage(place.id, signal, reader, how);
        } else {
          const behavior = how.instant || prefersReducedMotion() ? ("instant" as const) : ("smooth" as const);
          transcriptRef.current?.expand(place.id);
          row = await attachmentsRef.current?.reveal(place.id, signal, how.locate, {
            behavior,
            ...(how.skipHighlight ? { skipHighlight: true } : {}),
            ...how.alignment,
          });
          if (row && !signal.aborted) now().jumpBack.land();
        }
        signal.throwIfAborted();
        if (!row) return reader.moved() ? "left" : "missing";
        how.onLanded?.(row);
        return row;
      } finally {
        reader.stop();
      }
    };

    /** Brings the page the target is on, and finds it there. */
    const reach = async (
      jump: ActiveJump,
      { targetId, offPage = "load" }: JumpRequest,
      signal: AbortSignal,
    ): Promise<JumpDestination | "missing" | "left"> => {
      if (offPage !== "load") {
        const wasEarlierPage = Boolean(service.store.historyFocus);
        if (wasEarlierPage) {
          const returned = await service.returnToLatest();
          signal.throwIfAborted();
          if (!returned) return "left";
        }
        const target = parseMessageContextTarget(targetId);
        const isLoaded = service.store.messages.some((message) => matchesMessageContextTarget(message, target));
        if (offPage === "live" || (wasEarlierPage && isLoaded)) {
          if (!destination(targetId)) {
            await now().ensureTargetReady?.(targetId, signal);
            signal.throwIfAborted();
          }
          const place = await whenDrawn(() => {
            const drawn = destination(targetId);
            // The live end is only drawn while the transcript shows its last rows.
            if (!drawn && offPage === "live") now().scrollRestoreRef.current?.snapToLiveTail();
            return drawn;
          }, signal);
          return place ?? "missing";
        }
      }
      if (isDrawnOnlyTarget(targetId)) return "missing";
      const outcome = await loadPageAround(jump, targetId, signal);
      if (outcome !== "loaded") return outcome;
      if (!destination(targetId)) {
        await now().ensureTargetReady?.(targetId, signal);
        signal.throwIfAborted();
      }
      const place = await whenDrawn(() => destination(targetId), signal);
      if (place) return place;
      if (offPage === "live-then-load") service.returnToConversation();
      return "missing";
    };

    /** Takes the reader to a target. */
    const to = (request: JumpRequest) => {
      if (!request.targetId) return;
      begin();
      const { jumpBack, detach } = now();
      if (request.oneWay) jumpBack.discard();
      else jumpBack.capture(request.targetId, request.locate);
      detach();
      run(
        async (jump, signal) => {
          const drawn = destination(request.targetId);
          if (drawn) return land(drawn, signal, request);
          const place = await reach(jump, request, signal);
          jump.loading = null;
          if (typeof place === "string") return place;
          return land(place, signal, { ...request, instant: true });
        },
        { onMissing: request.onMissing },
      );
    };

    /** Takes the reader to a target only if the current page draws it; reports whether it does. */
    const toDrawn = (targetId: string): boolean => {
      const place = destination(targetId);
      if (!place) return false;
      const arrivingAt = active.current?.arrivingAt;
      if (!arrivingAt || destination(arrivingAt)?.id !== place.id) to({ targetId });
      return true;
    };

    /** Puts the view back exactly as the reader left it. Null while the message is not among the drawn ones. */
    const restore = (point: JumpBackPoint) => {
      const { detach, scrollRestoreRef, syncProgrammaticScroll, viewportRef } = now();
      detach();
      const restored = scrollRestoreRef.current?.restorePosition({
        scrollTop: viewportRef.current?.scrollTop ?? 0,
        anchorMessageId: point.messageId,
        anchorOffset: point.offset,
      });
      if (!restored?.hasAnchorInRows) return null;
      syncProgrammaticScroll();
      return restored;
    };

    const isAt = (point: JumpBackPoint): boolean => {
      const viewport = now().viewportRef.current;
      const id = CSS.escape(point.messageId);
      const row = viewport?.querySelector(`[data-chat-message="${id}"], [data-chat-attachment="${id}"]`);
      if (!viewport || !row) return false;
      const offset = row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      return Math.abs(offset - point.offset) <= 1;
    };

    const settleAt = async (point: JumpBackPoint, initiallyAligned: boolean, signal: AbortSignal) => {
      const { jumpBack, transcriptRef, viewportRef } = now();
      let aligned = initiallyAligned;
      if (point.expanded) transcriptRef.current?.expand(point.messageId);
      // The rows below the place may not be drawn yet, or its reply still be folded: both keep the view from reaching it.
      const reader = watchReader(viewportRef.current);
      try {
        for (let frame = 0, still = 0; frame < RESTORE_FRAMES && still < 2; frame += 1) {
          await nextFrame();
          signal.throwIfAborted();
          if (reader.moved()) break;
          if (isAt(point)) {
            aligned = true;
            still += 1;
          } else {
            still = 0;
            if (restore(point)?.anchorAligned) aligned = true;
          }
        }
      } finally {
        reader.stop();
      }
      if (aligned) jumpBack.consume(point);
      jumpBack.land();
    };

    /** Takes the reader back to where the last jump started. */
    const back = () => {
      const point = now().jumpBack.peek();
      if (!point) return;
      begin();
      if (service.store.revealedMessageId && point.messageId !== service.store.revealedMessageId) {
        service.clearRevealedMessage();
      }
      run(async (jump, signal) => {
        const isBack = () => restore(point);
        const first = isBack();
        if (first) return settleAt(point, first.anchorAligned, signal);
        if (!point.historyFocus && service.store.historyFocus) {
          service.returnToConversation();
          const returned = await whenDrawn(isBack, signal);
          if (returned) return settleAt(point, returned.anchorAligned, signal);
        }
        if (!point.historyFocus && isDrawnOnlyTarget(point.messageId)) {
          now().jumpBack.consume(point);
          return;
        }
        // A failure keeps the way back, so the reader can try again.
        const pageId = point.historyFocus ?? point.messageId;
        const outcome = await loadPageAround(jump, pageId, signal);
        if (outcome !== "loaded") return outcome;
        let landed = isBack();
        if (!landed) {
          await now().ensureTargetReady?.(pageId, signal);
          signal.throwIfAborted();
          landed = await whenDrawn(isBack, signal);
        }
        jump.loading = null;
        if (landed) return settleAt(point, landed.anchorAligned, signal);
        // The message itself is gone; its page is as close as it gets.
        now().jumpBack.consume(point);
        const place = destination(pageId);
        return place ? land(place, signal, { instant: true }) : "missing";
      });
    };

    /** Lands where the thread service was asked to go from outside this view. */
    const arrive = (
      targetId: string,
      {
        terms,
        instant,
        quote,
        alignment,
      }: {
        readonly terms: readonly string[];
        readonly instant: boolean;
        readonly quote?: ConversationQuotePayload;
        readonly alignment?: Pick<RevealMessageOptions, "align" | "topOffset">;
      },
    ) => {
      end();
      now().onDepart();
      run(
        async (_jump, signal) => {
          if (!destination(targetId)) {
            await now().ensureTargetReady?.(targetId, signal);
            signal.throwIfAborted();
          }
          const place = await whenDrawn(() => destination(targetId), signal);
          if (!place) return "missing";
          const arrival = await land(place, signal, {
            instant,
            alignment,
            locate: quote
              ? locateQuoteInRow(quote)
              : terms.length
                ? (row) => (firstMatchElement(row, terms) as HTMLElement | null) ?? row
                : undefined,
          });
          if (typeof arrival === "string" || !terms.length) return arrival;
          await new Promise<void>((resolve) => setTimeout(resolve, PAINT_MATCHES_DELAY_MS));
          signal.throwIfAborted();
          const viewport = now().viewportRef.current;
          releaseMatches.current?.();
          releaseMatches.current = viewport ? paintMatches(viewport, terms, { activeMessageId: place.id }) : null;
          return arrival;
        },
        { arrivingAt: targetId },
      );
    };

    const cancel = () => {
      begin();
      now().jumpBack.discard();
    };
    /** Yields an active jump when the reader scrolls the view themselves. */
    const onUserScroll = () => {
      if (!active.current) return;
      end();
      service.cancelLocate();
      now().jumpBack.discard();
    };
    return { to, toDrawn, back, cancel, onUserScroll, arrive, end, destination };
  }, [service]);

  const { threadId, ready, locating, historyFocus, matchTerms, locateQuote, scrollTarget } = state;
  const targetRevision = scrollTarget?.revision;
  const targetMessageId = scrollTarget?.messageId;

  useLayoutEffect(
    () => () => {
      // An arrival cut short by a remount or hiding the pane is still owed to the reader.
      if (active.current?.arrivingAt) seen.current = {};
      engine.end();
    },
    [engine, threadId, visible],
  );
  useEffect(
    () => () => {
      releaseMatches.current?.();
      releaseMatches.current = null;
    },
    [historyFocus, matchTerms, threadId],
  );

  // A page asked for outside this view is on its way: note where the reader is before it is swapped.
  useLayoutEffect(() => {
    if (!visible || !locating || !ready || active.current?.loading) return;
    engine.end();
    jumpBack.capture();
  }, [engine, jumpBack.capture, locating, ready, visible]);

  useLayoutEffect(() => {
    if (!visible) return;
    const last = seen.current.threadId === threadId ? seen.current : {};
    const newTarget = targetMessageId !== undefined && targetRevision !== last.revision;
    const newFocus =
      historyFocus !== undefined &&
      !locating &&
      (historyFocus !== last.focus || matchTerms !== last.terms || locateQuote !== last.quote);
    if (locating && !newTarget) return;
    seen.current = { threadId, revision: targetRevision, focus: historyFocus, terms: matchTerms, quote: locateQuote };
    if (newTarget && scrollTarget) {
      if (active.current?.loading === targetMessageId) {
        active.current.loading = null;
        return;
      }
      if (scrollTarget.oneWay) {
        jumpBack.discard();
      } else if (ready) {
        jumpBack.capture(targetMessageId);
      }
      latest.current.detach();
      engine.arrive(targetMessageId, {
        terms: matchTerms,
        instant: Boolean(scrollTarget.instant),
        quote: locateQuote,
        alignment: scrollTarget.align ? { align: scrollTarget.align } : undefined,
      });
    } else if (newFocus) {
      if (active.current?.loading === historyFocus) {
        active.current.loading = null;
        return;
      }
      engine.arrive(historyFocus, { terms: matchTerms, instant: true, quote: locateQuote });
    }
  }, [engine, historyFocus, jumpBack.capture, locateQuote, locating, matchTerms, ready, targetMessageId, targetRevision, threadId, visible]);

  return {
    to: engine.to,
    /** Where the current page draws a target, or null when it does not. */
    destination: engine.destination,
    toDrawn: engine.toDrawn,
    back: engine.back,
    cancel: engine.cancel,
    onUserScroll: engine.onUserScroll,
    /** The service was asked to go somewhere and the view has not started yet. */
    isArrivalPending:
      scrollTarget !== undefined &&
      (seen.current.threadId !== threadId || scrollTarget.revision !== seen.current.revision),
  };
}
