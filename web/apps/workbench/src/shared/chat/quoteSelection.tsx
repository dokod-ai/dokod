import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { QuickTooltip } from "../QuickTooltip";
import { createPortal } from "react-dom";
import { Button } from "@dokod/ui-system/components/button";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useActionPreview } from "../actionPreview";

export interface QuoteCommandSecondaryAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly execute?: () => boolean | void;
}

export interface QuoteCommand {
  disabled?: boolean;
  hidePrimary?: boolean;
  title?: string;
  label?: string;
  secondaryActions?: readonly QuoteCommandSecondaryAction[];
  isValid(): boolean;
  execute?: () => boolean | void;
  /** Shows where the quote will go and returns how to take it back; undefined when there is nothing to show. */
  preview?: () => (() => void) | undefined;
}

export interface AgentTranscriptSelectionAction {
  id: string;
  label: string;
  icon?: ReactNode;
  title?: string;
  capture(p: { row: HTMLElement; range: Range }): QuoteCommand | null;
  /** For text selected in an embedded page, whose DOM the host cannot read. */
  captureText(p: { sourceElement: HTMLElement; text: string }): QuoteCommand | null;
}

const TranscriptSelectionActionContext = createContext<AgentTranscriptSelectionAction | null>(null);

/** The transcript's selection action, for embedded pages that show their own toolbar. */
export function useTranscriptSelectionAction(): AgentTranscriptSelectionAction | null {
  return useContext(TranscriptSelectionActionContext);
}

export interface ViewportBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface AnchorLine {
  x: number;
  top: number;
  bottom: number;
}

interface ToolbarPosition {
  anchorX: number;
  top: number;
  minLeft: number;
  maxRight: number;
  placement: "above" | "below";
  toolbarHeight: number;
  gap: number;
  anchor: AnchorLine;
  bounds: ViewportBounds;
}

interface SelectionState extends ToolbarPosition {
  command: QuoteCommand;
  alignPrimary: boolean;
  primaryCenterOffset: number | null;
}

interface PendingPointerUp {
  x: number;
  y: number;
  at: number;
}

interface BoundPointerAnchor {
  row: HTMLElement;
  offsetX: number;
  offsetY: number;
}

const TOOLBAR_EDGE_MARGIN = 8;
const TOOLBAR_GAP = 8;
const POINTER_TOOLBAR_GAP = 6;
const TOOLBAR_ESTIMATED_HEIGHT = 34;
const POINTER_UP_FRESHNESS_MS = 300;
const NON_SELECTION_MODIFIER_KEYS = new Set(["Shift", "Control", "Meta", "Alt"]);

import { collectOpenShadowRoots } from "./previewOrigin";

function isNodeInContainerTree(container: HTMLElement, node: Node | null): boolean {
  let current: Node | null = node;
  while (current) {
    if (current === container) return true;
    if (current.parentNode) {
      current = current.parentNode;
    } else if (typeof ShadowRoot !== "undefined" && current instanceof ShadowRoot) {
      current = current.host;
    } else {
      return false;
    }
  }
  return false;
}

