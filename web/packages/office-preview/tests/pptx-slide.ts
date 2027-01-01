import { createRequire } from "node:module";
import { PptxSlideRenderer } from "../../office-render/src/pptx/index.ts";
import { createPptxPreviewService } from "../src/index.ts";

const requireFromWorkbench = createRequire(
  new URL("../../../apps/workbench/package.json", import.meta.url)
);
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");
const React = requireFromWorkbench("react") as typeof import("react");
const { renderToStaticMarkup } = requireFromWorkbench(
  "react-dom/server"
) as typeof import("react-dom/server");
Object.assign(globalThis, { React });

/** Runs shapes, as the converter returns them, through the preview service and the renderer. */
export async function drawSlide(
  shapes: object[],
  presentation: object = {}
): Promise<Document> {
  const service = createPptxPreviewService({
    fflate: { unzipSync: () => ({}) },
    moduleFactory: async () => ({
      UTF8ToString: () =>
        JSON.stringify({
          ...presentation,
          kind: "presentation",
          slides: [{ shapes }]
        }),
      _free: () => {},
      _malloc: () => 1,
      ccall: () => 1,
      lengthBytesUTF8: (text) => text.length,
      stringToUTF8: () => {}
    })
  });
  const { renderPresentation } = await service.createPreview({
    bytes: new ArrayBuffer(0),
    name: "deck.pptx"
  });
  return new JSDOM(
    renderToStaticMarkup(
      React.createElement(PptxSlideRenderer, {
        height: 540,
        slide: renderPresentation.slides[0]!,
        width: 960
      })
    )
  ).window.document;
}
