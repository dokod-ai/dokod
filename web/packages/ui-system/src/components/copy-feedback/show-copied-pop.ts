import { canAnimate, prefersReducedMotion } from "./motion";

/** Where the pop points: the control that copied, or a pointer position. */
export type CopiedPopAnchor = Element | { x: number; y: number };

export interface ShowCopiedPopOptions {
  anchor: CopiedPopAnchor;
  /** Place beside a group of actions when there is room in the viewport. */
  side?: "left" | "right";
  /** Caller-owned copy, e.g. "已复制". */
  label: string;
}

const POP_HEIGHT_PX = 28;
const POP_GAP_PX = 8;
const VIEWPORT_MARGIN_PX = 8;
// One left-facing tip. Its center (5, 8) sits on the label edge in every orientation.
const TIP_PATH = 'path("M10 2H5.02C5 3.33 4.82 3.94 3.89 4.74L1.64 6.68C.62 7.56 .62 8.44 1.64 9.32L3.89 11.26C4.82 12.06 5 12.67 5.02 14H10Z")';
const HOLD_MS = 1200;
const EXIT_MS = 120;
// Leaving the anchor dismisses early, like a tooltip, but never before the
// label has been readable for a moment.
const MIN_VISIBLE_MS = 400;
const ENTER_MS = 180;
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const LEAVE_MARGIN_PX = 24;
const SVG_NS = "http://www.w3.org/2000/svg";

let activePop: { element: HTMLElement; release: () => void } | null = null;