function getComposedSelectionRange(
  sel: Selection,
  container: HTMLElement | null,
  traverseShadowRoots: boolean,
): Range | null {
  if (traverseShadowRoots && container) {
    const anchorNode = sel.anchorNode;
    // Fast-path: when a live Light DOM selection sits completely outside this container,
    // skip walking container descendants for open ShadowRoots.
    if (anchorNode && !isNodeInContainerTree(container, anchorNode)) {
      return null;
    }
    const scanRoot =
      anchorNode && anchorNode.nodeType === 1 && container.contains(anchorNode)
        ? (anchorNode as HTMLElement)
        : anchorNode?.parentElement && container.contains(anchorNode.parentElement)
          ? anchorNode.parentElement
          : container;
    const shadowRoots = collectOpenShadowRoots(scanRoot);
    if (shadowRoots.length > 0) {
      const composedFn = (
        sel as Selection & {
          getComposedRanges?: (options?: { shadowRoots?: readonly ShadowRoot[] }) => StaticRange[];
        }
      ).getComposedRanges;
      if (typeof composedFn === "function") {
        try {
          const composed = composedFn.call(sel, { shadowRoots });
          const staticRange = composed?.[0];
          if (
            staticRange &&
            !staticRange.collapsed &&
            staticRange.startContainer.getRootNode() === staticRange.endContainer.getRootNode()
          ) {
            const doc = staticRange.startContainer.ownerDocument ?? document;
            const live = doc.createRange();
            live.setStart(staticRange.startContainer, staticRange.startOffset);
            live.setEnd(staticRange.endContainer, staticRange.endOffset);
            if (!live.collapsed) return live;
          }
        } catch {
          // Fall through to shadowRoot.getSelection / standard getRangeAt.
        }
      }
      for (const shadowRoot of shadowRoots) {
        const shadowSel = (
          shadowRoot as ShadowRoot & { getSelection?: () => Selection | null }
        ).getSelection?.();
        if (shadowSel?.rangeCount && !shadowSel.isCollapsed) {
          return shadowSel.getRangeAt(0);
        }
      }
    }
  }
  if (!sel.rangeCount || sel.isCollapsed) return null;
  return sel.getRangeAt(0);
}

function clearSelectionWithShadowRoots(container: HTMLElement | null, traverseShadowRoots: boolean): void {
  window.getSelection()?.removeAllRanges();
  if (!traverseShadowRoots || !container) return;
  for (const shadowRoot of collectOpenShadowRoots(container)) {
    (shadowRoot as ShadowRoot & { getSelection?: () => Selection | null })
      .getSelection?.()
      ?.removeAllRanges();
  }
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='textbox']"),
  );
}

