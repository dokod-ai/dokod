import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type JSX
} from "react";

import { cn } from "#lib/utils";
import { prefersReducedMotion } from "../../motion/helpers";

export type RollingNumberDirection = "up" | "down";

type RollingBump = "up-a" | "up-b" | "down-a" | "down-b";

export interface RollingNumberState {
  readonly current: string;
  readonly previous: string | null;
  readonly direction: RollingNumberDirection | null;
  readonly bump: RollingBump | null;
  readonly seq: number;
}

export interface RollingNumberTransitionInput {
  readonly state: RollingNumberState;
  readonly prevDisplay: string;
  readonly prevComparable: number | null;
  readonly prevIdentityKey: unknown;
  readonly nextDisplay: string;
  readonly nextComparable: number | null;
  readonly nextIdentityKey: unknown;
  readonly bump: boolean;
  readonly reducedMotion: boolean;
}

export interface RollingNumberTransitionResult {
  readonly state: RollingNumberState;
  readonly shouldScheduleSettle: boolean;
  readonly shouldClearTimer: boolean;
}

export interface RollingNumberProps {
  /** Current numeric or pre-formatted value to display. */
  value: number | string;
  /** Optional explicit numeric value used to determine up/down roll direction when `value` is formatted (e.g. "99+" or "1,250"). */
  numericValue?: number;
  /** Optional formatter applied when `value` is a number (e.g. `(n) => n > 99 ? "99+" : String(n)`). */
  format?: (value: number) => string;
  /**
   * Optional identity key scoping which entity/context this value belongs to
   * (e.g. `threadId`, `computerId`, or a per-entity service instance). When
   * `identityKey` changes, the displayed value updates immediately without
   * triggering a rolling or bump animation.
   */
  identityKey?: unknown;
  /** Optional subtle scale bump on change (1.04 up / 0.96 down), suited for standalone pill badges. */
  bump?: boolean;
  /** Additional classes for typography, color, or spacing. `tabular-nums` is always enforced. */
  className?: string;
  /** Accessible label override; outgoing animation spans are always `aria-hidden`. */
  ariaLabel?: string;
  /** Optional test identifier forwarded as `data-testid`. */
  testId?: string;
}

export type RollingTextSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "number"; readonly text: string; readonly slot: number };

export interface RollingTextProps {
  /** Localized text containing one or more dynamic numeric runs (e.g. "已启用 3 / 5", "12 files changed"). */
  text: string;
  /**
   * Optional identity key forwarded to every embedded `RollingNumber` run.
   * Changing `identityKey` updates all numeric segments immediately without
   * triggering a rolling animation.
   */
  identityKey?: unknown;
  /** Optional wrapper className. When omitted, renders a Fragment so parent flex/truncate layout stays untouched. */
  className?: string;
  /** Optional className forwarded to each rolling numeric run. */
  numberClassName?: string;
}

const ROLL_SETTLE_MS = 260;
const NUMERIC_TOKEN_RE = /\d+(?:[.,\u00a0\u202f]\d+)*/g;
const GROUPED_COMMAS_RE = /^\d{1,3}(?:,\d{3})+$/;
const GROUPED_DOTS_RE = /^\d{1,3}(?:\.\d{3}){2,}$/;

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Extracts a comparable finite number from a numeric or localized string
 * (handling commas, decimal dots/commas, NBSP grouping, leading +/-, trailing % or +).
 */
export function parseComparableNumber(raw: number | string): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const sign = trimmed.startsWith("-") ? -1 : 1;
  const unsigned = trimmed.replace(/^[+-]\s*/, "").replace(/[%+]+$/, "").trim();
  const match = unsigned.match(/\d+(?:[.,\s\u00a0\u202f_]\d+)*/);
  if (!match) return null;

  const token = match[0].replace(/[\s\u00a0\u202f_]+/g, "");
  let normalized = token;

  const hasComma = token.includes(",");
  const hasDot = token.includes(".");

  if (hasComma && hasDot) {
    // Whichever separator appears last acts as the decimal point.
    if (token.lastIndexOf(",") > token.lastIndexOf(".")) {
      normalized = token.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = token.replace(/,/g, "");
    }
  } else if (hasComma) {
    if (GROUPED_COMMAS_RE.test(token) || (token.match(/,/g)?.length ?? 0) > 1) {
      normalized = token.replace(/,/g, "");
    } else {
      normalized = token.replace(",", ".");
    }
  } else if (hasDot) {
    if (GROUPED_DOTS_RE.test(token)) {
      normalized = token.replace(/\./g, "");
    }
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? sign * parsed : null;
}

