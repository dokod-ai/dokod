import { useEffect, useRef } from "react";
import type { FileViewerPresentationEngine } from "../core/presentationEngine.ts";
import type { TiffPage } from "./decode.ts";

function TiffCanvas({ page }: { page: TiffPage }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    context?.putImageData(
      new ImageData(new Uint8ClampedArray(page.rgba), page.width, page.height),
      0,
      0
    );
  }, [page]);
  return (
    <canvas
      ref={canvas}
      width={page.width}
      height={page.height}
      role="img"
      aria-label="TIFF page"
      style={{ display: "block", width: "100%", height: "100%" }}
    />
  );
}

export const tiffEngine: FileViewerPresentationEngine = {
  async open({ buffer, signal }) {
    const pages = await new Promise<TiffPage[]>((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const worker = new Worker(new URL("./tiff.worker.js", import.meta.url), {
        type: "module"
      });
      const finish = (error?: unknown, pages?: TiffPage[]) => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        worker.terminate();
        if (error) reject(error);
        else resolve(pages!);
      };
      const abort = () =>
        finish(signal.reason ?? new DOMException("Aborted", "AbortError"));
      const timeout = setTimeout(
        () => finish(new Error("TIFF decoding timed out.")),
        15000
      );
      signal.addEventListener("abort", abort, { once: true });
      worker.onerror = () =>
        finish(new Error("TIFF decoder could not be loaded."));
      worker.onmessage = (
        event: MessageEvent<{ pages?: TiffPage[]; error?: string }>
      ) =>
        finish(
          event.data.error ? new Error(event.data.error) : undefined,
          event.data.pages
        );
      const copy = buffer.slice(0);
      worker.postMessage(copy, [copy]);
    });
    return {
      metadata: { kind: "image", pageCount: pages.length },
      pages: pages.map((page, index) => ({
        id: String(index),
        width: page.width,
        height: page.height
      })),
      renderPage: (index) => <TiffCanvas page={pages[index]!} />,
      dispose: () => {
        pages.length = 0;
      }
    };
  }
};