function nodeElement(node: Node): Element | null {
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

const DEFAULT_ROW_SELECTOR = "[data-chat-message]";
const DEFAULT_BOUNDS_SELECTOR = ".chat-viewport";

function resolveRangeRow(
  range: Range,
  container: HTMLElement | null,
  rowSelector: string = DEFAULT_ROW_SELECTOR,
  traverseShadowRoots = false,
): HTMLElement | null {
  if (!container) return null;
  for (const node of [range.startContainer, range.commonAncestorContainer]) {
    const direct = nodeElement(node)?.closest<HTMLElement>(rowSelector);
    if (direct && (container.contains(direct) || (traverseShadowRoots && isNodeInContainerTree(container, direct)))) {
      return direct;
    }
    if (traverseShadowRoots) {
      let root = node.getRootNode();
      while (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
        const hostRow = root.host.closest<HTMLElement>(rowSelector);
        if (hostRow && isNodeInContainerTree(container, hostRow)) return hostRow;
        root = root.host.getRootNode();
      }
    }
  }
  return null;
}

function getSelectionClientRects(range: Range): DOMRect[] {
  const raw = Array.from(range.getClientRects());
  const visible = raw.filter((rect) => rect.width > 0.5 && rect.height > 0.5);
  if (visible.length > 0) return visible;
  const nonZero = raw.filter((rect) => rect.width > 0 || rect.height > 0);
  if (nonZero.length > 0) return nonZero;
  const bounds = range.getBoundingClientRect();
  return bounds.width > 0 || bounds.height > 0 ? [bounds] : [];
}

function mergeSameVisualLine(rects: readonly DOMRect[], target: DOMRect): { top: number; bottom: number } {
  let top = target.top;
  let bottom = target.bottom;
  for (const rect of rects) {
    const overlap = Math.min(rect.bottom, target.bottom) - Math.max(rect.top, target.top);
    if (overlap <= 1) continue;
    if (rect.height > target.height * 1.6 && overlap < rect.height * 0.5) continue;
    if (rect.top < top) top = rect.top;
    if (rect.bottom > bottom) bottom = rect.bottom;
  }
  return { top, bottom };
}

function isSelectionBackward(sel: Selection): boolean {
  if (!sel.anchorNode || !sel.focusNode) return false;
  if (sel.anchorNode === sel.focusNode) {
    return sel.focusOffset < sel.anchorOffset;
  }
  try {
    const doc = sel.anchorNode.ownerDocument;
    if (!doc) return false;
    const anchorRange = doc.createRange();
    const focusRange = doc.createRange();
    anchorRange.setStart(sel.anchorNode, sel.anchorOffset);
    anchorRange.collapse(true);
    focusRange.setStart(sel.focusNode, sel.focusOffset);
    focusRange.collapse(true);
    return anchorRange.compareBoundaryPoints(Range.START_TO_START, focusRange) > 0;
  } catch {
    return false;
  }
}

function resolveFocusCaretRect(sel: Selection, backward: boolean): DOMRect | null {
  const focusNode = sel.focusNode;
  if (!focusNode) return null;
  const doc = focusNode.ownerDocument;
  if (!doc) return null;
  const focusOffset = sel.focusOffset;

  if (focusNode.nodeType === Node.TEXT_NODE) {
    const length = focusNode.textContent?.length ?? 0;
    const charStart = backward ? focusOffset : focusOffset - 1;
    const charEnd = backward ? focusOffset + 1 : focusOffset;
    if (charStart >= 0 && charEnd <= length && charStart < charEnd) {
      try {
        const charRange = doc.createRange();
        charRange.setStart(focusNode, charStart);
        charRange.setEnd(focusNode, charEnd);
        const charRect = charRange.getClientRects()[0] ?? charRange.getBoundingClientRect();
        if (charRect && (charRect.width > 0 || charRect.height > 0)) {
          return charRect;
        }
      } catch {
        // Fall through to collapsed caret lookup.
      }
    }
  }

  try {
    const caretRange = doc.createRange();
    caretRange.setStart(focusNode, focusOffset);
    caretRange.collapse(true);
    const caretRect = caretRange.getClientRects()[0] ?? caretRange.getBoundingClientRect();
    if (caretRect && caretRect.height > 0) {
      return caretRect;
    }
  } catch {
    // Fall through to range client rects.
  }

  return null;
}

function resolveFocusAnchorLine(sel: Selection, rects: readonly DOMRect[]): AnchorLine | null {
  if (rects.length === 0) return null;
  const backward = isSelectionBackward(sel);
  const focusRect = resolveFocusCaretRect(sel, backward);
  if (focusRect) {
    const line = mergeSameVisualLine(rects, focusRect);
    return {
      x: backward ? focusRect.left : focusRect.right,
      top: line.top,
      bottom: line.bottom,
    };
  }
  const fallback = backward ? rects[0]! : rects[rects.length - 1]!;
  const line = mergeSameVisualLine(rects, fallback);
  return {
    x: backward ? fallback.left : fallback.right,
    top: line.top,
    bottom: line.bottom,
  };
}

export function resolveContainerBounds(
  rootEl: HTMLElement | null,
  boundsSelector: string = DEFAULT_BOUNDS_SELECTOR,
): ViewportBounds {
  let left = 0;
  let top = 0;
  let right = window.innerWidth;
  let bottom = window.innerHeight;

  const viewport = rootEl?.closest<HTMLElement>(boundsSelector);
  if (viewport) {
    const rect = viewport.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      left = Math.max(left, rect.left);
      top = Math.max(top, rect.top);
      right = Math.min(right, rect.right);
      bottom = Math.min(bottom, rect.bottom);
    }
    const dock =
      boundsSelector === DEFAULT_BOUNDS_SELECTOR
        ? viewport.parentElement?.querySelector<HTMLElement>(":scope > .chat-dock")
        : null;
    if (dock) {
      const dockRect = dock.getBoundingClientRect();
      if (
        dockRect.height > 0 &&
        dockRect.top < bottom &&
        dockRect.top > top + TOOLBAR_ESTIMATED_HEIGHT + TOOLBAR_EDGE_MARGIN * 2
      ) {
        bottom = Math.min(bottom, dockRect.top);
      }
    }
  }

  return { left, top, right, bottom };
}