/**
 * Resolves vertical rolling direction ("up" on increase, "down" on decrease).
 */
export function resolveRollingDirection(
  previous: number | string,
  next: number | string,
  previousNumeric?: number | null,
  nextNumeric?: number | null
): RollingNumberDirection {
  const prevVal =
    typeof previousNumeric === "number" && Number.isFinite(previousNumeric)
      ? previousNumeric
      : parseComparableNumber(previous);
  const nextVal =
    typeof nextNumeric === "number" && Number.isFinite(nextNumeric)
      ? nextNumeric
      : parseComparableNumber(next);

  if (prevVal !== null && nextVal !== null) {
    return nextVal >= prevVal ? "up" : "down";
  }
  return "up";
}

/**
 * Splits a localized counter string into alternating static text and numeric runs,
 * assigning each numeric run a stable positional slot so surrounding plural/word
 * changes never unmount the rolling counter.
 */
export function splitRollingTextSegments(
  text: string
): ReadonlyArray<RollingTextSegment> {
  if (!text) return [];
  const segments: RollingTextSegment[] = [];
  let lastIndex = 0;
  let slot = 0;

  NUMERIC_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NUMERIC_TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    const token = match[0];
    if (start > lastIndex) {
      segments.push({ kind: "text", text: text.slice(lastIndex, start) });
    }
    segments.push({ kind: "number", text: token, slot });
    slot += 1;
    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: "text", text: text.slice(lastIndex) });
  }

  return segments;
}

function resolveRollingTransitionPlan(
  prevDisplay: string,
  nextDisplay: string,
  prevIdentityKey: unknown,
  nextIdentityKey: unknown,
  reducedMotion: boolean
): {
  readonly identityChanged: boolean;
  readonly displayChanged: boolean;
  readonly shouldClearTimer: boolean;
  readonly shouldScheduleSettle: boolean;
} {
  const identityChanged = !Object.is(prevIdentityKey, nextIdentityKey);
  const displayChanged = !Object.is(prevDisplay, nextDisplay);
  if (identityChanged) {
    return {
      identityChanged: true,
      displayChanged,
      shouldClearTimer: true,
      shouldScheduleSettle: false
    };
  }
  if (!displayChanged) {
    return {
      identityChanged: false,
      displayChanged: false,
      shouldClearTimer: false,
      shouldScheduleSettle: false
    };
  }
  return {
    identityChanged: false,
    displayChanged: true,
    shouldClearTimer: true,
    shouldScheduleSettle: !reducedMotion
  };
}

/**
 * Pure state transition for `RollingNumber`.
 * When `identityKey` changes, snaps to `nextDisplay` without rolling or bump
 * animation and aborts any in-flight transition from the previous entity.
 */
export function transitionRollingNumberState({
  state,
  prevDisplay,
  prevComparable,
  prevIdentityKey,
  nextDisplay,
  nextComparable,
  nextIdentityKey,
  bump,
  reducedMotion
}: RollingNumberTransitionInput): RollingNumberTransitionResult {
  const plan = resolveRollingTransitionPlan(
    prevDisplay,
    nextDisplay,
    prevIdentityKey,
    nextIdentityKey,
    reducedMotion
  );

  if (plan.identityChanged) {
    const alreadySettledAtNext =
      state.previous === null &&
      state.direction === null &&
      state.bump === null &&
      Object.is(state.current, nextDisplay);
    return {
      state: alreadySettledAtNext
        ? state
        : {
            current: nextDisplay,
            previous: null,
            direction: null,
            bump: null,
            seq: state.seq + 1
          },
      shouldScheduleSettle: plan.shouldScheduleSettle,
      shouldClearTimer: plan.shouldClearTimer
    };
  }

  if (!plan.displayChanged) {
    return {
      state,
      shouldScheduleSettle: plan.shouldScheduleSettle,
      shouldClearTimer: plan.shouldClearTimer
    };
  }

  if (!plan.shouldScheduleSettle) {
    return {
      state: {
        current: nextDisplay,
        previous: null,
        direction: null,
        bump: null,
        seq: state.seq + 1
      },
      shouldScheduleSettle: plan.shouldScheduleSettle,
      shouldClearTimer: plan.shouldClearTimer
    };
  }

  const direction = resolveRollingDirection(
    prevDisplay,
    nextDisplay,
    prevComparable,
    nextComparable
  );
  const nextSeq = state.seq + 1;
  const nextBump: RollingBump | null = bump
    ? direction === "up"
      ? nextSeq % 2 === 0
        ? "up-a"
        : "up-b"
      : nextSeq % 2 === 0
        ? "down-a"
        : "down-b"
    : null;

  return {
    state: {
      current: nextDisplay,
      previous: prevDisplay,
      direction,
      bump: nextBump,
      seq: nextSeq
    },
    shouldScheduleSettle: plan.shouldScheduleSettle,
    shouldClearTimer: plan.shouldClearTimer
  };
}

