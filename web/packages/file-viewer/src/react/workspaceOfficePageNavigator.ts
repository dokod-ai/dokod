import { viewerStyles } from "./assetPaths.ts";
const NAVIGATOR_STYLE_ID = "workspace-office-page-navigator-style";
const NAVIGATOR_CLASS = "workspace-office-page-navigator";
const MAX_OFFICE_THUMBNAILS = 100;

export const navigatorCss = `
.workspace-office-page-layout {
  display: grid !important;
  grid-template-columns: 176px minmax(0, 1fr) !important;
  grid-template-rows: minmax(0, 1fr) !important;
  height: 100% !important;
  min-height: 0 !important;
  padding: 0 !important;
}
.workspace-office-page-layout > .workspace-office-page-navigator {
  grid-column: 1;
  grid-row: 1;
}
.workspace-office-page-layout > .docx-wrapper,
.workspace-office-page-layout > .pptx-render-surface {
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto !important;
}
.workspace-office-page-layout > .pptx-loading,
.workspace-office-page-layout > .pptx-error {
  grid-column: 2;
  z-index: 5;
}
.workspace-office-page-layout > .pptx-slideshow-button {
  display: none !important;
}
.workspace-office-page-layout .flyfish-pptx-slide-slot[hidden] {
  display: none !important;
}
.workspace-office-page-navigator {
  box-sizing: border-box;
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
  padding: 14px 12px;
  border-right: 1px solid var(--line-1);
  background: var(--file-viewer-surface, var(--background-panel));
}
.workspace-office-page-thumbnail {
  box-sizing: border-box;
  position: relative;
  width: 150px;
  height: 108px;
  flex: 0 0 auto;
  overflow: hidden;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 5px;
  background: var(--white-stationary);
  cursor: pointer;
}
.workspace-office-page-thumbnail:hover,
.workspace-office-page-thumbnail:focus-visible,
.workspace-office-page-thumbnail[aria-current="page"] {
  border-color: var(--border-focus);
  outline: none;
}
.workspace-office-page-thumbnail > .workspace-office-page-thumbnail-content {
  position: absolute;
  left: 4px;
  top: 4px;
  transform-origin: 0 0;
  pointer-events: none;
}
.workspace-office-page-thumbnail-number {
  position: absolute;
  right: 5px;
  bottom: 3px;
  z-index: 2;
  min-width: 18px;
  border-radius: 3px;
  background: var(--background-fronted);
  color: var(--text-secondary);
  font: 11px/18px system-ui, sans-serif;
  text-align: center;
}
@media (max-width: 760px) {
  .workspace-office-page-layout {
    grid-template-columns: 128px minmax(0, 1fr) !important;
  }
  .workspace-office-page-navigator { padding: 10px 8px; }
  .workspace-office-page-thumbnail { width: 110px; height: 80px; }
}
`;

export interface WorkspaceFileViewerOfficeLabels {
  readonly previous?: string;
  readonly next?: string;
  readonly current?: string;
  readonly zoomIn?: string;
  readonly zoomOut?: string;
  readonly fit?: string;
  readonly page: string;
  readonly pages: string;
  readonly noSheets?: string;
}

const DEFAULT_OFFICE_LABELS: WorkspaceFileViewerOfficeLabels = {
  page: "Page {page}",
  pages: "Pages"
};

/**
 * Adapts the private Office renderer DOM into the public workspace preview
 * shape. The returned disposer owns every observer and DOM node installed by
 * this call so React remounts and file switches cannot leak renderer state.
 */
