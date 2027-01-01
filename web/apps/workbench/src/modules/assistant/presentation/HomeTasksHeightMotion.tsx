import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type TransitionEvent as ReactTransitionEvent,
} from "react";

export type HeightPresencePhase = "entering" | "present" | "exiting";

export interface HeightPresenceItem<T> {
  readonly id: string;
  readonly entry: T;
  readonly phase: HeightPresencePhase;
}

export interface HeightPresenceListResult<T> {
  readonly items: readonly HeightPresenceItem<T>[];
  readonly finishExit: (id: string) => void;
}

export interface HeightPresenceSectionResult<T> {
  readonly mounted: boolean;
  readonly phase: HeightPresencePhase;
  readonly snapshot: T;
  readonly finishExit: () => void;
}

/**
 * Safety timeout slightly above `--duration-surface` (200ms) so exiting height
 * slots still unmount cleanly if a tab is backgrounded or a transition cancels.
 */
const HEIGHT_MOTION_EXIT_FALLBACK_MS = 260;

/**
 * Bulk updates (e.g. initial reconnect hydration or archive-all) snap directly
 * instead of animating dozens of rows at once.
 */
const MAX_ANIMATED_ROW_DELTA = 4;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

interface ListPresenceState<T> {
  readonly items: readonly HeightPresenceItem<T>[];
  readonly lastEntries: readonly T[];
  readonly lastEnabled: boolean;
  readonly lastSuppressNewMotion: boolean;
  readonly lastPaginationLoading: boolean;
  readonly armed: boolean;
}

function buildImmediateList<T>(
  entries: readonly T[],
  getId: (entry: T) => string,
): readonly HeightPresenceItem<T>[] {
  return entries.map((entry) => ({
    id: getId(entry),
    entry,
    phase: "present",
  }));
}

function reconcileListPresence<T>(
  prev: ListPresenceState<T>,
  nextEntries: readonly T[],
  getId: (entry: T) => string,
  enabled: boolean,
  suppressNewMotion: boolean,
  paginationLoading: boolean,
  skipExitIds?: ReadonlySet<string>,
): ListPresenceState<T> {
  const canAnimate = enabled && !prefersReducedMotion();

  if (!canAnimate) {
    return {
      items: buildImmediateList(nextEntries, getId),
      lastEntries: nextEntries,
      lastEnabled: enabled,
      lastSuppressNewMotion: suppressNewMotion,
      lastPaginationLoading: paginationLoading,
      armed: false,
    };
  }

  // First render after becoming enabled establishes the baseline without motion.
  if (!prev.armed) {
    return {
      items: buildImmediateList(nextEntries, getId),
      lastEntries: nextEntries,
      lastEnabled: enabled,
      lastSuppressNewMotion: suppressNewMotion,
      lastPaginationLoading: paginationLoading,
      armed: true,
    };
  }

  const nextById = new Map<string, T>();
  for (const entry of nextEntries) {
    nextById.set(getId(entry), entry);
  }

  const prevLiveIds = new Set<string>();
  const prevPhaseById = new Map<string, HeightPresencePhase>();
  for (const item of prev.items) {
    prevPhaseById.set(item.id, item.phase);
    if (item.phase !== "exiting") {
      prevLiveIds.add(item.id);
    }
  }

  let enteringCount = 0;
  for (const entry of nextEntries) {
    const id = getId(entry);
    if (!prevLiveIds.has(id) && !prevPhaseById.has(id)) {
      enteringCount += 1;
    }
  }

  let newlyExitingCount = 0;
  for (const item of prev.items) {
    if (item.phase !== "exiting" && !nextById.has(item.id) && !skipExitIds?.has(item.id)) {
      newlyExitingCount += 1;
    }
  }

  // Pagination completions snap directly (even when the last page appends 1-4 rows).
  const paginationJustSettled = prev.lastPaginationLoading && !paginationLoading;
  const animateEnter =
    !suppressNewMotion &&
    !paginationJustSettled &&
    enteringCount > 0 &&
    enteringCount <= MAX_ANIMATED_ROW_DELTA;
  const animateExit =
    !suppressNewMotion &&
    newlyExitingCount > 0 &&
    newlyExitingCount <= MAX_ANIMATED_ROW_DELTA;

  // Keep exiting items anchored right before their nearest following live item
  // (or at the end of the list) so collapsing rows shrink in place with 0px jump.
  // When `suppressNewMotion` is active (e.g. parent section collapsing 2 -> 1 -> 0),
  // already-exiting rows remain mounted to finish collapsing smoothly instead of snapping away.
  const exitingBeforeLiveId = new Map<string, HeightPresenceItem<T>[]>();
  const trailingExiting: HeightPresenceItem<T>[] = [];

  for (let index = 0; index < prev.items.length; index += 1) {
    const item = prev.items[index];
    if (nextById.has(item.id)) continue;

    const alreadyExiting = item.phase === "exiting";
    if (!alreadyExiting && (!animateExit || skipExitIds?.has(item.id))) {
      continue;
    }

    const exitingItem: HeightPresenceItem<T> = alreadyExiting
      ? item
      : { id: item.id, entry: item.entry, phase: "exiting" };

    let anchorLiveId: string | null = null;
    for (let cursor = index + 1; cursor < prev.items.length; cursor += 1) {
      const candidateId = prev.items[cursor].id;
      if (nextById.has(candidateId)) {
        anchorLiveId = candidateId;
        break;
      }
    }

    if (anchorLiveId === null) {
      trailingExiting.push(exitingItem);
    } else {
      const bucket = exitingBeforeLiveId.get(anchorLiveId);
      if (bucket) bucket.push(exitingItem);
      else exitingBeforeLiveId.set(anchorLiveId, [exitingItem]);
    }
  }

  const merged: HeightPresenceItem<T>[] = [];
  for (const entry of nextEntries) {
    const id = getId(entry);
    const leadingExiting = exitingBeforeLiveId.get(id);
    if (leadingExiting) {
      merged.push(...leadingExiting);
    }
    const prevPhase = prevPhaseById.get(id);
    // An item re-entering while exiting reuses its DOM node and reverses 0fr -> 1fr smoothly.
    // A brand-new item mounts at 0fr ("entering") and expands to 1fr on the next painted frame.
    const phase: HeightPresencePhase =
      prevPhase === undefined && animateEnter ? "entering" : "present";
    merged.push({ id, entry, phase });
  }
  if (trailingExiting.length > 0) {
    merged.push(...trailingExiting);
  }

  return {
    items: merged,
    lastEntries: nextEntries,
    lastEnabled: enabled,
    lastSuppressNewMotion: suppressNewMotion,
    lastPaginationLoading: paginationLoading,
    armed: true,
  };
}