export function computeToolbarPosition(
  anchor: AnchorLine,
  bounds: ViewportBounds,
  toolbarHeight: number,
  preferBelow = false,
  gap: number = TOOLBAR_GAP,
): ToolbarPosition | null {
  if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) return null;

  const minLeft = bounds.left + TOOLBAR_EDGE_MARGIN;
  const maxRight = Math.max(minLeft, bounds.right - TOOLBAR_EDGE_MARGIN);
  const minTop = bounds.top + TOOLBAR_EDGE_MARGIN;
  const maxBottom = Math.max(minTop, bounds.bottom - TOOLBAR_EDGE_MARGIN);
  const maxTop = Math.max(minTop, maxBottom - toolbarHeight);

  const aboveTop = anchor.top - toolbarHeight - gap;
  const belowTop = anchor.bottom + gap;

  let placement: "above" | "below";
  let top: number;
  if (preferBelow && belowTop + toolbarHeight <= maxBottom) {
    placement = "below";
    top = Math.max(minTop, belowTop);
  } else if (aboveTop >= minTop) {
    placement = "above";
    top = Math.min(maxTop, aboveTop);
  } else if (belowTop + toolbarHeight <= maxBottom) {
    placement = "below";
    top = Math.max(minTop, belowTop);
  } else {
    const spaceAbove = anchor.top - minTop;
    const spaceBelow = maxBottom - anchor.bottom;
    if (spaceBelow >= spaceAbove) {
      placement = "below";
      top = Math.max(minTop, Math.min(maxTop, belowTop));
    } else {
      placement = "above";
      top = Math.max(minTop, Math.min(maxTop, aboveTop));
    }
  }

  return {
    anchorX: anchor.x,
    top,
    minLeft,
    maxRight,
    placement,
    toolbarHeight,
    gap,
    anchor,
    bounds,
  };
}

/** The floating pill that acts on selected text. The caller places it. */
export function SelectionToolbar({
  action,
  command,
  tooltipSide,
  className,
  preserveSelectionOnPointerDown = true,
  onPointerDown,
  onActivate,
  onActivateSecondary,
  ...props
}: Omit<ComponentProps<"span">, "role" | "children"> & {
  action: AgentTranscriptSelectionAction;
  command: QuoteCommand;
  tooltipSide: "top" | "bottom";
  preserveSelectionOnPointerDown?: boolean;
  onActivate(): void;
  onActivateSecondary?(secondary: QuoteCommandSecondaryAction): void;
}) {
  const showPrimary = !command.hidePrimary;
  const secondaryActions = command.secondaryActions ?? [];
  const { preview } = command;
  const previewHandlers = useActionPreview(
    showPrimary && preview && !command.disabled ? () => preview() : null,
  );
  return (
    <span
      {...props}
      role="toolbar"
      aria-label={command.title ?? action.title ?? action.label}
      data-agent-annotation-exclude="true"
      className={`flex max-w-full flex-wrap items-center gap-0.5 rounded-full border border-[var(--line-1)] bg-[var(--background-fronted)] p-0.5 shadow-[var(--shadow-panel)] ${className ?? ""}`}
      onPointerDown={(e) => {
        onPointerDown?.(e);
        if (preserveSelectionOnPointerDown) {
          e.preventDefault();
        }
      }}
    >
      {showPrimary ? (
        <QuickTooltip
          label={command.title ?? action.title}
          side={tooltipSide}
          disabled={!command.disabled}
        >
          <span className="inline-flex min-w-0">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-selection-toolbar-primary="true"
              disabled={command.disabled}
              className="h-7 min-w-0 gap-1.5 rounded-full px-2.5 type-meta-strong text-[var(--text-primary)] whitespace-normal break-words hover:bg-[var(--transparency-hover)] disabled:text-[var(--state-danger)] disabled:opacity-100"
              onClick={onActivate}
              {...previewHandlers}
            >
              {action.icon}
              <span>{command.label || action.label}</span>
            </Button>
          </span>
        </QuickTooltip>
      ) : null}
      {secondaryActions.map((secondary, index) => (
        <span key={secondary.id} className="inline-flex min-w-0 items-center gap-0.5">
          {showPrimary || index > 0 ? (
            <span aria-hidden className="mx-0.5 h-3.5 w-px bg-[var(--border-1)]" />
          ) : null}
          <QuickTooltip
            label={secondary.title}
            side={tooltipSide}
            disabled={!secondary.title}
          >
            <span className="inline-flex min-w-0">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={secondary.disabled}
                className="h-7 min-w-0 gap-1.5 rounded-full px-2.5 type-meta-strong text-[var(--text-primary)] whitespace-normal break-words hover:bg-[var(--transparency-hover)]"
                onClick={() => onActivateSecondary?.(secondary)}
              >
                {secondary.icon}
                <span>{secondary.label}</span>
              </Button>
            </span>
          </QuickTooltip>
        </span>
      ))}
    </span>
  );
}

