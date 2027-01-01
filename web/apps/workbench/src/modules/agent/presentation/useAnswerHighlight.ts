import { useEffect, useRef, type RefObject } from "react";
import { createChoiceHoverIntentController } from "../../../shared/chat/markdown/choiceHoverIntent";
import type { ConversationTaskTrace } from "../domain/taskContext";

const OWN_MESSAGE = ".chat-user[data-message-id]";
/** The buttons beside a message, and what inside it points at something else. */
const NOT_THE_MESSAGE = ".chat-message-footer, [data-reply-quote], a, button, .chat-thread-mention";
/** The pointer often rests on a message on its way elsewhere, so it takes longer than on a choice. */
const REST_MS = 200;

/** The own message `target` belongs to; `null` beside it and on what has a meaning of its own. */
function ownMessageId(target: EventTarget | null): string | null {
  if (!(target instanceof Element) || target.closest(NOT_THE_MESSAGE)) return null;
  const message = target.closest(".chat-input-bubble")?.closest<HTMLElement>(OWN_MESSAGE);
  return message?.dataset.messageId ?? null;
}

/**
 * While the pointer rests on one of the user's own messages, marks the replies that name it as
 * what they answer. A reply right below its message names none, and stays as it is. Nothing
 * scrolls. One set of listeners serves the whole conversation, and the elements are written to
 * directly: a hover must not render the messages again.
 */
export function useAnswerHighlight(
  rootRef: RefObject<HTMLElement | null>,
  trace: ConversationTaskTrace | null,
): void {
  const enabled = trace !== null;
  const traceRef = useRef(trace);
  traceRef.current = trace;
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !enabled) return;
    let marked: HTMLElement[] = [];
    const intent = createChoiceHoverIntentController<string, null>({
      getKey: (messageId) => messageId,
      enterDelayMs: REST_MS,
      switchDelayMs: REST_MS,
      onActiveChange: (messageId) => {
        for (const element of marked) delete element.dataset.linkedHighlight;
        marked = messageId
          ? [
              ...Array.from(
                root.querySelectorAll(`[data-answered-message-id="${CSS.escape(messageId)}"]`),
                (origin) => origin.closest<HTMLElement>(".chat-markdown"),
              ),
              ...Array.from(traceRef.current?.byMessageId ?? [])
                .filter(([, reply]) => reply.answeredMessageIds?.includes(messageId))
                .map(([replyId]) =>
                  root.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(replyId)}"] .chat-markdown`),
                ),
            ].filter((reply) => reply !== null)
          : [];
        for (const element of marked) element.dataset.linkedHighlight = "true";
      },
    });

    const onPointerOver = (event: PointerEvent) => {
      const messageId =
        event.pointerType === "mouse" && event.buttons === 0 ? ownMessageId(event.target) : null;
      if (messageId) intent.pointerEnter(messageId, null);
      else intent.pointerLeave();
    };
    const hold = () => intent.pointerMove();
    const leave = () => intent.pointerLeave();
    const clear = () => intent.clearImmediately();
    root.addEventListener("pointerover", onPointerOver);
    root.addEventListener("pointermove", hold, { passive: true });
    root.addEventListener("scroll", hold, { capture: true, passive: true });
    root.addEventListener("pointerleave", leave);
    root.addEventListener("pointerdown", clear);
    return () => {
      root.removeEventListener("pointerover", onPointerOver);
      root.removeEventListener("pointermove", hold);
      root.removeEventListener("scroll", hold, { capture: true });
      root.removeEventListener("pointerleave", leave);
      root.removeEventListener("pointerdown", clear);
      intent.dispose();
    };
  }, [enabled, rootRef]);
}