/**
 * Maintains height-only enter/exit presence for a task section's row list.
 * Reconciles synchronously during render so leaving rows never flash-unmount
 * and entering rows mount directly at `0fr` before expanding to `1fr`.
 */
export function useHeightPresenceList<T>(
  entries: readonly T[],
  getId: (entry: T) => string,
  options: {
    readonly enabled: boolean;
    readonly suppressNewMotion?: boolean;
    readonly paginationLoading?: boolean;
    readonly skipExitIds?: ReadonlySet<string>;
  },
): HeightPresenceListResult<T> {
  const {
    enabled,
    suppressNewMotion = false,
    paginationLoading = false,
    skipExitIds,
  } = options;

  const [state, setState] = useState<ListPresenceState<T>>(() => ({
    items: buildImmediateList(entries, getId),
    lastEntries: entries,
    lastEnabled: enabled,
    lastSuppressNewMotion: suppressNewMotion,
    lastPaginationLoading: paginationLoading,
    armed: enabled && !prefersReducedMotion(),
  }));

  if (
    state.lastEntries !== entries ||
    state.lastEnabled !== enabled ||
    state.lastSuppressNewMotion !== suppressNewMotion ||
    state.lastPaginationLoading !== paginationLoading
  ) {
    setState(
      reconcileListPresence(
        state,
        entries,
        getId,
        enabled,
        suppressNewMotion,
        paginationLoading,
        skipExitIds,
      ),
    );
  }

  const finishExit = useCallback((id: string) => {
    setState((prev) => {
      const hasExiting = prev.items.some((item) => item.id === id && item.phase === "exiting");
      if (!hasExiting) return prev;
      return {
        ...prev,
        items: prev.items.filter((item) => !(item.id === id && item.phase === "exiting")),
      };
    });
  }, []);

  return { items: state.items, finishExit };
}

interface SectionPresenceState<T> {
  readonly mounted: boolean;
  readonly phase: HeightPresencePhase;
  readonly snapshot: T;
  readonly lastPresent: boolean;
  readonly lastSnapshot: T;
  readonly lastEnabled: boolean;
  readonly lastSuppressNewMotion: boolean;
  readonly armed: boolean;
}

