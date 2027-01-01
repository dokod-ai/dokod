import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** Exceeds enter delay (25ms) + duration (200ms) so the exit node unmounts only after landing. */
export const LIVE_WORK_STATUS_SETTLE_MS = 250;

export interface LiveWorkStatusTransitionState {
  readonly current: string;
  readonly previous: string | null;
  readonly seq: number;
}

export interface LiveWorkStatusTransitionPlan {
  readonly identityChanged: boolean;
  readonly labelChanged: boolean;
  readonly shouldScheduleSettle: boolean;
  readonly shouldClearTimer: boolean;
}

export function resolveLiveWorkStatusTransitionPlan(
  prevLabel: string,
  nextLabel: string,
  prevIdentityKey: unknown,
  nextIdentityKey: unknown,
  reducedMotion: boolean,
): LiveWorkStatusTransitionPlan {
  const identityChanged = !Object.is(prevIdentityKey, nextIdentityKey);
  if (identityChanged) {
    return {
      identityChanged: true,
      labelChanged: false,
      shouldScheduleSettle: false,
      shouldClearTimer: true,
    };
  }
  const labelChanged = !Object.is(prevLabel, nextLabel);
  if (!labelChanged) {
    return {
      identityChanged: false,
      labelChanged: false,
      shouldScheduleSettle: false,
      shouldClearTimer: false,
    };
  }
  const shouldAnimate = !reducedMotion && Boolean(prevLabel) && Boolean(nextLabel);
  return {
    identityChanged: false,
    labelChanged: true,
    shouldScheduleSettle: shouldAnimate,
    shouldClearTimer: true,
  };
}

export function transitionLiveWorkStatusState(params: {
  readonly state: LiveWorkStatusTransitionState;
  readonly prevLabel: string;
  readonly prevIdentityKey: unknown;
  readonly nextLabel: string;
  readonly nextIdentityKey: unknown;
  readonly reducedMotion: boolean;
}): LiveWorkStatusTransitionState {
  const {
    state,
    prevLabel,
    prevIdentityKey,
    nextLabel,
    nextIdentityKey,
    reducedMotion,
  } = params;

  const plan = resolveLiveWorkStatusTransitionPlan(
    prevLabel,
    nextLabel,
    prevIdentityKey,
    nextIdentityKey,
    reducedMotion,
  );

  if (plan.identityChanged) {
    if (state.previous === null && Object.is(state.current, nextLabel)) {
      return state;
    }
    return {
      current: nextLabel,
      previous: null,
      seq: state.seq + 1,
    };
  }

  if (!plan.labelChanged) {
    return state;
  }

  if (!plan.shouldScheduleSettle) {
    return {
      current: nextLabel,
      previous: null,
      seq: state.seq + 1,
    };
  }

  return {
    current: nextLabel,
    previous: prevLabel,
    seq: state.seq + 1,
  };
}

/**
 * Tracks outgoing/incoming Worker status labels so vertical slide transitions
 * survive wrapper swaps (e.g. `canExpand` flipping `<div>` -> `<button>` on the
 * first tool call of a Run) while honoring `prefers-reduced-motion: reduce`.
 */
export function useLiveWorkStatusTransition(
  label: string,
  identityKey?: unknown,
): LiveWorkStatusTransitionState {
  const [state, setState] = useState<LiveWorkStatusTransitionState>(() => ({
    current: label,
    previous: null,
    seq: 0,
  }));

  const prevLabelRef = useRef<string>(label);
  const prevIdentityRef = useRef<unknown>(identityKey);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useIsomorphicLayoutEffect(() => {
    const prevLabel = prevLabelRef.current;
    const prevIdentityKey = prevIdentityRef.current;
    prevLabelRef.current = label;
    prevIdentityRef.current = identityKey;

    const reducedMotion = prefersReducedMotion();
    const plan = resolveLiveWorkStatusTransitionPlan(
      prevLabel,
      label,
      prevIdentityKey,
      identityKey,
      reducedMotion,
    );
    if (!plan.identityChanged && !plan.labelChanged) return;

    if (plan.shouldClearTimer && timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    setState((current) =>
      transitionLiveWorkStatusState({
        state: current,
        prevLabel,
        prevIdentityKey,
        nextLabel: label,
        nextIdentityKey: identityKey,
        reducedMotion,
      }),
    );

    if (!plan.shouldScheduleSettle) return;

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setState((current) =>
        current.previous !== null ? { ...current, previous: null } : current,
      );
    }, LIVE_WORK_STATUS_SETTLE_MS);
  }, [label, identityKey]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  return state;
}

export function LiveWorkStatusLabel({
  transition,
}: {
  readonly transition: LiveWorkStatusTransitionState;
}) {
  const isTransitioning = transition.previous !== null;

  return (
    <span
      className="chat-worklog-row__label chat-worklog-row__label--shine chat-worklog-row__label--slot"
      data-transitioning={isTransitioning ? "true" : undefined}
    >
      {isTransitioning ? (
        <span
          key={`out-${transition.seq}`}
          className="chat-worklog-row__label-item chat-worklog-row__label-item--exit"
          aria-hidden="true"
        >
          {transition.previous}
        </span>
      ) : null}
      <span
        key={`in-${transition.seq}`}
        className={
          isTransitioning
            ? "chat-worklog-row__label-item chat-worklog-row__label-item--enter"
            : "chat-worklog-row__label-item"
        }
      >
        {transition.current}
      </span>
    </span>
  );
}
