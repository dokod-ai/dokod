import { useEffect, useRef, useState } from "react";
import type { CatNameCard } from "../domain/assistant-avatar/catNameCard";
import type { FlowSignal } from "../domain/assistant-avatar/flowSignal";
import type { AssistantWorkActivity } from "../domain/assistant-avatar/states";
import { retryDynamicImport } from "../../../shared/preloadableLazy";

/** Passing over the button on the way elsewhere is not an interest in it. */
const DWELL_MS = 200;
/** The desk folds and the paws settle after the last job (Flow blends for 0.56s). */
const SETTLE_MS = 600;
/** The longest ending without a receipt: a failure takes 3.05s, a stop up to 2.69s. */
const ENDING_MS = 3100;
/** Coming home from play takes up to 1.35s after it is switched off. */
const LANDING_MS = 1500;

const loadNameCard = () => import("../domain/assistant-avatar/catNameCard");

/** Nothing is going on, and that is known. An unreadable conversation may still be at work. */
export function isCatAtRest(activity: AssistantWorkActivity, signal: FlowSignal): boolean {
  return activity === "idle" && signal.ready && signal.tool === "idle" && !signal.run &&
    !signal.pending && !signal.submitting && !signal.waiting && !signal.stopping &&
    signal.runningCount === 0;
}

interface CatRest {
  readonly resting: boolean;
  /** The last job is being stopped, was stopped or failed, which the cat acts out. */
  readonly ending: boolean;
  readonly playing: boolean;
}

/**
 * Whether the cat has time for a button being pointed at: nothing goes on, and the last job or
 * trip has been acted out to its end. Anything new ends that in the same render.
 */
function useSettledRest({ resting, ending, playing }: CatRest): boolean {
  const [settled, setSettled] = useState(false);
  const busyUntil = useRef(0);

  // Before the settling below, which may start in the same commit.
  useEffect(() => {
    if (ending) busyUntil.current = performance.now() + ENDING_MS;
  }, [ending]);
  useEffect(() => {
    if (!playing) return;
    return () => {
      busyUntil.current = performance.now() + LANDING_MS;
    };
  }, [playing]);

  const free = resting && !playing;
  useEffect(() => {
    if (!free) return;
    const timer = setTimeout(
      () => setSettled(true),
      Math.max(SETTLE_MS, busyUntil.current - performance.now()),
    );
    return () => {
      clearTimeout(timer);
      setSettled(false);
    };
  }, [free, ending]);
  return free && settled;
}

/**
 * The switches doko plays with while the pointer rests on the button that opens its settings.
 * Only a resting cat has time for them. Work takes them away in the same render, and a job that
 * ends under the pointer finishes its own ending first. The button and its tooltip never wait.
 */
export function useSettingsNameCard({ pointed, ...rest }: CatRest & {
  readonly pointed: boolean;
}): CatNameCard | undefined {
  const [card, setCard] = useState<CatNameCard>();
  const [dwelt, setDwelt] = useState(false);
  const settled = useSettledRest(rest);

  useEffect(() => {
    if (!pointed) return;
    const timer = setTimeout(() => setDwelt(true), DWELL_MS);
    return () => {
      clearTimeout(timer);
      setDwelt(false);
    };
  }, [pointed]);

  const wanted = pointed && rest.resting && !rest.playing;
  useEffect(() => {
    if (!wanted || card) return;
    let cancelled = false;
    void retryDynamicImport(loadNameCard).then(
      ({ createCatNameCard }) => {
        if (!cancelled) setCard(createCatNameCard());
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [card, wanted]);

  return wanted && dwelt && settled ? card : undefined;
}