function reconcileSectionPresence<T>(
  prev: SectionPresenceState<T>,
  present: boolean,
  snapshot: T,
  enabled: boolean,
  suppressNewMotion: boolean,
  resolveExitingSnapshot?: (previousSnapshot: T) => T,
): SectionPresenceState<T> {
  const canAnimate = enabled && !prefersReducedMotion();

  if (!canAnimate) {
    return {
      mounted: present,
      phase: "present",
      snapshot,
      lastPresent: present,
      lastSnapshot: snapshot,
      lastEnabled: enabled,
      lastSuppressNewMotion: suppressNewMotion,
      armed: false,
    };
  }

  if (!prev.armed) {
    return {
      mounted: present,
      phase: "present",
      snapshot,
      lastPresent: present,
      lastSnapshot: snapshot,
      lastEnabled: enabled,
      lastSuppressNewMotion: suppressNewMotion,
      armed: true,
    };
  }

  if (present) {
    if (!prev.mounted) {
      return {
        mounted: true,
        phase: suppressNewMotion ? "present" : "entering",
        snapshot,
        lastPresent: true,
        lastSnapshot: snapshot,
        lastEnabled: enabled,
        lastSuppressNewMotion: suppressNewMotion,
        armed: true,
      };
    }
    return {
      mounted: true,
      phase: "present",
      snapshot,
      lastPresent: true,
      lastSnapshot: snapshot,
      lastEnabled: enabled,
      lastSuppressNewMotion: suppressNewMotion,
      armed: true,
    };
  }

  // present === false
  if (!prev.mounted) {
    return {
      mounted: false,
      phase: "present",
      snapshot,
      lastPresent: false,
      lastSnapshot: snapshot,
      lastEnabled: enabled,
      lastSuppressNewMotion: suppressNewMotion,
      armed: true,
    };
  }

  if (prev.phase === "exiting") {
    return {
      ...prev,
      lastPresent: false,
      lastSnapshot: snapshot,
      lastEnabled: enabled,
      lastSuppressNewMotion: suppressNewMotion,
    };
  }

  if (suppressNewMotion) {
    return {
      mounted: false,
      phase: "present",
      snapshot,
      lastPresent: false,
      lastSnapshot: snapshot,
      lastEnabled: enabled,
      lastSuppressNewMotion: suppressNewMotion,
      armed: true,
    };
  }

  return {
    mounted: true,
    phase: "exiting",
    snapshot: resolveExitingSnapshot ? resolveExitingSnapshot(prev.snapshot) : prev.snapshot,
    lastPresent: false,
    lastSnapshot: snapshot,
    lastEnabled: enabled,
    lastSuppressNewMotion: suppressNewMotion,
    armed: true,
  };
}

/**
 * Maintains height-only 0 <-> 1 reveal/collapse presence for a task section
 * (e.g. "In Progress", "Recently Completed", or the empty placeholder).
 */
export function useHeightPresenceSection<T>(
  present: boolean,
  snapshot: T,
  options: {
    readonly enabled: boolean;
    readonly suppressNewMotion?: boolean;
    readonly resolveExitingSnapshot?: (previousSnapshot: T) => T;
  },
): HeightPresenceSectionResult<T> {
  const { enabled, suppressNewMotion = false, resolveExitingSnapshot } = options;

  const [state, setState] = useState<SectionPresenceState<T>>(() => ({
    mounted: present,
    phase: "present",
    snapshot,
    lastPresent: present,
    lastSnapshot: snapshot,
    lastEnabled: enabled,
    lastSuppressNewMotion: suppressNewMotion,
    armed: enabled && !prefersReducedMotion(),
  }));

  if (
    state.lastPresent !== present ||
    state.lastSnapshot !== snapshot ||
    state.lastEnabled !== enabled ||
    state.lastSuppressNewMotion !== suppressNewMotion
  ) {
    setState(
      reconcileSectionPresence(
        state,
        present,
        snapshot,
        enabled,
        suppressNewMotion,
        resolveExitingSnapshot,
      ),
    );
  }

  const finishExit = useCallback(() => {
    setState((prev) => {
      if (!prev.mounted || prev.phase !== "exiting") return prev;
      return {
        ...prev,
        mounted: false,
        phase: "present",
      };
    });
  }, []);

  return {
    mounted: state.mounted,
    phase: state.phase,
    snapshot: state.snapshot,
    finishExit,
  };
}

