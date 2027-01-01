import type { createTaskReportFooters } from "../../../shared/chat/taskReportFooters";
import { computeMinVisibleHeightForUnread } from "../../../shared/chat/unreadAssistantReplyState";
import {
  collectConversationDwellResizeTargets,
  encodeTaskReportRunToken,
  isTaskReportRectVisibleInViewport,
  minVisibleReportFooterHeight,
  type ConversationTaskDwellTarget,
} from "../domain/homeTaskUnreadDwell";

function reportToken(target: ConversationTaskDwellTarget) {
  return encodeTaskReportRunToken(target.threadId, target.runId);
}

function reportBodies(row: HTMLElement) {
  return [
    row.querySelector<HTMLElement>('[data-agent-quote-role="assistant"] > .chat-markdown'),
    row.querySelector<HTMLElement>(".chat-markdown"),
  ];
}

export function observeConversationTaskReports(
  footers: ReturnType<typeof createTaskReportFooters>,
  reconcile: () => void,
) {
  let viewport: HTMLElement | null = null;
  let rows = new Map<HTMLElement, HTMLElement>();
  const visible = new Set<HTMLElement>();

  let disconnect: (() => void) | undefined;

  function sync(root: HTMLElement | null, targets: readonly ConversationTaskDwellTarget[]) {
    const next = new Set<HTMLElement>();
    if (root) {
      for (const target of targets) {
        const nodes = footers.get(reportToken(target));
        if (!nodes) continue;
        for (const node of nodes) if (root.contains(node)) next.add(node);
      }
    }
    if (root === viewport && next.size === rows.size && [...next].every(node => rows.has(node))) return;
    disconnect?.();
    disconnect = undefined;
    if (viewport !== root) visible.clear();
    viewport = root;
    rows = new Map();
    for (const footer of next) {
      rows.set(footer, footer.closest<HTMLElement>(".chat-row, .chat-attachment") ?? footer);
    }
    // Do not restart another run's dwell when its neighbor mounts or disappears.
    for (const footer of visible) if (!next.has(footer)) visible.delete(footer);
    if (!root || !rows.size) return;

    const dock = root.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock");
    const observe = typeof IntersectionObserver === "undefined" || typeof ResizeObserver === "undefined"
      ? observeFallback : observeReports;
    disconnect = observe(root, dock, rows, visible, reconcile);
  }

  function isVisible(target: ConversationTaskDwellTarget) {
    const nodes = footers.get(reportToken(target));
    if (!nodes || !viewport?.isConnected) return false;
    for (const footer of nodes) if (visible.has(footer)) return true;
    return false;
  }

  return { sync, isVisible, viewport: () => viewport, dispose: () => sync(null, []) };
}

