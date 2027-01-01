import { useLayoutEffect, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { HtmlPreviewSelection } from "@dokod/file-viewer/react";
import { InboxLinedIcon, QuoteIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { formatLocaleNumber, t } from "../../../i18n";
import { buildPreviewOriginUrl, isSelectableDocumentFile } from "../../../shared/chat/previewOrigin";
import {
  SelectionToolbar,
  computeToolbarPosition,
  type AgentTranscriptSelectionAction,
  type QuoteCommand,
  type QuoteCommandSecondaryAction,
  type ViewportBounds,
} from "../../../shared/chat/quoteSelection";
import type {
  PreviewQuotePayload,
  PreviewSaveInboxExcerptInput,
  WebsiteArtifact,
} from "../contract";

const MAX_QUOTE_TEXT = 12_000;
const MAX_INBOX_NOTE_BODY_RUNES = 4_000;
const QUOTE_LABEL_CHARS = 32;
const MAX_ORIGIN_TITLE = 300;
const MAX_ORIGIN_LOCATION = 1_000;
const POINTER_GAP = 6;

const EXCLUDED_SELECTOR =
  "[data-agent-annotation-exclude], button, input, textarea, select, [role=button], [contenteditable], [hidden], [inert], [aria-hidden=true], .sr-only, script, style, template, noscript, svg";

const BLOCK_SELECTOR =
  "address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul";

export const isSelectableSidebarDocument = isSelectableDocumentFile;

function formatQuoteChipLabel(text: string): string {
  const flat = text.replace(/\s+/gu, " ").trim();
  const chars = Array.from(flat);
  const body =
    chars.length > QUOTE_LABEL_CHARS ? `${chars.slice(0, QUOTE_LABEL_CHARS).join("")}…` : flat;
  return `“${body}”`;
}

function sanitizeOriginField(value: string | undefined, maxChars: number): string {
  if (!value) return "";
  return value.replace(/\p{Cc}+/gu, " ").trim().slice(0, maxChars);
}

function nearestHeadingInRoot(node: Node | null): string {
  const startEl = node?.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
  if (!startEl) return "";
  const direct = startEl.closest("h1,h2,h3,h4,h5,h6");
  if (direct) {
    return sanitizeOriginField(direct.textContent ?? "", 120);
  }
  let current: Element | null = startEl;
  while (current) {
    let sibling = current.previousElementSibling;
    while (sibling) {
      if (/^H[1-6]$/.test(sibling.tagName)) {
        const heading = sanitizeOriginField(sibling.textContent ?? "", 120);
        if (heading) return heading;
      }
      sibling = sibling.previousElementSibling;
    }
    current = current.parentElement;
  }
  return "";
}

function clampRangeToElement(containerEl: HTMLElement, range: Range): Range | null {
  const doc = containerEl.ownerDocument ?? document;
  const R = doc.defaultView?.Range ?? Range;
  const bounds = doc.createRange();
  bounds.selectNodeContents(containerEl);
  if (
    range.compareBoundaryPoints(R.START_TO_END, bounds) <= 0 ||
    range.compareBoundaryPoints(R.END_TO_START, bounds) >= 0
  ) {
    return null;
  }
  const clamped = range.cloneRange();
  if (clamped.compareBoundaryPoints(R.START_TO_START, bounds) < 0) {
    clamped.setStart(bounds.startContainer, bounds.startOffset);
  }
  if (clamped.compareBoundaryPoints(R.END_TO_END, bounds) > 0) {
    clamped.setEnd(bounds.endContainer, bounds.endOffset);
  }
  return clamped.collapsed ? null : clamped;
}

function isRootInsideElement(containerEl: HTMLElement, root: Node): boolean {
  if (root === containerEl) return true;
  if (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) {
    let host: Element | null = root.host;
    while (host) {
      if (containerEl.contains(host)) return true;
      const hostRoot = host.getRootNode();
      host = typeof ShadowRoot !== "undefined" && hostRoot instanceof ShadowRoot ? hostRoot.host : null;
    }
    return false;
  }
  return containerEl.contains(root);
}

function extractSelectionFromRange(
  row: HTMLElement,
  rawRange: Range,
): {
  readonly text: string;
  readonly location?: string;
} | null {
  if (rawRange.collapsed) return null;
  const rootNode = rawRange.startContainer.getRootNode();
  const inShadow = typeof ShadowRoot !== "undefined" && rootNode instanceof ShadowRoot;
  if (inShadow && !isRootInsideElement(row, rootNode)) return null;

  const range = inShadow ? rawRange : clampRangeToElement(row, rawRange);
  if (!range) return null;

  const doc = range.startContainer.ownerDocument ?? document;
  const R = doc.defaultView?.Range ?? Range;
  const traversalRoot: Node = inShadow
    ? range.commonAncestorContainer.nodeType === 1 || range.commonAncestorContainer.nodeType === 11
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement ?? rootNode
    : row;

  const nodeRange = doc.createRange();
  const parts: string[] = [];
  let pendingSeparator = false;
  let hasOutput = false;

  const visit = (node: Node, inPre: boolean) => {
    if (node.nodeType === 3 /* Node.TEXT_NODE */) {
      const textNode = node as Text;
      if (!textNode.length) return;
      nodeRange.selectNodeContents(textNode);
      if (range.compareBoundaryPoints(R.START_TO_END, nodeRange) <= 0) return;
      if (range.compareBoundaryPoints(R.END_TO_START, nodeRange) >= 0) return;
      const start = range.startContainer === textNode ? range.startOffset : 0;
      const end = range.endContainer === textNode ? range.endOffset : textNode.length;
      if (end <= start) return;
      const slice = textNode.data.slice(start, end);
      if (!slice) return;
      if (!inPre && !/\S/u.test(slice)) {
        if (!hasOutput || pendingSeparator) return;
      }
      if (pendingSeparator && hasOutput) {
        parts.push("\n");
      }
      pendingSeparator = false;
      parts.push(slice);
      hasOutput = true;
      return;
    }
    if (node.nodeType === 11 /* Node.DOCUMENT_FRAGMENT_NODE (ShadowRoot) */) {
      for (const child of node.childNodes) visit(child, inPre);
      return;
    }
    if (node.nodeType !== 1 /* Node.ELEMENT_NODE */) return;
    const element = node as Element;
    if (element.matches(EXCLUDED_SELECTOR)) return;
    const nextInPre = inPre || element.tagName === "PRE";
    const isBlock = element.matches(BLOCK_SELECTOR);
    if (isBlock || element.tagName === "BR") pendingSeparator = true;
    for (const child of element.childNodes) visit(child, nextInPre);
    if (isBlock) pendingSeparator = true;
  };

  visit(traversalRoot, false);
  const text = parts
    .join("")
    .replace(/\r\n?/gu, "\n")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  if (!text) return null;
  const location = nearestHeadingInRoot(range.startContainer) || undefined;
  return { text, location };
}

export interface SidebarSelectionSource {
  readonly title: string;
  readonly name: string;
  readonly html: boolean;
  readonly artifact?: Pick<WebsiteArtifact, "kind" | "id">;
  readonly resourceId?: string;
}

export interface SidebarSelectionCallbacks {
  readonly canQuote: () => boolean;
  readonly onQuote: (payload: PreviewQuotePayload, options?: { readonly label?: string }) => boolean;
  readonly canSaveToInbox: () => boolean;
  readonly onSaveToInbox: (input: PreviewSaveInboxExcerptInput) => boolean;
}

export function buildSidebarSelectionCommand(
  selection: { readonly text: string; readonly location?: string; readonly tooLong?: boolean },
  source: SidebarSelectionSource,
  callbacks: SidebarSelectionCallbacks,
  isValid: () => boolean,
): QuoteCommand | null {
  const text = selection.text.trim();
  if (!text) return null;
  const canQuote = callbacks.canQuote() && Boolean(source.artifact);
  const hasInboxProvenance =
    (source.artifact?.kind === "drive-item" && Boolean(source.artifact.id)) || Boolean(source.resourceId);
  const canSave = callbacks.canSaveToInbox() && hasInboxProvenance;
  if (!canQuote && !canSave) return null;

  const title = sanitizeOriginField(source.title || source.name, MAX_ORIGIN_TITLE) || "Document";
  const location = sanitizeOriginField(selection.location, MAX_ORIGIN_LOCATION) || undefined;
  const inboxTooLong = Boolean(selection.tooLong) || Array.from(text).length > MAX_INBOX_NOTE_BODY_RUNES;

  const secondaryActions: QuoteCommandSecondaryAction[] = canSave
    ? [
        {
          id: "save-to-inbox",
          label: t("agent.conversation.saveToInbox"),
          icon: <InboxLinedIcon size={13} aria-hidden />,
          ...(inboxTooLong
            ? {
                disabled: true,
                title: t("agent.conversation.saveToInboxTooLongTitle", {
                  max: formatLocaleNumber(MAX_INBOX_NOTE_BODY_RUNES),
                }),
              }
            : {
                execute: () =>
                  callbacks.onSaveToInbox({
                    text,
                    title,
                    ...(location ? { location } : {}),
                    ...(source.artifact ? { artifact: source.artifact } : {}),
                    name: source.name,
                    ...(source.resourceId ? { resourceId: source.resourceId } : {}),
                  }),
              }),
        },
      ]
    : [];

  if (!canQuote) {
    return {
      hidePrimary: true,
      secondaryActions,
      isValid,
    };
  }

  if (selection.tooLong || text.length > MAX_QUOTE_TEXT) {
    return {
      label: t("agent.conversation.quoteSelection.tooLongLabel"),
      disabled: true,
      title: t("agent.conversation.quoteSelection.tooLongTitle", {
        max: formatLocaleNumber(MAX_QUOTE_TEXT),
      }),
      ...(secondaryActions.length > 0 ? { secondaryActions } : {}),
      isValid,
    };
  }

  const originUrl = buildPreviewOriginUrl(source.artifact!, { html: source.html });
  const payload: PreviewQuotePayload = {
    text,
    scope: "excerpt",
    origin: {
      title,
      ...(location ? { location } : {}),
      url: originUrl,
    },
  };

  return {
    ...(secondaryActions.length > 0 ? { secondaryActions } : {}),
    isValid,
    execute: () => callbacks.onQuote(payload, { label: formatQuoteChipLabel(text) }),
  };
}

export function createSidebarSelectionAction(
  source: SidebarSelectionSource,
  callbacks: SidebarSelectionCallbacks,
): AgentTranscriptSelectionAction {
  return {
    id: source.html ? "sidebar-html-quote" : "sidebar-document-quote",
    label: t("agent.conversation.quoteSelection.label"),
    icon: <QuoteIcon size={13} aria-hidden />,
    capture({ row, range }) {
      const extracted = extractSelectionFromRange(row, range);
      if (!extracted) return null;
      const anchor = range.startContainer;
      return buildSidebarSelectionCommand(extracted, source, callbacks, () => anchor.isConnected);
    },
    captureText({ sourceElement, text }) {
      return buildSidebarSelectionCommand({ text }, source, callbacks, () => sourceElement.isConnected);
    },
  };
}

export interface SidebarHtmlSelection {
  readonly command: QuoteCommand;
  readonly selection: HtmlPreviewSelection;
}

function intersectBounds(a: ViewportBounds, b: ViewportBounds): ViewportBounds {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

function visibleIframeBounds(frame: HTMLIFrameElement): ViewportBounds {
  let bounds: ViewportBounds = {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
  };
  bounds = intersectBounds(bounds, frame.getBoundingClientRect());
  for (let node = frame.parentElement; node && node !== document.body; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (overflowX === "visible" && overflowY === "visible") continue;
    bounds = intersectBounds(bounds, node.getBoundingClientRect());
  }
  return bounds;
}

/**
 * Floating selection toolbar for sandboxed HTML previews in the right sidebar.
 * Portaled to `document.body` so nested scroll/overflow wrappers never clip it.
 */
export function SidebarHtmlSelectionToolbar({
  ref,
  frame,
  action,
  selection,
  onToolbarPointerDown,
  onDismiss,
}: {
  ref: RefObject<HTMLSpanElement | null>;
  frame: HTMLIFrameElement | null;
  action: AgentTranscriptSelectionAction;
  selection: SidebarHtmlSelection;
  onToolbarPointerDown?: (event: ReactPointerEvent<HTMLSpanElement>) => void;
  onDismiss(): void;
}) {
  const { command, selection: htmlSel } = selection;

  useLayoutEffect(() => {
    const toolbar = ref.current;
    if (!toolbar || !frame) return;
    const box = frame.getBoundingClientRect();
    const bounds = visibleIframeBounds(frame);
    const size = toolbar.getBoundingClientRect();
    const zoom = frame.offsetWidth > 0 ? box.width / frame.offsetWidth : 1;

    const top = Math.max(bounds.top, box.top + htmlSel.rect.top * zoom);
    const bottom = Math.min(bounds.bottom, box.top + (htmlSel.rect.top + htmlSel.rect.height) * zoom);
    if (bottom <= top) {
      toolbar.style.visibility = "hidden";
      return;
    }

    const center =
      box.left +
      (htmlSel.pointer ? htmlSel.pointer.x : htmlSel.rect.left + htmlSel.rect.width / 2) * zoom;
    const pointerY = htmlSel.pointer
      ? Math.max(top, Math.min(bottom, box.top + htmlSel.pointer.y * zoom))
      : undefined;
    const pos =
      pointerY === undefined
        ? computeToolbarPosition({ x: center, top, bottom }, bounds, size.height)
        : computeToolbarPosition(
            { x: center, top: pointerY - 1, bottom: pointerY + 1 },
            bounds,
            size.height,
            false,
            POINTER_GAP,
          );
    if (!pos) {
      toolbar.style.visibility = "hidden";
      return;
    }

    const left = Math.max(pos.minLeft, Math.min(pos.maxRight - size.width, center - size.width / 2));
    toolbar.style.visibility = "";
    toolbar.style.left = `${left}px`;
    toolbar.style.top = `${pos.top}px`;
  }, [command, frame, htmlSel, ref]);

  if (typeof document === "undefined" || !frame) return null;

  return createPortal(
    <SelectionToolbar
      ref={ref}
      action={action}
      command={command}
      tooltipSide="top"
      preserveSelectionOnPointerDown={false}
      tabIndex={-1}
      className="fixed z-[var(--z-panel-popover)] w-max outline-none select-none"
      onPointerDownCapture={onToolbarPointerDown}
      onKeyDown={(event) => {
        if (isImeKeyboardEvent(event) || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
      }}
      onBlur={({ currentTarget, relatedTarget }) => {
        if (relatedTarget !== frame && !currentTarget.contains(relatedTarget)) onDismiss();
      }}
      onActivate={() => {
        if (command.hidePrimary || command.disabled || !command.isValid()) {
          onDismiss();
          return;
        }
        if (command.execute?.() === false) return;
        onDismiss();
      }}
      onActivateSecondary={(secondary) => {
        if (secondary.disabled || !command.isValid()) {
          onDismiss();
          return;
        }
        if (secondary.execute?.() === false) return;
        onDismiss();
      }}
    />,
    document.body,
  );
}