export function AgentTranscriptSelectionActionProvider({
  action,
  rowSelector = DEFAULT_ROW_SELECTOR,
  boundsSelector = DEFAULT_BOUNDS_SELECTOR,
  traverseShadowRoots = false,
  className,
  children,
}: {
  action?: AgentTranscriptSelectionAction | null;
  rowSelector?: string;
  boundsSelector?: string;
  /** Also read text selections inside open ShadowRoots beneath this provider (e.g. embedded document viewers). */
  traverseShadowRoots?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLSpanElement>(null);
  const measuredHeightRef = useRef(TOOLBAR_ESTIMATED_HEIGHT);
  const measuredPrimaryCenterOffsetRef = useRef<number | null>(null);
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const selectionRef = useRef<SelectionState | null>(null);
  selectionRef.current = selection;

  const activateCommand = useCallback(
    (command: QuoteCommand) => {
      if (command.hidePrimary || command.disabled || !command.isValid()) {
        setSelection(null);
        return;
      }
      const result = command.execute?.();
      if (result === false) return;
      clearSelectionWithShadowRoots(root.current, traverseShadowRoots);
      setSelection(null);
    },
    [traverseShadowRoots],
  );

  const activateSecondaryCommand = useCallback(
    (command: QuoteCommand, secondary: QuoteCommandSecondaryAction) => {
      if (secondary.disabled || !command.isValid()) {
        setSelection(null);
        return;
      }
      const result = secondary.execute?.();
      if (result === false) return;
      clearSelectionWithShadowRoots(root.current, traverseShadowRoots);
      setSelection(null);
    },
    [traverseShadowRoots],
  );

  useLayoutEffect(() => {
    if (!selection) return;
    const el = toolbarRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) return;
    measuredHeightRef.current = rect.height;

    let nextPrimaryCenterOffset: number | null = null;
    if (selection.alignPrimary) {
      const primaryEl = el.querySelector<HTMLElement>('[data-selection-toolbar-primary="true"]');
      if (primaryEl) {
        const primaryRect = primaryEl.getBoundingClientRect();
        if (primaryRect.width > 0) {
          nextPrimaryCenterOffset = primaryRect.left - rect.left + primaryRect.width / 2;
          measuredPrimaryCenterOffsetRef.current = nextPrimaryCenterOffset;
        }
      }
    }

    const heightChanged = Math.abs(rect.height - selection.toolbarHeight) > 0.5;
    const offsetChanged =
      nextPrimaryCenterOffset !== null &&
      (selection.primaryCenterOffset === null ||
        Math.abs(nextPrimaryCenterOffset - selection.primaryCenterOffset) > 0.5);

    if (!heightChanged && !offsetChanged) return;

    const adjusted = heightChanged
      ? computeToolbarPosition(selection.anchor, selection.bounds, rect.height, false, selection.gap)
      : null;
    if (heightChanged && !adjusted) {
      setSelection(null);
      return;
    }
    setSelection((prev) =>
      prev
        ? {
            ...prev,
            ...(adjusted ?? {}),
            primaryCenterOffset: nextPrimaryCenterOffset,
          }
        : null,
    );
  }, [selection]);

  useEffect(() => {
    if (!action) {
      setSelection(null);
      return;
    }

    let hasSelection = false;
    let visibleSelection = false;
    let pointerSelecting = false;
    let pointerType = "";
    let suppressUntilNextGesture = false;
    let pendingPointerUp: PendingPointerUp | null = null;
    let boundPointerAnchor: BoundPointerAnchor | null = null;
    let activeCapture: {
      readonly command: QuoteCommand;
      readonly range: Range;
      readonly row: HTMLElement;
      readonly sel: Selection;
    } | null = null;
    let scrollRaf = 0;
    let pointerUpRaf = 0;
    const shadowScrollRoots = new Set<ShadowRoot>();

    const handleScroll = (event: Event) => {
      if (!hasSelection) return;
      if (boundPointerAnchor) {
        const target = event.target;
        const scrolledInsideRow =
          (target instanceof Node && boundPointerAnchor.row.contains(target)) ||
          (typeof ShadowRoot !== "undefined" &&
            target instanceof Node &&
            target.getRootNode() instanceof ShadowRoot);
        if (scrolledInsideRow) {
          boundPointerAnchor = null;
        }
      }
      scheduleViewportSync();
    };

    const watchShadowScrollRoot = (range: Range) => {
      if (!traverseShadowRoots || typeof ShadowRoot === "undefined") return;
      let rootNode: Node | null = range.startContainer.getRootNode();
      while (rootNode instanceof ShadowRoot) {
        if (!shadowScrollRoots.has(rootNode)) {
          shadowScrollRoots.add(rootNode);
          rootNode.addEventListener("scroll", handleScroll, { capture: true, passive: true });
        }
        rootNode = rootNode.host.getRootNode();
      }
    };

    const cancelPointerUpSync = () => {
      if (pointerUpRaf) {
        window.cancelAnimationFrame(pointerUpRaf);
        pointerUpRaf = 0;
      }
    };

    const hideToolbar = () => {
      if (visibleSelection || selectionRef.current) {
        visibleSelection = false;
        selectionRef.current = null;
        setSelection(null);
      }
    };

    const clearSelection = () => {
      hasSelection = false;
      activeCapture = null;
      hideToolbar();
    };

    const positionFromCapture = (captured: NonNullable<typeof activeCapture>) => {
      const bounds = resolveContainerBounds(root.current, boundsSelector);

      if (pendingPointerUp) {
        const isFresh = performance.now() - pendingPointerUp.at <= POINTER_UP_FRESHNESS_MS;
        if (isFresh) {
          const rowRect = captured.row.getBoundingClientRect();
          const clampedY =
            bounds.bottom > bounds.top + 2
              ? Math.min(Math.max(pendingPointerUp.y, bounds.top + 1), bounds.bottom - 1)
              : pendingPointerUp.y;
          boundPointerAnchor = {
            row: captured.row,
            offsetX: pendingPointerUp.x - rowRect.left,
            offsetY: clampedY - rowRect.top,
          };
        }
        pendingPointerUp = null;
      }

      if (boundPointerAnchor && boundPointerAnchor.row !== captured.row) {
        boundPointerAnchor = null;
      }

      let anchor: AnchorLine | null = null;
      let alignPrimary = false;
      let gap = TOOLBAR_GAP;
      if (boundPointerAnchor) {
        const rowRect = captured.row.getBoundingClientRect();
        const pointerX = rowRect.left + boundPointerAnchor.offsetX;
        const pointerY = rowRect.top + boundPointerAnchor.offsetY;
        anchor = { x: pointerX, top: pointerY, bottom: pointerY };
        alignPrimary = !captured.command.hidePrimary;
        gap = POINTER_TOOLBAR_GAP;
      } else {
        const rects = getSelectionClientRects(captured.range);
        const inShadow =
          traverseShadowRoots &&
          typeof ShadowRoot !== "undefined" &&
          captured.range.startContainer.getRootNode() instanceof ShadowRoot;
        if (inShadow && rects.length > 0) {
          const tail = rects[rects.length - 1]!;
          const line = mergeSameVisualLine(rects, tail);
          anchor = { x: tail.right, top: line.top, bottom: line.bottom };
        } else {
          anchor = resolveFocusAnchorLine(captured.sel, rects);
        }
      }
      if (!anchor) {
        clearSelection();
        return;
      }

      const pos = computeToolbarPosition(anchor, bounds, measuredHeightRef.current, false, gap);
      if (!pos) {
        hideToolbar();
        return;
      }
      visibleSelection = true;
      setSelection({
        command: captured.command,
        ...pos,
        alignPrimary,
        primaryCenterOffset: alignPrimary ? measuredPrimaryCenterOffsetRef.current : null,
      });
    };

    const capture = () => {
      if (root.current?.closest('[inert], [aria-hidden="true"]')) return null;
      const sel = window.getSelection();
      if (!sel) return null;
      const range = getComposedSelectionRange(sel, root.current, traverseShadowRoots);
      if (!range) return null;
      const row = resolveRangeRow(range, root.current, rowSelector, traverseShadowRoots);
      if (!row) return null;
      const command = action.capture({ row, range });
      if (!command) return null;
      return { command, range, row, sel };
    };

    const syncSelection = () => {
      if (pointerSelecting) {
        clearSelection();
        return;
      }
      if (suppressUntilNextGesture) {
        const sel = window.getSelection();
        if (!sel?.rangeCount || sel.isCollapsed) {
          suppressUntilNextGesture = false;
        }
        clearSelection();
        return;
      }

      const captured = capture();
      if (!captured) {
        boundPointerAnchor = null;
        clearSelection();
        return;
      }
      hasSelection = true;
      activeCapture = captured;
      watchShadowScrollRoot(captured.range);
      positionFromCapture(captured);
    };

    const scheduleViewportSync = () => {
      if (!hasSelection) return;
      if (scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = 0;
        if (
          activeCapture &&
          !pointerSelecting &&
          !suppressUntilNextGesture &&
          activeCapture.range.startContainer.isConnected &&
          activeCapture.row.isConnected &&
          !activeCapture.range.collapsed
        ) {
          positionFromCapture(activeCapture);
          return;
        }
        syncSelection();
      });
    };

    const handleResize = () => {
      pendingPointerUp = null;
      boundPointerAnchor = null;
      scheduleViewportSync();
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (toolbarRef.current?.contains(e.target as Node)) return;
      if (!e.isPrimary || (e.pointerType === "mouse" && (e.button !== 0 || e.ctrlKey))) return;
      cancelPointerUpSync();
      pointerSelecting = true;
      pointerType = e.pointerType;
      suppressUntilNextGesture = false;
      pendingPointerUp = null;
      boundPointerAnchor = null;
      clearSelection();
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (toolbarRef.current?.contains(e.target as Node)) return;
      if (!pointerSelecting) return;
      if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
      pendingPointerUp = {
        x: e.clientX,
        y: e.clientY,
        at: performance.now(),
      };
      cancelPointerUpSync();
      pointerUpRaf = window.requestAnimationFrame(() => {
        pointerUpRaf = 0;
        pointerSelecting = false;
        syncSelection();
      });
    };

    const handlePointerCancel = () => {
      cancelPointerUpSync();
      if (!pointerSelecting) return;
      pointerSelecting = false;
      pendingPointerUp = null;
      boundPointerAnchor = null;
      // A long press that selects text ends in pointercancel or contextmenu:
      // the browser takes the touch over and the selection is ready.
      if (pointerType !== "mouse") {
        syncSelection();
        return;
      }
      suppressUntilNextGesture = true;
      clearSelection();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isImeKeyboardEvent(e)) return;
      if (e.key === "Escape") {
        if (visibleSelection || selectionRef.current) {
          e.preventDefault();
          e.stopPropagation();
          boundPointerAnchor = null;
          pendingPointerUp = null;
          clearSelection();
        }
        return;
      }
      if (
        visibleSelection &&
        selectionRef.current &&
        !selectionRef.current.command.hidePrimary &&
        !selectionRef.current.command.disabled &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key === "r" || e.key === "R") &&
        !isEditableEventTarget(e.target)
      ) {
        e.preventDefault();
        e.stopPropagation();
        activateCommand(selectionRef.current.command);
        return;
      }
      if (!NON_SELECTION_MODIFIER_KEYS.has(e.key)) {
        suppressUntilNextGesture = false;
        pendingPointerUp = null;
        boundPointerAnchor = null;
      }
    };

    document.addEventListener("selectionchange", syncSelection);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown, { capture: true, passive: true });
    window.addEventListener("pointerup", handlePointerUp, { capture: true, passive: true });
    window.addEventListener("pointercancel", handlePointerCancel, { capture: true, passive: true });
    window.addEventListener("contextmenu", handlePointerCancel, { capture: true, passive: true });
    window.addEventListener("blur", handlePointerCancel, { passive: true });
    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    window.addEventListener("resize", handleResize, { passive: true });
    return () => {
      if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
      cancelPointerUpSync();
      for (const sr of shadowScrollRoots) {
        sr.removeEventListener("scroll", handleScroll, { capture: true });
      }
      shadowScrollRoots.clear();
      selectionRef.current = null;
      setSelection(null);
      document.removeEventListener("selectionchange", syncSelection);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown, { capture: true });
      window.removeEventListener("pointerup", handlePointerUp, { capture: true });
      window.removeEventListener("pointercancel", handlePointerCancel, { capture: true });
      window.removeEventListener("contextmenu", handlePointerCancel, { capture: true });
      window.removeEventListener("blur", handlePointerCancel);
      window.removeEventListener("scroll", handleScroll, { capture: true });
      window.removeEventListener("resize", handleResize);
    };
  }, [action, activateCommand, boundsSelector, rowSelector, traverseShadowRoots]);

  const inDialog = root.current?.closest('[data-slot="dialog-content"]');
  const inDrawer = root.current?.closest('[data-slot="drawer-content"]');

  return (
    <TranscriptSelectionActionContext value={action ?? null}>
      <div ref={root} className={className}>
        {children}
        {selection &&
          action &&
          typeof document !== "undefined" &&
          createPortal(
            <SelectionToolbar
              ref={toolbarRef}
              action={action}
              command={selection.command}
              tooltipSide={selection.placement === "below" ? "bottom" : "top"}
              className={inDialog
                ? "fixed z-[var(--z-dialog-popover)]"
                : inDrawer ? "fixed z-[var(--z-panel-popover)]" : "fixed z-[var(--z-panel)]"}
              style={{
                left: 0,
                top: selection.top,
                maxWidth: Math.max(0, selection.maxRight - selection.minLeft),
                transform: `translateX(max(${selection.minLeft}px, min(calc(${selection.maxRight}px - 100%), ${
                  selection.alignPrimary && selection.primaryCenterOffset !== null
                    ? `${selection.anchorX - selection.primaryCenterOffset}px`
                    : `calc(${selection.anchorX}px - 50%)`
                })))`,
              }}
              onActivate={() => activateCommand(selection.command)}
              onActivateSecondary={(secondary) => activateSecondaryCommand(selection.command, secondary)}
            />,
            document.body,
          )}
      </div>
    </TranscriptSelectionActionContext>
  );
}
