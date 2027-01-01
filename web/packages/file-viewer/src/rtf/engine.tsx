import { useLayoutEffect, useRef } from "react";
import type { FileViewerContentEngine } from "../core/contentEngine.ts";
import { renderRtfDocumentToElements } from "./renderRtfDocument.ts";
import "./rtfViewer.css";

function RtfDocumentSurface({
  elements,
  variant = "embedded",
}: {
  readonly elements: readonly HTMLElement[];
  readonly variant?: "card" | "embedded" | "window";
}) {
  const paperRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const paper = paperRef.current;
    if (!paper) return;
    paper.replaceChildren(...elements);
    return () => {
      paper.replaceChildren();
    };
  }, [elements]);

  return (
    <div
      className={`dokod-rtf-viewer dokod-rtf-viewer--${variant}`}
      data-rtf-viewer="true"
    >
      <article className="dokod-rtf-paper" ref={paperRef} />
    </div>
  );
}

export const rtfEngine: FileViewerContentEngine = {
  async open({ buffer, mimeType, signal }) {
    const elements = await renderRtfDocumentToElements(buffer, { signal });
    signal.throwIfAborted();
    return {
      metadata: {
        kind: "docx",
        mimeType: mimeType ?? "application/rtf",
      },
      render: ({ variant }) => (
        <RtfDocumentSurface elements={elements} variant={variant} />
      ),
      dispose() {
        elements.length = 0;
      },
    };
  },
};
