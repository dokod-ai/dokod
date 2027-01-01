const THUMBNAIL_CANVAS_CLASS = "workspace-pdf-page-thumbnail-canvas";
/** Cap retained PDF thumbnail canvases to bound GPU/bitmap memory on large documents. */
const MAX_RETAINED_THUMBNAILS = 48;

/**
 * Flyfish 2.3 exposes PDF page slots and thumbnail slots, but does not paint
 * the page bitmap into its thumbnail slot. Mirror each rendered PDF.js canvas
 * while it exists; the copied canvas remains available after PDF.js recycles
 * the source canvas.
 */
export function installWorkspacePdfThumbnailBridge(
  root: ShadowRoot | HTMLElement
): () => void {
  let disposed = false;
  let scheduled = false;
  const delayedSyncs = new Set<number>();
  // The renderer rebuilds navigation slots; retain bounded bitmaps per page.
  const thumbnails = new Map<number, HTMLCanvasElement>();
  let rotation = root.querySelector(".pdf-rotation-meter")?.textContent;
  let staleSources = new WeakSet<HTMLCanvasElement>();
  let seenSources = new WeakSet<HTMLCanvasElement>();

  const sync = (): void => {
    scheduled = false;
    if (disposed) return;
    const pages = [...root.querySelectorAll<HTMLElement>(".pdfViewer .page")];
    const nextRotation = root.querySelector(".pdf-rotation-meter")?.textContent;
    if (nextRotation !== rotation) {
      rotation = nextRotation;
      thumbnails.forEach((canvas) => {
        canvas.remove();
        canvas.width = 0;
        canvas.height = 0;
      });
      thumbnails.clear();
      staleSources = seenSources;
      seenSources = new WeakSet<HTMLCanvasElement>();
    }
    const slots = [
      ...root.querySelectorAll<HTMLElement>(".pdf-page-list .pdf-page-thumb")
    ];
    pages.forEach((page, index) => {
      const source = page.querySelector("canvas");
      // Zoom resets the PDF.js canvas before it finishes painting the new scale.
      if (
        page.dataset.loaded !== "true" ||
        !(source instanceof HTMLCanvasElement) ||
        staleSources.has(source) ||
        source.width === 0 ||
        source.height === 0
      )
        return;
      seenSources.add(source);
      let target = thumbnails.get(index);
      if (target) {
        // Refresh LRU recency on access.
        thumbnails.delete(index);
        thumbnails.set(index, target);
      } else {
        target = root.ownerDocument.createElement("canvas");
        target.className = THUMBNAIL_CANVAS_CLASS;
        target.setAttribute("aria-hidden", "true");
        target.style.cssText =
          "display:block;width:100%;height:100%;object-fit:contain;background:var(--white-stationary)";
        thumbnails.set(index, target);
        while (thumbnails.size > MAX_RETAINED_THUMBNAILS) {
          const oldest = thumbnails.entries().next().value;
          if (!oldest) break;
          thumbnails.delete(oldest[0]);
          oldest[1].width = 0;
          oldest[1].height = 0;
          oldest[1].remove();
        }
      }
      const ratio = Math.min(280 / source.width, 400 / source.height, 1);
      const width = Math.max(1, Math.round(source.width * ratio));
      const height = Math.max(1, Math.round(source.height * ratio));
      if (target.width !== width) target.width = width;
      if (target.height !== height) target.height = height;
      const context = target.getContext("2d");
      if (!context) return;
      context.clearRect(0, 0, width, height);
      context.drawImage(source, 0, 0, width, height);
    });
    slots.forEach((slot, index) => {
      const thumbnail = thumbnails.get(index);
      if (thumbnail && thumbnail.parentElement !== slot)
        slot.replaceChildren(thumbnail);
    });
  };

  const queueSync = (): void => {
    if (scheduled || disposed) return;
    scheduled = true;
    const view = root.ownerDocument.defaultView;
    if (view?.requestAnimationFrame) view.requestAnimationFrame(sync);
    else view?.setTimeout(sync, 0);
    for (const delay of [50, 150, 400, 1_000]) {
      const timeout = view?.setTimeout(() => {
        delayedSyncs.delete(timeout ?? -1);
        sync();
      }, delay);
      if (timeout !== undefined) delayedSyncs.add(timeout);
    }
  };

  const observer = new MutationObserver(queueSync);
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-loaded"]
  });
  queueSync();

  return () => {
    disposed = true;
    observer.disconnect();
    const view = root.ownerDocument.defaultView;
    delayedSyncs.forEach((timeout) => view?.clearTimeout(timeout));
    delayedSyncs.clear();
    thumbnails.forEach((canvas) => {
      canvas.width = 0;
      canvas.height = 0;
    });
    thumbnails.clear();

    root
      .querySelectorAll(`.${THUMBNAIL_CANVAS_CLASS}`)
      .forEach((canvas) => canvas.remove());
  };
}
