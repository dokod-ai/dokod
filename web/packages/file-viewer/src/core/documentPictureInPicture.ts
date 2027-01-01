export interface DocumentPictureInPictureOptions {
  readonly width?: number;
  readonly height?: number;
  readonly disallowReturnToOpener?: boolean;
  readonly preferInitialWindowPlacement?: boolean;
}

export interface DocumentPictureInPictureEnterEvent extends Event {
  readonly window?: Window | null;
}

export interface DocumentPictureInPictureApi {
  readonly window: Window | null;
  requestWindow(options?: DocumentPictureInPictureOptions): Promise<Window>;
  addEventListener?(
    type: "enter",
    listener: (event: DocumentPictureInPictureEnterEvent) => void,
  ): void;
  removeEventListener?(
    type: "enter",
    listener: (event: DocumentPictureInPictureEnterEvent) => void,
  ): void;
}

const SYNCED_ROOT_ATTRIBUTES = [
  "data-theme",
  "data-text-layout",
  "class",
  "lang",
  "dir",
  "style",
] as const;

const DEFAULT_DOC_PIP_WIDTH = 480;
const DEFAULT_DOC_PIP_HEIGHT = 270;
const MIN_DOC_PIP_WIDTH = 320;
const MAX_DOC_PIP_WIDTH = 640;
const MIN_DOC_PIP_HEIGHT = 220;
const MAX_DOC_PIP_HEIGHT = 540;

export function getDocumentPictureInPictureApi(): DocumentPictureInPictureApi | null {
  if (typeof window === "undefined") return null;
  const candidate = (
    window as Window & {
      documentPictureInPicture?: DocumentPictureInPictureApi;
    }
  ).documentPictureInPicture;
  if (!candidate || typeof candidate.requestWindow !== "function") {
    return null;
  }
  return candidate;
}

export function isDocumentPictureInPictureSupported(): boolean {
  return getDocumentPictureInPictureApi() !== null;
}

export function getActiveDocumentPictureInPictureWindow(): Window | null {
  const api = getDocumentPictureInPictureApi();
  if (!api) return null;
  const pipWin = api.window;
  if (!pipWin || pipWin.closed) return null;
  return pipWin;
}

/**
 * Returns true when `element` currently resides in the active Document
 * Picture-in-Picture window. Avoids `instanceof Node` checks so cross-realm
 * documents (real multi-window Chromium and JSDOM) work reliably.
 */
export function isElementInDocumentPictureInPicture(element: unknown): boolean {
  if (!element || typeof element !== "object") return false;
  const pipWin = getActiveDocumentPictureInPictureWindow();
  const pipDoc = pipWin?.document;
  if (!pipDoc) return false;
  if (
    "ownerDocument" in element &&
    (element as { ownerDocument?: Document | null }).ownerDocument === pipDoc
  ) {
    return true;
  }
  try {
    if (
      typeof pipDoc.contains === "function" &&
      pipDoc.contains(element as Node)
    ) {
      return true;
    }
  } catch {
    // Non-Node test doubles or detached cross-realm elements.
  }
  return false;
}

export function computeDocumentPipWindowSize(
  video: HTMLVideoElement | null,
): { readonly width: number; readonly height: number } {
  const naturalWidth = video?.videoWidth ?? 0;
  const naturalHeight = video?.videoHeight ?? 0;
  const rect =
    naturalWidth > 0 && naturalHeight > 0
      ? null
      : video?.getBoundingClientRect();
  const sourceWidth =
    naturalWidth > 0 ? naturalWidth : (rect?.width ?? 0);
  const sourceHeight =
    naturalHeight > 0 ? naturalHeight : (rect?.height ?? 0);

  if (sourceWidth <= 0 || sourceHeight <= 0) {
    return { width: DEFAULT_DOC_PIP_WIDTH, height: DEFAULT_DOC_PIP_HEIGHT };
  }

  const ratio = sourceWidth / sourceHeight;
  let width: number;
  let height: number;
  if (ratio >= 1) {
    width = Math.min(
      MAX_DOC_PIP_WIDTH,
      Math.max(MIN_DOC_PIP_WIDTH, Math.round(DEFAULT_DOC_PIP_WIDTH)),
    );
    height = Math.round(width / ratio);
    if (height < MIN_DOC_PIP_HEIGHT) {
      height = MIN_DOC_PIP_HEIGHT;
      width = Math.min(MAX_DOC_PIP_WIDTH, Math.round(height * ratio));
    } else if (height > MAX_DOC_PIP_HEIGHT) {
      height = MAX_DOC_PIP_HEIGHT;
      width = Math.max(MIN_DOC_PIP_WIDTH, Math.round(height * ratio));
    }
  } else {
    height = Math.min(MAX_DOC_PIP_HEIGHT, 480);
    width = Math.round(height * ratio);
    if (width < MIN_DOC_PIP_WIDTH) {
      width = MIN_DOC_PIP_WIDTH;
    }
  }
  return { width, height };
}