function observeReports(
  root: HTMLElement,
  dock: HTMLElement | null | undefined,
  rows: Map<HTMLElement, HTMLElement>,
  visible: Set<HTMLElement>,
  reconcile: () => void,
) {
  const nodes = new Set([...rows.keys(), ...rows.values()]);
  const heights = new Map<Element, number>();
  const intersecting = new Set<HTMLElement>();
  const bodies = new Map<HTMLElement, HTMLElement[]>();
  function update() {
    if (disposed) return;
    visible.clear();
    for (const [footer, row] of rows) {
      if (!intersecting.has(footer) && !intersecting.has(row)) continue;
      const candidates = bodies.get(row);
      if (!candidates || candidates.some(body => (heights.get(body) ?? 0) > 0)) visible.add(footer);
    }
    reconcile();
  }

  // The dock is anchored to the bottom of the viewport. Resize entries supply
  // border-box heights including its padding, without flushing pending layout.
  let observer: IntersectionObserver | undefined;
  let disposed = false;
  function observeIntersections() {
    observer?.disconnect();
    const dockHeight = dock ? heights.get(dock) ?? 0 : 0;
    const available = (heights.get(root) ?? 0) - dockHeight;
    if (available <= 0) {
      observer = undefined;
      intersecting.clear();
      update();
      return;
    }
    function minimum(node: HTMLElement, height: number) {
      const body = computeMinVisibleHeightForUnread(height, available);
      if (!rows.has(node)) return body;
      const footer = minVisibleReportFooterHeight(height);
      return rows.get(node) === node ? Math.min(body, footer) : footer;
    }
    // IO thresholds are ratios. Include each row's pixel cap and each footer's
    // smaller threshold, so even a very tall report can cross its own boundary.
    const thresholds = new Set([0]);
    for (const node of nodes) {
      const height = heights.get(node) ?? 0;
      if (height > 0) thresholds.add(minimum(node, height) / height);
    }
    observer = new IntersectionObserver((entries, source) => {
      if (disposed || source !== observer) return;
      for (const entry of entries) {
        const node = entry.target as HTMLElement;
        const height = entry.boundingClientRect.height;
        if (entry.isIntersecting && height > 0 && entry.intersectionRect.width > 0 &&
            entry.intersectionRect.height >= minimum(node, height)) {
          intersecting.add(node);
        } else {
          intersecting.delete(node);
        }
      }
      update();
    }, {
      root,
      rootMargin: "0px 0px -" + dockHeight + "px 0px",
      threshold: [...thresholds],
    });
    for (const node of nodes) observer.observe(node);
  }

  const resize = new ResizeObserver(entries => {
    if (disposed) return;
    let changed = !observer;
    for (const entry of entries) {
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      if (heights.get(entry.target) !== height && measured.has(entry.target)) changed = true;
      heights.set(entry.target, height);
    }
    if (changed) observeIntersections();
    else if (bodies.size) update();
  });
  const measured = new Set<Element>(nodes);
  measured.add(root);
  if (dock) measured.add(dock);
  function observeBodies() {
    for (const candidates of bodies.values()) {
      for (const body of candidates) resize.unobserve(body);
    }
    bodies.clear();
    for (const row of rows.values()) {
      if (row.dataset.bodyTruncated !== "true") continue;
      const candidates = reportBodies(row).filter((body): body is HTMLElement => !!body);
      bodies.set(row, candidates);
      for (const body of candidates) resize.observe(body, { box: "border-box" });
    }
  }
  // Only watch the truncation flag of matched rows, never transcript mutations.
  const truncation = typeof MutationObserver !== "undefined"
    ? new MutationObserver(() => { observeBodies(); update(); })
    : undefined;
  for (const row of rows.values()) {
    truncation?.observe(row, { attributeFilter: ["data-body-truncated"] });
  }
  for (const node of measured) resize.observe(node, { box: "border-box" });
  observeBodies();
  return () => {
    disposed = true;
    truncation?.disconnect();
    resize.disconnect();
    observer?.disconnect();
  };
}

// Older webviews and DOM test environments without native observers.
function observeFallback(
  root: HTMLElement,
  dock: HTMLElement | null | undefined,
  rows: Map<HTMLElement, HTMLElement>,
  visible: Set<HTMLElement>,
  reconcile: () => void,
) {
  function measure() {
    const viewportRect = root.getBoundingClientRect();
    const dockRect = dock?.getBoundingClientRect();
    visible.clear();
    for (const [footer, row] of rows) {
      if (row.dataset.bodyTruncated === "true" &&
          !reportBodies(row).some(body => body && body.getBoundingClientRect().height > 0)) continue;
      if (isTaskReportRectVisibleInViewport({
        viewportRect, dockRect,
        containerRect: row.getBoundingClientRect(),
        footerRect: footer.getBoundingClientRect(),
      })) visible.add(footer);
    }
  }
  function update() {
    measure();
    reconcile();
  }
  const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
  for (const node of collectConversationDwellResizeTargets(root)) resize?.observe(node);
  root.addEventListener("scroll", update, { passive: true });
  root.addEventListener("load", update, true);
  root.ownerDocument.defaultView?.addEventListener("resize", update);
  measure();
  return () => {
    resize?.disconnect();
    root.removeEventListener("scroll", update);
    root.removeEventListener("load", update, true);
    root.ownerDocument.defaultView?.removeEventListener("resize", update);
  };
}
