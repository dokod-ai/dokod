import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

/** Locked preset assets, shared by both host bundlers. */
export function fileViewerRuntimeAssets() {
  const require = createRequire(import.meta.url);
  const office = createRequire(require.resolve("@file-viewer/preset-office"));
  const presentation = createRequire(
    office.resolve("@file-viewer/renderer-presentation")
  );
  const pptRoot = dirname(presentation.resolve("@file-viewer/ppt"));
  const lite = createRequire(require.resolve("@file-viewer/preset-lite"));
  const pdf = createRequire(lite.resolve("@file-viewer/renderer-pdf"));
  const pdfRoot = dirname(pdf.resolve("pdfjs-dist/package.json"));
  const fontRoot = dirname(
    pdf.resolve("@fontsource-variable/noto-sans-sc/package.json")
  );
  const directory = (prefix, root) =>
    readdirSync(root, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? directory(`${prefix}/${entry.name}`, resolve(root, entry.name))
        : [[`${prefix}/${entry.name}`, resolve(root, entry.name)]]
    );
  return new Map([
    ["pdf/pdf.worker.mjs", resolve(pdfRoot, "build/pdf.worker.mjs")],
    ...["cmaps", "wasm", "standard_fonts"].flatMap((name) =>
      directory(`pdf/${name}`, resolve(pdfRoot, name))
    ),
    ["pdf/fonts/noto-sans-sc.css", resolve(fontRoot, "index.css")],
    ["pdf/fonts/LICENSE", resolve(fontRoot, "LICENSE")],
    ...directory("pdf/fonts/files", resolve(fontRoot, "files")),
    [
      "iwork/iwork.worker.js",
      office.resolve("@file-viewer/renderer-iwork/worker/iwork.worker.js")
    ],
    [
      "pptx/pptx.worker.js",
      presentation.resolve("@file-viewer/pptx/worker/pptx.worker.js")
    ],
    ...[
      "index.mjs",
      "worker.mjs",
      "frame-cache.mjs",
      "ppt-native.wasm",
      "ppt-font-cjk.otf",
      "LICENSE",
      "NOTICE"
    ].map((name) => [`ppt/${name}`, resolve(pptRoot, name)])
  ]);
}
