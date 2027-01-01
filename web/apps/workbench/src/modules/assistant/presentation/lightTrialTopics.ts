import { useEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import type { InlineChoiceItem } from "../../../shared/chat/inlineChoices";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import {
  isLightTrialTopicId,
  lightTrialTopicsAfter,
  type LightTrialTopicId,
  type LightTrialTurn,
} from "../domain/lightTrialConversation";

const TOPIC_TRANSLATION_KEYS: Readonly<Record<LightTrialTopicId, string>> = {
  "topic-parallel": "assistant.opening.trial.topics.parallel",
  "topic-keep-running": "assistant.opening.trial.topics.keepRunning",
  "topic-any-computer": "assistant.opening.trial.topics.anyComputer",
  "topic-save-cost": "assistant.opening.trial.topics.saveCost",
};

const DEMO_DELAY_MS = 700;
const DEMO_HOLD_MS = 2200;

export const topicChoices = preloadableLazy(async () => ({
  default: (await import("../../../shared/chat/markdown/ChatMarkdownGalleryAndChoices"))
    .ChatInlineChoices,
}));

export const topicQuoteOverlay = preloadableLazy(async () => ({
  default: (await import("../../../shared/chat/markdown/ChatChoiceHighlightOverlay"))
    .ChatChoiceHighlightOverlay,
}));

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface LightTrialTopicChoice extends InlineChoiceItem {
  readonly id: LightTrialTopicId;
}

export function lightTrialTopicReply(id: LightTrialTopicId, t: Translate): string {
  return t(`${TOPIC_TRANSLATION_KEYS[id]}.reply`);
}

/** The question that ends the reply while there are topics left to offer. */
export function lightTrialTopicQuestion(
  turns: readonly LightTrialTurn[],
  index: number,
  t: Translate,
): string {
  if (lightTrialTopicsAfter(turns, index).length === 0) return "";
  return t(
    isLightTrialTopicId(turns[index]?.replyVariant)
      ? "assistant.opening.trial.topics.askNext"
      : "assistant.opening.trial.topics.ask",
  );
}

/**
 * The topics offered below a turn, each quoting its paragraph of the introduction. A language whose introduction
 * does not contain the quote uses the bold heading of that paragraph.
 */
export function lightTrialTopicChoices(
  turns: readonly LightTrialTurn[],
  index: number,
  t: Translate,
): readonly LightTrialTopicChoice[] {
  const ids = lightTrialTopicsAfter(turns, index);
  if (ids.length === 0) return [];
  const paragraphs = t("assistant.opening.trial.replies.casualChat")
    .split("\n")
    .filter((line) => line.startsWith("- "));
  const allIds = Object.keys(TOPIC_TRANSLATION_KEYS);
  return ids.map((id) => {
    const paragraph = paragraphs[allIds.indexOf(id)] ?? "";
    const wanted = t(`${TOPIC_TRANSLATION_KEYS[id]}.quote`);
    const quote = paragraph.includes(wanted)
      ? wanted
      : /\*\*([^*]+)\*\*/.exec(paragraph)?.[1];
    return {
      id,
      label: t(`${TOPIC_TRANSLATION_KEYS[id]}.label`),
      ...(quote ? { quote } : {}),
    };
  });
}

const demonstratedTurns = new WeakSet<LightTrialTurn>();

/**
 * Shows once, by itself, what hovering a choice does. `turn` is the introduction while it is the latest turn;
 * anything the user does from then on calls it off.
 */
export function useTopicQuoteDemo({
  turn,
  ready,
  groupRef,
  choice,
  onHover,
}: {
  turn: LightTrialTurn | null;
  ready: boolean;
  groupRef: RefObject<HTMLElement | null>;
  choice: InlineChoiceItem | undefined;
  onHover: (choice: InlineChoiceItem | null, anchor?: HTMLElement | null) => void;
}): void {
  const choiceRef = useRef(choice);
  choiceRef.current = choice;
  useEffect(() => {
    if (!turn || turn.settled || demonstratedTurns.has(turn) || prefersReducedMotion()) return;
    let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
    let stopped = false;
    let anchor: HTMLElement | null = null;
    const actions = ["keydown", "beforeinput", "pointerdown"] as const;
    const end = () => {
      stopped = true;
      for (const type of actions) document.removeEventListener(type, callOff, true);
      document.removeEventListener("pointerover", handlePointerOver, true);
      globalThis.clearTimeout(timer);
      if (!anchor) return;
      anchor.removeAttribute("data-quote-card-open");
      anchor = null;
      onHover(null);
    };
    const callOff = () => {
      demonstratedTurns.add(turn);
      end();
    };
    const handlePointerOver = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".chat-inline-choices, .chat-choice-quote-card")
      ) {
        callOff();
      }
    };
    const play = () => {
      const group = groupRef.current;
      const first = group?.querySelector<HTMLElement>(".chat-inline-choices__option");
      demonstratedTurns.add(turn);
      if (!group || !first || !choiceRef.current?.quote) return end();
      if (document.hidden || prefersReducedMotion()) return end();
      if (group.matches(":hover, :focus-within")) return end();
      anchor = first;
      // The look a choice has while the pointer is on its quote.
      first.setAttribute("data-quote-card-open", "true");
      onHover(choiceRef.current, first);
      timer = globalThis.setTimeout(end, DEMO_HOLD_MS);
    };
    if (ready) {
      void Promise.all([topicChoices.preload(), topicQuoteOverlay.preload()]).then(
        () => {
          if (!stopped) timer = globalThis.setTimeout(play, DEMO_DELAY_MS);
        },
        () => undefined,
      );
    }
    for (const type of actions) document.addEventListener(type, callOff, true);
    document.addEventListener("pointerover", handlePointerOver, true);
    return end;
  }, [groupRef, onHover, ready, turn]);
}