export function installWorkspaceOfficePageNavigator(
  root: ShadowRoot | HTMLElement,
  fileName: string,
  labels: WorkspaceFileViewerOfficeLabels = DEFAULT_OFFICE_LABELS
): () => void {
  if (!/\.(docx|pptx)$/iu.test(fileName)) return () => undefined;

  let disposed = false;
  let host: HTMLElement | null = null;
  let navigator: HTMLElement | null = null;
  let pendingObserver: MutationObserver | null = null;
  let pageObserver: MutationObserver | null = null;
  let scheduledSync: number | null = null;
  const dirtyPages = new Set<HTMLElement>();
  const thumbnailByPage = new WeakMap<HTMLElement, HTMLButtonElement>();
  const originalPresentationHiddenState = new Map<
    HTMLElement,
    HTMLElement["hidden"]
  >();
  const { style, owned: ownsStyle } = installStyle(root);
  const pageSelector = resolvePageSelector(fileName);
  const isPresentation = /\.pptx$/iu.test(fileName);

  const sync = (): void => {
    if (disposed || !host || !navigator) return;
    syncThumbnails(
      host,
      navigator,
      pageSelector,
      labels,
      thumbnailByPage,
      dirtyPages,
      isPresentation,
      originalPresentationHiddenState
    );
    dirtyPages.clear();
  };

  const queueSync = (): void => {
    if (scheduledSync !== null || disposed) return;
    const view = root.ownerDocument.defaultView;
    if (view?.requestAnimationFrame) {
      scheduledSync = view.requestAnimationFrame(() => {
        scheduledSync = null;
        sync();
      });
      return;
    }
    scheduledSync =
      view?.setTimeout(() => {
        scheduledSync = null;
        sync();
      }, 0) ?? null;
  };

  const attach = (nextHost: HTMLElement): void => {
    if (disposed || host === nextHost) return;
    host = nextHost;
    host.classList.add("workspace-office-page-layout");
    const documentRef = root.ownerDocument;
    navigator = documentRef.createElement("nav");
    navigator.className = NAVIGATOR_CLASS;
    navigator.setAttribute("aria-label", labels.pages);
    host.prepend(navigator);
    sync();
    pageObserver = new MutationObserver((mutations) => {
      let needsSync = false;
      for (const mutation of mutations) {
        if (navigator?.contains(mutation.target as Node)) continue;
        needsSync = true;
        const target =
          mutation.target instanceof HTMLElement
            ? mutation.target
            : mutation.target.parentElement;
        const page = target?.closest(pageSelector);
        if (page instanceof HTMLElement && host?.contains(page)) {
          dirtyPages.add(page);
        }
      }
      if (needsSync) queueSync();
    });
    pageObserver.observe(host, {
      characterData: true,
      childList: true,
      subtree: true
    });
  };

  const findAndAttach = (): boolean => {
    const nextHost = root.querySelector(
      /\.docx$/iu.test(fileName) ? ".docx-fit-viewer" : ".pptx-viewer-shell"
    );
    if (!(nextHost instanceof HTMLElement)) return false;
    attach(nextHost);
    return true;
  };

  if (!findAndAttach()) {
    pendingObserver = new MutationObserver(() => {
      if (!findAndAttach()) return;
      pendingObserver?.disconnect();
      pendingObserver = null;
    });
    pendingObserver.observe(root, { childList: true, subtree: true });
  }

  return () => {
    disposed = true;
    pendingObserver?.disconnect();
    pageObserver?.disconnect();
    const view = root.ownerDocument.defaultView;
    if (scheduledSync !== null) {
      if (view?.cancelAnimationFrame) view.cancelAnimationFrame(scheduledSync);
      else view?.clearTimeout(scheduledSync);
      scheduledSync = null;
    }
    navigator?.remove();
    originalPresentationHiddenState.forEach((hidden, page) => {
      page.hidden = hidden;
      page.removeAttribute("data-workspace-office-page-hidden");
    });
    originalPresentationHiddenState.clear();
    host?.classList.remove("workspace-office-page-layout");
    if (ownsStyle) style.remove();
  };
}

function syncThumbnails(
  host: HTMLElement,
  navigator: HTMLElement,
  pageSelector: string,
  labels: WorkspaceFileViewerOfficeLabels,
  thumbnailByPage: WeakMap<HTMLElement, HTMLButtonElement>,
  dirtyPages: ReadonlySet<HTMLElement>,
  isPresentation: boolean,
  originalPresentationHiddenState: Map<HTMLElement, HTMLElement["hidden"]>
): void {
  navigator.setAttribute("aria-label", labels.pages);
  const allPages = [...host.querySelectorAll(pageSelector)].filter(
    (page): page is HTMLElement => page instanceof HTMLElement
  );
  const thumbnailPages = allPages.slice(0, MAX_OFFICE_THUMBNAILS);
  if (thumbnailPages.length === 0) {
    navigator.replaceChildren();
    return;
  }
  const hadCurrentPage = thumbnailPages.find((page) =>
    thumbnailByPage.get(page)?.hasAttribute("aria-current")
  );
  const currentPage = hadCurrentPage ?? thumbnailPages[0]!;
  if (isPresentation) {
    setPresentationCurrentPage(
      allPages,
      currentPage,
      originalPresentationHiddenState
    );
  }
  const thumbnails = thumbnailPages.map((page, index) => {
    let thumbnail = thumbnailByPage.get(page);
    if (!thumbnail || dirtyPages.has(page)) {
      thumbnail = createThumbnail(
        page,
        index,
        labels,
        isPresentation,
        originalPresentationHiddenState
      );
      thumbnailByPage.set(page, thumbnail);
    } else {
      updateThumbnailLabel(thumbnail, index, labels);
    }
    if (page === currentPage) thumbnail.setAttribute("aria-current", "page");
    else thumbnail.removeAttribute("aria-current");
    return thumbnail;
  });
  navigator.replaceChildren(...thumbnails);
}