function syncRootAttributes(sourceDoc: Document, pipDoc: Document): void {
  const sourceRoot = sourceDoc.documentElement;
  const targetRoot = pipDoc.documentElement;
  if (!sourceRoot || !targetRoot) return;
  for (const attr of SYNCED_ROOT_ATTRIBUTES) {
    const value = sourceRoot.getAttribute(attr);
    if (value === null) {
      targetRoot.removeAttribute(attr);
    } else {
      targetRoot.setAttribute(attr, value);
    }
  }
}

function appendLinkStylesheet(
  pipDoc: Document,
  href: string,
  media?: string | null,
  crossOrigin?: string | null,
): void {
  const link = pipDoc.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  if (media) link.media = media;
  if (crossOrigin) link.crossOrigin = crossOrigin;
  pipDoc.head.appendChild(link);
}

function appendInlineStylesheet(pipDoc: Document, cssText: string): void {
  if (!cssText.trim()) return;
  const style = pipDoc.createElement("style");
  style.textContent = cssText;
  pipDoc.head.appendChild(style);
}

function copyStylesheets(sourceDoc: Document, pipDoc: Document): void {
  const seenNodes = new Set<Node>();
  const seenHrefs = new Set<string>();

  for (const sheet of Array.from(sourceDoc.styleSheets ?? [])) {
    if (sheet.ownerNode) {
      seenNodes.add(sheet.ownerNode);
    }
    if (sheet.href) {
      if (seenHrefs.has(sheet.href)) continue;
      seenHrefs.add(sheet.href);
      const ownerLink =
        sheet.ownerNode && "crossOrigin" in sheet.ownerNode
          ? (sheet.ownerNode as HTMLLinkElement)
          : null;
      appendLinkStylesheet(
        pipDoc,
        sheet.href,
        sheet.media?.mediaText || null,
        ownerLink?.crossOrigin || null,
      );
      continue;
    }
    let cssText = "";
    try {
      cssText = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join("\n");
    } catch {
      // Fall back to the owner <style> textContent when cssRules cannot be read.
    }
    if (!cssText && sheet.ownerNode && "textContent" in sheet.ownerNode) {
      cssText = sheet.ownerNode.textContent ?? "";
    }
    appendInlineStylesheet(pipDoc, cssText);
  }

  for (const node of Array.from(
    sourceDoc.querySelectorAll('link[rel="stylesheet"], style'),
  )) {
    if (seenNodes.has(node)) continue;
    seenNodes.add(node);
    if (node.tagName.toLowerCase() === "link") {
      const link = node as HTMLLinkElement;
      const href = link.href || link.getAttribute("href");
      if (!href || seenHrefs.has(href)) continue;
      seenHrefs.add(href);
      appendLinkStylesheet(pipDoc, href, link.media || null, link.crossOrigin || null);
    } else {
      appendInlineStylesheet(pipDoc, node.textContent ?? "");
    }
  }

  const adopted = (
    sourceDoc as Document & { adoptedStyleSheets?: readonly CSSStyleSheet[] }
  ).adoptedStyleSheets;
  if (adopted && adopted.length > 0) {
    for (const sheet of adopted) {
      try {
        const cssText = Array.from(sheet.cssRules)
          .map((rule) => rule.cssText)
          .join("\n");
        appendInlineStylesheet(pipDoc, cssText);
      } catch {
        // Ignore unreadable adopted stylesheets.
      }
    }
  }

  const baseStyle = pipDoc.createElement("style");
  baseStyle.setAttribute("data-dokod-doc-pip-base", "true");
  baseStyle.textContent = [
    "html, body {",
    "  margin: 0;",
    "  padding: 0;",
    "  width: 100%;",
    "  height: 100%;",
    "  overflow: hidden;",
    "  background: var(--black-stationary);",
    "}",
  ].join("\n");
  pipDoc.head.appendChild(baseStyle);
}

/**
 * Copies styles and theme/language attributes into a Document PiP window and
 * keeps theme/locale attributes mirrored until the returned cleanup runs.
 */
export function syncDocumentPipWindowDocument(
  sourceDoc: Document,
  pipDoc: Document,
  options?: { readonly title?: string },
): () => void {
  if (options?.title) {
    pipDoc.title = options.title;
  }
  syncRootAttributes(sourceDoc, pipDoc);
  copyStylesheets(sourceDoc, pipDoc);

  if (typeof MutationObserver === "undefined" || !sourceDoc.documentElement) {
    return () => undefined;
  }

  const observer = new MutationObserver(() => {
    syncRootAttributes(sourceDoc, pipDoc);
  });
  observer.observe(sourceDoc.documentElement, {
    attributes: true,
    attributeFilter: [...SYNCED_ROOT_ATTRIBUTES],
  });

  return () => {
    observer.disconnect();
  };
}
