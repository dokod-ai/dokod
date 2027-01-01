export type ResolvedFileViewerImage =
  | string
  | {
      readonly url: string;
      readonly fallbackUrl?: string;
    };

/** Resolve images inside the renderer's isolated DOM without changing its parser. */
export function installFileViewerImageResources(
  root: HTMLElement,
  resolveImage: (url: string, signal: AbortSignal) => Promise<ResolvedFileViewerImage>
): () => void {
  const controller = new AbortController();
  const pending = new WeakMap<HTMLImageElement, string>();
  const observed = new WeakSet<Node>();
  const observer = new MutationObserver(() => scan(root));
  const scan = (owner: HTMLElement | ShadowRoot) => {
    if (!observed.has(owner)) {
      observed.add(owner);
      observer.observe(owner, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src"]
      });
    }
    owner.querySelectorAll("img").forEach((img) => {
      const src = img.getAttribute("src");
      if (!src || pending.get(img) === src) return;
      pending.set(img, src);
      void resolveImage(src, controller.signal)
        .then((resolved) => {
          if (controller.signal.aborted || img.getAttribute("src") !== src)
            return;
          const primaryUrl =
            typeof resolved === "string" ? resolved : resolved.url;
          const rawFallback =
            typeof resolved === "string" ? undefined : resolved.fallbackUrl;
          const fallbackUrl =
            rawFallback && rawFallback !== primaryUrl ? rawFallback : undefined;
          if (fallbackUrl) {
            img.addEventListener(
              "error",
              () => {
                if (
                  controller.signal.aborted ||
                  img.getAttribute("src") !== primaryUrl
                ) {
                  return;
                }
                pending.set(img, fallbackUrl);
                img.setAttribute("src", fallbackUrl);
              },
              { once: true, signal: controller.signal }
            );
          }
          pending.set(img, primaryUrl);
          img.setAttribute("src", primaryUrl);
        })
        .catch(() => {
          /* Keep the image's failure state; hosts own access reporting. */
        });
    });
    owner.querySelectorAll("*").forEach((el) => {
      if (el.shadowRoot) scan(el.shadowRoot);
    });
  };
  const onReady = () => scan(root);
  root.addEventListener("file-viewer-ready", onReady);
  scan(root);
  return () => {
    root.removeEventListener("file-viewer-ready", onReady);
    controller.abort();
    observer.disconnect();
  };
}
