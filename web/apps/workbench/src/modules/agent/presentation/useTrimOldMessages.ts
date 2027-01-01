import { useEffect, useRef, type RefObject } from "react";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation";
import { isElementOrAncestorInert } from "../../../shared/chat/unreadAssistantReplyState";
import type { ThreadService } from "../contract";
import type { UnseenChoicePosition } from "../domain/unseenChoices";
import type { ThreadConversationLiveScrollState } from "./useThreadConversationScroll";

/** How long the conversation stays untouched before its early messages are let go. */
const TRIM_IDLE_MS = 1_200;

interface AnchoredAttachment {
  readonly id: string;
  readonly anchorRunId: string | null;
  readonly anchorOrdinal?: number;
}

interface TrimOldMessagesInput {
  readonly service: ThreadService;
  readonly visible: boolean;
  /** At the end, with nothing unread, awaited, or being jumped to. */
  readonly settled: boolean;
  /** The messages this view last drew from the service. */
  readonly drawnMessages: readonly { readonly id: string; readonly runId: string; readonly ordinal: string }[];
  readonly renderedMessages: readonly DokodTranscriptMessage[];
  /** Replies and cards drawn between the messages, each held by a message or its round. */
  readonly attachments: readonly AnchoredAttachment[];
  readonly workDispatches: readonly {
    readonly sourceRunId: string;
    readonly lastRun?: { readonly sourceRunId?: string } | null;
  }[];
  readonly channelReplies: readonly { readonly runId: string }[];
  readonly unseenChoices: readonly UnseenChoicePosition[];
  readonly viewportRef: RefObject<HTMLElement | null>;
  readonly getLiveScrollState: () => ThreadConversationLiveScrollState;
}

function hasSelectionIn(viewport: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return false;
  for (let index = 0; index < selection.rangeCount; index += 1) {
    if (selection.getRangeAt(index).intersectsNode(viewport)) return true;
  }
  return false;
}

/** The ordinal the held messages must still reach back to, so that all that goes is a full screen above the reader. */
function earliestNeededOrdinal(
  viewport: HTMLElement,
  { renderedMessages, attachments, unseenChoices }: TrimOldMessagesInput,
  firstOrdinalByRun: ReadonlyMap<string, number>,
): number {
  const farAbove = viewport.getBoundingClientRect().top - viewport.clientHeight;
  const indexById = new Map(renderedMessages.map(({ id }, index) => [id, index]));
  const ordinalAt = (index: number) => Number(renderedMessages[index]?.ordinal ?? 0);
  const drawn = [...viewport.querySelectorAll<HTMLElement>("[data-chat-message]")].flatMap((element) => {
    const index = indexById.get(element.dataset.chatMessage ?? "");
    return index === undefined ? [] : [{ element, index }];
  });
  // Replies and cards of early rounds sit right above a message, but never above a memory notice.
  const above = drawn.findLast(
    ({ element, index }) =>
      !renderedMessages[index]!.semantics?.memorySync && element.getBoundingClientRect().top <= farAbove,
  );
  const needed: number[] = [];
  if (above) {
    needed.push(ordinalAt(above.index));
  } else {
    // When the drawn rows start later in the conversation, everything before them takes no space.
    const row = drawn[0]?.element.closest<HTMLElement>("[data-index]");
    const startsLater = row && row.dataset.index !== "0" && !row.previousElementSibling?.matches("[data-index]");
    needed.push(startsLater ? ordinalAt(drawn[0]!.index - 1) : 0);
  }
  for (const { index, slot } of unseenChoices) {
    if (index < renderedMessages.length) needed.push(ordinalAt(slot < 0 ? index - 1 : index));
  }
  const attachmentById = new Map(attachments.map((attachment) => [attachment.id, attachment]));
  for (const element of viewport.querySelectorAll<HTMLElement>("[data-chat-attachment]")) {
    const attachment = attachmentById.get(element.dataset.chatAttachment ?? "");
    if (!attachment || element.getBoundingClientRect().bottom <= farAbove) continue;
    needed.push(attachment.anchorOrdinal ?? Infinity, firstOrdinalByRun.get(attachment.anchorRunId ?? "") ?? Infinity);
  }
  return Math.min(...needed);
}

/** Lets the service drop early messages of a conversation left open at its end, once nobody needs them on screen. */
export function useTrimOldMessages(input: TrimOldMessagesInput): void {
  const { service, visible, settled, drawnMessages } = input;
  const latest = useRef(input);
  latest.current = input;

  useEffect(
    () =>
      service.guardTrim(() => {
        const { visible, settled, drawnMessages, viewportRef, getLiveScrollState } = latest.current;
        const viewport = viewportRef.current;
        if (!visible || !settled || !viewport || viewport.clientHeight <= 0) return null;
        const held = service.store.messages;
        if (drawnMessages.length !== held.length || drawnMessages.at(-1)?.id !== held.at(-1)?.id) return null;
        const live = getLiveScrollState();
        if (
          !live.isAtLiveBottom || live.isChasing || live.isSmoothJumping || live.isTopAnchored ||
          live.isUserInteracting || live.scrolledPastScreen || live.hasLaterRows ||
          hasSelectionIn(viewport) || isElementOrAncestorInert(viewport)
        ) {
          return null;
        }
        const firstOrdinalByRun = new Map<string, number>();
        for (const { runId, ordinal } of drawnMessages) {
          if (runId && !firstOrdinalByRun.has(runId)) firstOrdinalByRun.set(runId, Number(ordinal));
        }
        const needed = earliestNeededOrdinal(viewport, latest.current, firstOrdinalByRun);

        // A task's entry moves to the round that last used it; without a reply there, it would appear on its own.
        const { renderedMessages, workDispatches, channelReplies } = latest.current;
        const orderByRun = new Map(service.store.runs.map(({ run }) => [run.id, Number(run.order)]));
        const answeredRunIds = new Set(channelReplies.map(({ runId }) => runId));
        for (const { runId, role, kind, child } of renderedMessages) {
          if (role === "assistant" && kind === "text" && !child?.agentSessionId) answeredRunIds.add(runId);
        }
        const entryMoves = workDispatches.flatMap(({ sourceRunId, lastRun }) => {
          const from = orderByRun.get(sourceRunId);
          const to = orderByRun.get(lastRun?.sourceRunId ?? "");
          return from === undefined || to === undefined || answeredRunIds.has(lastRun!.sourceRunId!) ? [] : [{ from, to }];
        });
        return (first) => {
          const order = orderByRun.get(first.runId) ?? 0;
          return Number(first.ordinal) <= needed && !entryMoves.some(({ from, to }) => from < order && order <= to);
        };
      }),
    [service],
  );

  useEffect(() => {
    if (!visible || !settled || !service.trimDue) return;
    const timer = window.setTimeout(() => void service.trimOldMessages(), TRIM_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [drawnMessages, service, settled, visible]);
}