function createThumbnail(
  page: HTMLElement,
  index: number,
  labels: WorkspaceFileViewerOfficeLabels,
  isPresentation: boolean,
  originalPresentationHiddenState: Map<HTMLElement, HTMLElement["hidden"]>
): HTMLButtonElement {
  const documentRef = page.ownerDocument;
  const button = documentRef.createElement("button");
  button.className = "workspace-office-page-thumbnail";
  button.type = "button";
  updateThumbnailLabel(button, index, labels);
  const clone = page.cloneNode(true) as HTMLElement;
  clone.hidden = false;
  clone.removeAttribute("data-workspace-office-page-hidden");
  clone.classList.add("workspace-office-page-thumbnail-content");
  clone.removeAttribute("id");
  clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  clone.inert = true;
  clone
    .querySelectorAll("iframe, audio, video, object, embed")
    .forEach((resource) => {
      const placeholder = documentRef.createElement("span");
      placeholder.className = "workspace-office-page-media-placeholder";
      placeholder.setAttribute("aria-hidden", "true");
      resource.replaceWith(placeholder);
    });
  clone
    .querySelectorAll("a, button, input, select, textarea")
    .forEach((interactive) => {
      const replacement = documentRef.createElement("span");
      replacement.className = interactive.getAttribute("class") ?? "";
      replacement.textContent = interactive.textContent;
      interactive.replaceWith(replacement);
    });
  clone
    .querySelectorAll("[tabindex], [contenteditable]")
    .forEach((interactive) => {
      interactive.removeAttribute("tabindex");
      interactive.removeAttribute("contenteditable");
    });
  clone.setAttribute("aria-hidden", "true");
  copyCanvasBitmaps(page, clone);
  clone.style.transform = `scale(${resolveThumbnailScale(page)})`;
  const number = documentRef.createElement("span");
  number.className = "workspace-office-page-thumbnail-number";
  number.textContent = String(index + 1);
  button.append(clone, number);
  button.addEventListener("click", () => {
    button.parentElement
      ?.querySelectorAll('[aria-current="page"]')
      .forEach((node) => node.removeAttribute("aria-current"));
    button.setAttribute("aria-current", "page");
    if (isPresentation) {
      const pages = [
        ...(page.parentElement?.querySelectorAll<HTMLElement>(
          ".flyfish-pptx-slide-slot"
        ) ?? [])
      ];
      setPresentationCurrentPage(pages, page, originalPresentationHiddenState);
    }
    page.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  return button;
}

function copyCanvasBitmaps(
  sourceRoot: HTMLElement,
  cloneRoot: HTMLElement
): void {
  const sources = [
    ...(sourceRoot.matches("canvas") ? [sourceRoot] : []),
    ...sourceRoot.querySelectorAll("canvas")
  ].filter(
    (node): node is HTMLCanvasElement => node instanceof HTMLCanvasElement
  );
  const targets = [
    ...(cloneRoot.matches("canvas") ? [cloneRoot] : []),
    ...cloneRoot.querySelectorAll("canvas")
  ].filter(
    (node): node is HTMLCanvasElement => node instanceof HTMLCanvasElement
  );
  sources.forEach((source, index) => {
    const target = targets[index];
    if (!target || source.width === 0 || source.height === 0) return;
    target.width = source.width;
    target.height = source.height;
    target.getContext("2d")?.drawImage(source, 0, 0);
  });
}

function setPresentationCurrentPage(
  pages: readonly HTMLElement[],
  currentPage: HTMLElement,
  originalPresentationHiddenState: Map<HTMLElement, HTMLElement["hidden"]>
): void {
  pages.forEach((page) => {
    if (!originalPresentationHiddenState.has(page)) {
      originalPresentationHiddenState.set(page, page.hidden);
    }
    const hidden = page !== currentPage;
    page.hidden = hidden;
    if (hidden) page.setAttribute("data-workspace-office-page-hidden", "");
    else page.removeAttribute("data-workspace-office-page-hidden");
  });
}

function updateThumbnailLabel(
  button: HTMLButtonElement,
  index: number,
  labels: WorkspaceFileViewerOfficeLabels
): void {
  button.setAttribute(
    "aria-label",
    labels.page.replace("{page}", String(index + 1))
  );
  const number = button.querySelector(
    ".workspace-office-page-thumbnail-number"
  );
  if (number) number.textContent = String(index + 1);
}

function resolvePageSelector(fileName: string): string {
  return /\.docx$/iu.test(fileName)
    ? ".docx-wrapper > .docx-page-frame, .docx-wrapper > .docx-flow-frame"
    : ".pptx-render-surface .flyfish-pptx-slide-slot";
}

function resolveThumbnailScale(page: HTMLElement): number {
  const pageRect = page.getBoundingClientRect();
  const width = Math.max(pageRect.width, page.scrollWidth, 1);
  const height = Math.max(pageRect.height, page.scrollHeight, 1);
  return Math.min(142 / width, 100 / height, 1);
}

function installStyle(root: ShadowRoot | HTMLElement): {
  readonly owned: boolean;
  readonly style: HTMLLinkElement;
} {
  const existing = root.querySelector(`#${NAVIGATOR_STYLE_ID}`);
  if (existing instanceof HTMLLinkElement) {
    return { owned: false, style: existing };
  }
  const style = root.ownerDocument.createElement("link");
  style.id = NAVIGATOR_STYLE_ID;
  style.rel = "stylesheet";
  style.href = `${viewerStyles}office-navigation.css`;
  root.append(style);
  return { owned: true, style };
}