function TaskHeightSlotBase({
  slotClassName,
  innerClassName,
  phase,
  onExitComplete,
  onTransitionSettled,
  children,
}: {
  slotClassName: string;
  innerClassName: string;
  phase: HeightPresencePhase;
  onExitComplete?: () => void;
  onTransitionSettled?: () => void;
  children: ReactNode;
}) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const exitSettledRef = useRef(false);
  const onExitCompleteRef = useRef(onExitComplete);
  const onTransitionSettledRef = useRef(onTransitionSettled);

  useLayoutEffect(() => {
    onExitCompleteRef.current = onExitComplete;
    onTransitionSettledRef.current = onTransitionSettled;
  }, [onExitComplete, onTransitionSettled]);

  // Entering slots mount at `0fr` (temporarily `inert` so keyboard focus cannot
  // land on a 0px-clipped row) and advance to `1fr` after two rAF ticks so frame 0
  // is guaranteed to commit `0fr` before the CSS height transition starts.
  const [enterPending, setEnterPending] = useState(() => phase === "entering");
  const isExiting = phase === "exiting";

  useEffect(() => {
    if (!enterPending) return;
    if (isExiting) {
      setEnterPending(false);
      return;
    }
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setEnterPending(false);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [enterPending, isExiting]);

  const settleExit = useCallback(() => {
    if (exitSettledRef.current) return;
    exitSettledRef.current = true;
    onTransitionSettledRef.current?.();
    onExitCompleteRef.current?.();
  }, []);

  useEffect(() => {
    if (!isExiting) {
      exitSettledRef.current = false;
      return;
    }
    exitSettledRef.current = false;
    if (prefersReducedMotion()) {
      settleExit();
      return;
    }
    const timer = window.setTimeout(settleExit, HEIGHT_MOTION_EXIT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [isExiting, settleExit]);

  const handleTransitionEnd = useCallback(
    (event: ReactTransitionEvent<HTMLDivElement>) => {
      if (event.target !== slotRef.current || event.propertyName !== "grid-template-rows") {
        return;
      }
      onTransitionSettledRef.current?.();
      if (isExiting) {
        settleExit();
      }
    },
    [isExiting, settleExit],
  );

  const heightState = isExiting ? "exiting" : enterPending ? "entering" : "open";
  const isInert = isExiting || enterPending;

  return (
    <div
      ref={slotRef}
      className={slotClassName}
      data-height-state={heightState}
      aria-hidden={isExiting ? "true" : undefined}
      inert={isInert || undefined}
      onTransitionEnd={handleTransitionEnd}
    >
      <div className={innerClassName}>{children}</div>
    </div>
  );
}

export const TaskHeightRowSlot = memo(function TaskHeightRowSlot({
  itemId,
  phase,
  onExitComplete,
  onExitCompleteId,
  onTransitionSettled,
  children,
}: {
  itemId?: string;
  phase: HeightPresencePhase;
  onExitComplete?: () => void;
  onExitCompleteId?: (id: string) => void;
  onTransitionSettled?: () => void;
  children: ReactNode;
}) {
  const handleExitComplete = useCallback(() => {
    if (itemId !== undefined && onExitCompleteId) {
      onExitCompleteId(itemId);
      return;
    }
    onExitComplete?.();
  }, [itemId, onExitComplete, onExitCompleteId]);

  return (
    <TaskHeightSlotBase
      slotClassName="dokod-home-tasks__row-slot"
      innerClassName="dokod-home-tasks__row-slot-inner"
      phase={phase}
      onExitComplete={handleExitComplete}
      onTransitionSettled={onTransitionSettled}
    >
      {children}
    </TaskHeightSlotBase>
  );
});

export function TaskHeightSectionSlot({
  phase,
  onExitComplete,
  onTransitionSettled,
  children,
}: {
  phase: HeightPresencePhase;
  onExitComplete?: () => void;
  onTransitionSettled?: () => void;
  children: ReactNode;
}) {
  return (
    <TaskHeightSlotBase
      slotClassName="dokod-home-tasks__section-slot"
      innerClassName="dokod-home-tasks__section-slot-inner"
      phase={phase}
      onExitComplete={onExitComplete}
      onTransitionSettled={onTransitionSettled}
    >
      <div className="dokod-home-tasks__section-slot-body">{children}</div>
    </TaskHeightSlotBase>
  );
}
