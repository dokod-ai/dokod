import {
  isSplitTransitionActive,
  subscribeSplitTransitionEnd,
} from "./splitTransition";

const BOTTOM_ANCHOR_ZONE_PX = 140;
const BOTTOM_CONTROL_SELECTOR =
  ".chat-input-shell, [data-bottom-clearance]";
const IGNORED_CHILDLIST_CONTAINER_SELECTOR =
  ".chat-markdown, .chat-column__flow, .chat-list";
const TRACKED_MOTION_EVENTS = [
  "animationend",
  "animationcancel",
  "transitionend",
  "transitioncancel",
] as const;

function nodeTouchesBottomControl(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  if (node.matches(BOTTOM_CONTROL_SELECTOR)) return true;
  if (node.childElementCount === 0) return false;
  return node.querySelector(BOTTOM_CONTROL_SELECTOR) !== null;
}

function containsObservedControl(
  node: Node,
  observed: HTMLElement | ReadonlySet<HTMLElement> | null,
): boolean {
  if (!observed) return false;
  if (observed instanceof Set) {
    for (const control of observed) {
      if (node === control || node.contains(control)) return true;
    }
    return false;
  }
  const control = observed as HTMLElement;
  return node === control || node.contains(control);
}

export function recordsTouchBottomControl(
  records: readonly MutationRecord[],
  observedControl: HTMLElement | ReadonlySet<HTMLElement> | null,
): boolean {
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]!;
    if (record.type === "attributes") {
      const target = record.target;
      if (!(target instanceof Element)) continue;
      if (
        target.matches(BOTTOM_CONTROL_SELECTOR) ||
        containsObservedControl(target, observedControl)
      ) {
        return true;
      }
      continue;
    }
    if (record.type === "childList") {
      if (
        record.target instanceof Element &&
        record.target.closest(IGNORED_CHILDLIST_CONTAINER_SELECTOR) !== null
      ) {
        continue;
      }
      for (let j = 0; j < record.addedNodes.length; j += 1) {
        if (nodeTouchesBottomControl(record.addedNodes[j]!)) return true;
      }
      for (let j = 0; j < record.removedNodes.length; j += 1) {
        const removed = record.removedNodes[j]!;
        if (
          containsObservedControl(removed, observedControl) ||
          nodeTouchesBottomControl(removed)
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

interface BottomControlsScanResult {
  readonly trackable: Set<HTMLElement>;
  readonly rects: readonly DOMRect[];
}

function scanBottomControls(): BottomControlsScanResult {
  const trackable = new Set<HTMLElement>();
  const rects: DOMRect[] = [];
  if (typeof document === "undefined" || typeof window === "undefined") {
    return { trackable, rects };
  }
  const controls = document.querySelectorAll<HTMLElement>(BOTTOM_CONTROL_SELECTOR);
  const viewportHeight = window.innerHeight || 0;

  for (let i = 0; i < controls.length; i += 1) {
    const control = controls[i]!;
    trackable.add(control);
    // Dock height updates the floating container's style and animates its bottom.
    // The button can move without resizing, including under reduced motion.
    const floating = control.closest<HTMLElement>(".chat-floating-bottom");
    if (floating) trackable.add(floating);

    if (control.closest('[inert], [aria-hidden="true"], [data-open="false"]')) {
      continue;
    }
    if (
      typeof control.checkVisibility === "function" &&
      !control.checkVisibility({ checkVisibilityCSS: true })
    ) {
      continue;
    }
    const rect = control.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    // Floating controls stay anchored even above a tall multiline composer.
    if (floating) {
      if (viewportHeight > 0 && (rect.bottom > viewportHeight || rect.top < 0)) continue;
    } else if (viewportHeight - rect.bottom > BOTTOM_ANCHOR_ZONE_PX) {
      continue;
    }

    rects.push(rect);
  }

  return { trackable, rects };
}

type BottomControlSubscriber = (visibleRects: readonly DOMRect[]) => void;

interface SharedBottomControlsObserver {
  readonly add: (subscriber: BottomControlSubscriber) => () => void;
}

let sharedBottomControlsObserver: SharedBottomControlsObserver | null = null;

function createSharedBottomControlsObserver(): SharedBottomControlsObserver {
  const subscribers = new Set<BottomControlSubscriber>();
  const trackedControls = new Set<HTMLElement>();
  let observedPanes = new Set<HTMLElement>();
  let resizeObserver: ResizeObserver | null = null;
  let controlStyleObserver: MutationObserver | null = null;
  let mutationObserver: MutationObserver | null = null;
  let observedRoot: HTMLElement | null = null;
  let unsubscribeSplitEnd: (() => void) | null = null;
  let rafId = 0;
  let pendingAfterSplit = false;

  const scheduleMeasure = () => {
    if (isSplitTransitionActive()) {
      pendingAfterSplit = true;
      return;
    }
    if (rafId) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      measure();
    });
  };

  const handleControlMotionEnd = (event: Event) => {
    // Ignore child transitions/animations (e.g. button hover or spinner inside chat input).
    if (event.target !== event.currentTarget) return;
    scheduleMeasure();
  };

  const attachControl = (control: HTMLElement) => {
    trackedControls.add(control);
    resizeObserver?.observe(control);
    controlStyleObserver?.observe(control, {
      attributes: true,
      attributeFilter: ["style"],
    });
    for (const type of TRACKED_MOTION_EVENTS) {
      control.addEventListener(type, handleControlMotionEnd);
    }
  };

  const detachControl = (control: HTMLElement) => {
    trackedControls.delete(control);
    resizeObserver?.unobserve(control);
    for (const type of TRACKED_MOTION_EVENTS) {
      control.removeEventListener(type, handleControlMotionEnd);
    }
  };

  const syncTrackedControls = (current: Set<HTMLElement>) => {
    let detachedAny = false;
    for (const existing of trackedControls) {
      if (!current.has(existing)) {
        detachControl(existing);
        detachedAny = true;
      }
    }
    for (const control of current) {
      if (!trackedControls.has(control)) {
        attachControl(control);
      }
    }
    // MutationObserver has no per-node unobserve; re-attach only when a tracked control leaves.
    if (detachedAny && controlStyleObserver) {
      controlStyleObserver.disconnect();
      for (const control of trackedControls) {
        controlStyleObserver.observe(control, {
          attributes: true,
          attributeFilter: ["style"],
        });
      }
    }
  };

  const ensureRootObserved = () => {
    const root = document.getElementById("root") ?? document.body;
    if (!root || root === observedRoot) return;
    mutationObserver?.disconnect();
    observedRoot = root;
    if (typeof MutationObserver === "function") {
      if (!mutationObserver) {
        mutationObserver = new MutationObserver((records) => {
          if (recordsTouchBottomControl(records, trackedControls)) {
            scheduleMeasure();
          }
        });
      }
      mutationObserver.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["inert", "aria-hidden", "data-open", "class"],
      });
    }
  };

  const measure = (targetSubscriber?: BottomControlSubscriber) => {
    if (isSplitTransitionActive()) {
      pendingAfterSplit = true;
      return;
    }
    ensureRootObserved();
    const scan = scanBottomControls();
    syncTrackedControls(scan.trackable);

    const nextPanes = new Set<HTMLElement>();
    for (const control of scan.trackable) {
      const pane = control.closest<HTMLElement>(".chat-pane");
      if (pane) nextPanes.add(pane);
    }
    for (const prevPane of observedPanes) {
      if (!nextPanes.has(prevPane) && !trackedControls.has(prevPane)) {
        resizeObserver?.unobserve(prevPane);
      }
    }
    for (const nextPane of nextPanes) {
      if (!observedPanes.has(nextPane) && !trackedControls.has(nextPane)) {
        resizeObserver?.observe(nextPane);
      }
    }
    observedPanes = nextPanes;

    const notifyList = targetSubscriber ? [targetSubscriber] : [...subscribers];
    for (const onMeasure of notifyList) onMeasure(scan.rects);
  };

  const teardown = () => {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    pendingAfterSplit = false;
    window.removeEventListener("resize", scheduleMeasure);
    unsubscribeSplitEnd?.();
    unsubscribeSplitEnd = null;
    for (const control of [...trackedControls]) {
      detachControl(control);
    }
    observedPanes.clear();
    resizeObserver?.disconnect();
    resizeObserver = null;
    controlStyleObserver?.disconnect();
    controlStyleObserver = null;
    mutationObserver?.disconnect();
    mutationObserver = null;
    observedRoot = null;
  };

  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(scheduleMeasure);
  }
  if (typeof MutationObserver === "function") {
    controlStyleObserver = new MutationObserver(scheduleMeasure);
  }
  window.addEventListener("resize", scheduleMeasure, { passive: true });
  unsubscribeSplitEnd = subscribeSplitTransitionEnd(() => {
    if (!pendingAfterSplit) return;
    pendingAfterSplit = false;
    scheduleMeasure();
  });

  return {
    add(subscriber) {
      subscribers.add(subscriber);
      if (subscribers.size === 1) {
        measure();
      } else if (!isSplitTransitionActive()) {
        // Deliver fresh synchronous measurement to the newly attached subscriber.
        measure(subscriber);
      } else {
        pendingAfterSplit = true;
      }

      return () => {
        if (!subscribers.delete(subscriber)) return;
        if (subscribers.size === 0) {
          teardown();
          if (sharedBottomControlsObserver) {
            sharedBottomControlsObserver = null;
          }
        }
      };
    },
  };
}

export function observeBottomControls(
  onMeasure: BottomControlSubscriber,
): () => void {
  if (!sharedBottomControlsObserver) {
    sharedBottomControlsObserver = createSharedBottomControlsObserver();
  }
  return sharedBottomControlsObserver.add(onMeasure);
}