/**
 * Shared directional rolling numeric readout matching SegmentBarCount's
 * vertical-slot animation. Renders initial values immediately without a fake
 * 0-to-N intro, enforces `tabular-nums`, keeps outgoing digits `aria-hidden`,
 * and respects `prefers-reduced-motion: reduce`.
 */
function RollingNumber({
  value,
  numericValue,
  format,
  identityKey,
  bump = false,
  className,
  ariaLabel,
  testId
}: RollingNumberProps): JSX.Element {
  const displayText =
    typeof value === "number" && format ? format(value) : String(value);
  const comparableValue =
    typeof numericValue === "number" && Number.isFinite(numericValue)
      ? numericValue
      : parseComparableNumber(value);

  const [state, setState] = useState<RollingNumberState>(() => ({
    current: displayText,
    previous: null,
    direction: null,
    bump: null,
    seq: 0
  }));

  const prevDisplayRef = useRef<string>(displayText);
  const prevComparableRef = useRef<number | null>(comparableValue);
  const prevIdentityRef = useRef<unknown>(identityKey);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useIsomorphicLayoutEffect(() => {
    const prevDisplay = prevDisplayRef.current;
    const prevComparable = prevComparableRef.current;
    const prevIdentityKey = prevIdentityRef.current;
    prevDisplayRef.current = displayText;
    prevComparableRef.current = comparableValue;
    prevIdentityRef.current = identityKey;

    const reducedMotion = prefersReducedMotion();
    const plan = resolveRollingTransitionPlan(
      prevDisplay,
      displayText,
      prevIdentityKey,
      identityKey,
      reducedMotion
    );
    if (!plan.identityChanged && !plan.displayChanged) return;

    if (plan.shouldClearTimer && timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    setState((current) =>
      transitionRollingNumberState({
        state: current,
        prevDisplay,
        prevComparable,
        prevIdentityKey,
        nextDisplay: displayText,
        nextComparable: comparableValue,
        nextIdentityKey: identityKey,
        bump,
        reducedMotion
      }).state
    );

    if (!plan.shouldScheduleSettle) return;

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setState((current) =>
        current.previous !== null || current.bump !== null
          ? {
              ...current,
              previous: null,
              direction: null,
              bump: null
            }
          : current
      );
    }, ROLL_SETTLE_MS);
  }, [displayText, comparableValue, bump, identityKey]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    []
  );

  const isRolling = state.previous !== null && state.direction !== null;

  return (
    <span
      aria-label={ariaLabel}
      className={cn("dokod-rolling-number", className)}
      data-bump={state.bump ?? undefined}
      data-rolling={isRolling ? state.direction : undefined}
      data-slot="rolling-number"
      data-testid={testId}
    >
      {isRolling ? (
        <span
          key={`out-${state.seq}`}
          aria-hidden="true"
          className={`dokod-rolling-number-digit is-out is-${state.direction}`}
        >
          {state.previous}
        </span>
      ) : null}
      <span
        key={`in-${state.seq}`}
        className={cn(
          "dokod-rolling-number-digit",
          isRolling && `is-in is-${state.direction}`
        )}
      >
        {state.current}
      </span>
    </span>
  );
}

/**
 * Renders a localized counter string where each embedded numeric run rolls
 * smoothly on change while surrounding words remain static across all locales.
 */
function RollingText({
  text,
  identityKey,
  className,
  numberClassName
}: RollingTextProps): JSX.Element {
  const segments = splitRollingTextSegments(text);
  let textIndex = 0;

  const content = segments.map((segment) => {
    if (segment.kind === "number") {
      return (
        <RollingNumber
          key={`n-${segment.slot}`}
          value={segment.text}
          identityKey={identityKey}
          className={numberClassName}
        />
      );
    }
    const key = `t-${textIndex}`;
    textIndex += 1;
    return <Fragment key={key}>{segment.text}</Fragment>;
  });

  if (className) {
    return (
      <span className={className} data-slot="rolling-text">
        {content}
      </span>
    );
  }

  return <>{content}</>;
}

export { RollingNumber, RollingText };