// One polite live region, reused, so the confirmation is announced reliably
// (a region inserted already filled is often skipped by screen readers).
function announce(label: string) {
  let region = document.querySelector<HTMLElement>("[data-copied-pop-live]");
  if (!region) {
    region = document.createElement("div");
    region.dataset.copiedPopLive = "true";
    region.setAttribute("aria-live", "polite");
    Object.assign(region.style, {
      position: "fixed",
      width: "1px",
      height: "1px",
      overflow: "hidden",
      clipPath: "inset(50%)",
      whiteSpace: "nowrap"
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.append(region);
  }
  region.textContent = "";
  const target = region;
  window.setTimeout(() => {
    target.textContent = label;
  }, 50);
}

function anchorRect(anchor: CopiedPopAnchor) {
  if (anchor instanceof Element) {
    // A control that has already left the page (a closed menu, a collapsed
    // panel) has nothing to point at; the caller keeps its fallback.
    if (!anchor.isConnected) {
      return null;
    }
    const rect = anchor.getBoundingClientRect();
    return {
      centerX: rect.left + rect.width / 2,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom
    };
  }
  return {
    centerX: anchor.x,
    left: anchor.x,
    right: anchor.x,
    top: anchor.y,
    bottom: anchor.y
  };
}

function drawnCheck(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M5 12.5l4.5 4.5L19 7.5");
  path.setAttribute("pathLength", "1");
  path.setAttribute("stroke-dasharray", "1");
  svg.append(path);
  return svg;
}

/**
 * Confirms a copy right where it happened: a small inverted label rises out
 * of the anchor, holds, and floats away. Only one is on screen at a time.
 * Returns false when the anchor is gone, so the caller can fall back (for
 * example to its toast).
 */
export function showCopiedPop({
  anchor,
  label,
  side
}: ShowCopiedPopOptions): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  // Delayed cleanup belongs to this page even after its globals are torn down.
  const owningDocument = document;
  const owningWindow = window;
  const zone = anchorRect(anchor);
  if (!zone) {
    return false;
  }
  activePop?.release();
  announce(label);

  const pop = owningDocument.createElement("div");
  pop.dataset.copiedPop = "true";
  pop.setAttribute("aria-hidden", "true");
  Object.assign(pop.style, {
    position: "fixed",
    left: "0px",
    top: "0px",
    zIndex: "var(--z-toast)",
    display: "flex",
    alignItems: "center",
    gap: "6px",
    height: `${POP_HEIGHT_PX}px`,
    padding: "0 10px 0 8px",
    borderRadius: "calc(var(--radius-control) + 0.5px)",
    background: "var(--text-primary)",
    color: "var(--background-fronted)",
    boxShadow: "var(--shadow-copied-pop)",
    font: "500 var(--text-meta) / var(--text-meta--line-height) var(--font-ui)",
    whiteSpace: "nowrap",
    pointerEvents: "none",
    visibility: "hidden"
  } satisfies Partial<CSSStyleDeclaration>);
  pop.style.setProperty("corner-shape", "superellipse(1.13)");

  const check = drawnCheck();
  const text = owningDocument.createElement("span");
  text.textContent = label;
  const arrow = owningDocument.createElement("span");
  Object.assign(arrow.style, {
    position: "absolute",
    width: "10px",
    height: "16px",
    clipPath: TIP_PATH,
    background: "inherit"
  } satisfies Partial<CSSStyleDeclaration>);
  pop.append(check, text, arrow);
  owningDocument.body.append(pop);

  const { centerX, left, right, top, bottom } = zone;
  const width = pop.offsetWidth;
  const sideLeft = side === "left" ? left - width - POP_GAP_PX : right + POP_GAP_PX;
  const sideTop = (top + bottom - POP_HEIGHT_PX) / 2;
  const beside = side && sideLeft >= VIEWPORT_MARGIN_PX && sideTop >= VIEWPORT_MARGIN_PX &&
    sideLeft + width <= owningWindow.innerWidth - VIEWPORT_MARGIN_PX &&
    sideTop + POP_HEIGHT_PX <= owningWindow.innerHeight - VIEWPORT_MARGIN_PX;
  const above = top - POP_GAP_PX - POP_HEIGHT_PX >= VIEWPORT_MARGIN_PX;
  if (beside) {
    pop.style.left = `${sideLeft}px`;
    pop.style.top = `${sideTop}px`;
    pop.style.transformOrigin = `${side === "left" ? "100%" : "0%"} 50%`;
    arrow.style.top = `${POP_HEIGHT_PX / 2 - 8}px`;
    arrow.style[side === "left" ? "right" : "left"] = "-5px";
    if (side === "left") arrow.style.transform = "scaleX(-1)";
  } else {
    // Default to above, flipping below near the top edge.
    const popTop = above ? top - POP_GAP_PX - POP_HEIGHT_PX : bottom + POP_GAP_PX;
    // A label of odd width would start on half a pixel and shift its tip.
    const popLeft = Math.round(Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(centerX - width / 2, owningWindow.innerWidth - VIEWPORT_MARGIN_PX - width)
    ));
    pop.style.left = `${popLeft}px`;
    pop.style.top = `${popTop}px`;
    pop.style.transformOrigin = `${centerX - popLeft}px ${above ? "100%" : "0%"}`;
    arrow.style.transform = above ? "rotate(-90deg)" : "rotate(90deg)";
    arrow.style.left = `${centerX - popLeft - 5}px`;
    arrow.style[above ? "bottom" : "top"] = "-8px";
  }
  pop.style.visibility = "";

  const shownAt = owningWindow.performance.now();
  let exitTimer: number | undefined;
  let releaseTimer: number | undefined;
  let exiting = false;
  const onPointerMove = (event: PointerEvent) => {
    const outside =
      event.clientX < zone.left - LEAVE_MARGIN_PX ||
      event.clientX > zone.right + LEAVE_MARGIN_PX ||
      event.clientY < zone.top - LEAVE_MARGIN_PX ||
      event.clientY > zone.bottom + LEAVE_MARGIN_PX;
    if (outside) {
      scheduleExit(MIN_VISIBLE_MS - (owningWindow.performance.now() - shownAt));
    }
  };
  // Scrolling moves the anchor away from the label, so it leaves too.
  const onScroll = () => {
    scheduleExit(MIN_VISIBLE_MS - (owningWindow.performance.now() - shownAt));
  };
  const release = () => {
    owningWindow.clearTimeout(exitTimer);
    owningWindow.clearTimeout(releaseTimer);
    owningDocument.removeEventListener("pointermove", onPointerMove);
    owningWindow.removeEventListener("scroll", onScroll, true);
    pop.remove();
    if (activePop?.element === pop) {
      activePop = null;
    }
  };
  activePop = { element: pop, release };
  owningDocument.addEventListener("pointermove", onPointerMove);
  owningWindow.addEventListener("scroll", onScroll, true);

  const animatable = canAnimate(pop);
  const reduced = prefersReducedMotion();
  const axis = beside ? "X" : "Y";
  const rise = (beside ? side === "left" : above) ? 8 : -8;

  function exit() {
    if (exiting) {
      return;
    }
    exiting = true;
    if (!animatable) {
      release();
      return;
    }
    for (const animation of pop.getAnimations()) {
      animation.commitStyles?.();
      animation.cancel();
    }
    void pop
      .animate(
        reduced
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              {
                opacity: Number(owningWindow.getComputedStyle(pop).opacity) || 1
              },
              {
                opacity: 0,
                transform: `translate${axis}(${-rise * 0.75}px) scale(0.98)`
              }
            ],
        {
          duration: EXIT_MS,
          easing: EASE_OUT,
          fill: "forwards"
        }
      )
      .finished.catch(() => undefined)
      .finally(release);
    // Animation promises settle on rendering steps, which a hidden page skips;
    // the timer guarantees the label never lingers.
    releaseTimer = owningWindow.setTimeout(release, EXIT_MS + 50);
  }
  function scheduleExit(delayMs: number) {
    if (exiting) {
      return;
    }
    owningWindow.clearTimeout(exitTimer);
    exitTimer = owningWindow.setTimeout(exit, Math.max(0, delayMs));
  }

  scheduleExit(HOLD_MS + (animatable ? ENTER_MS : 0));
  if (!animatable) {
    return true;
  }

  pop.animate(
    reduced
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: `translate${axis}(${rise}px) scale(0.92)` },
          { opacity: 1, transform: `translate${axis}(0) scale(1)` }
        ],
    reduced ? { duration: 120 } : { duration: ENTER_MS, easing: EASE_OUT }
  );
  check.firstElementChild?.animate(
    [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
    reduced
      ? { duration: 0, fill: "both" }
      : {
          duration: 180,
          delay: 35,
          easing: EASE_OUT,
          fill: "both"
        }
  );
  return true;
}
