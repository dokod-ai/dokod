import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileViewerRuntimeAssets } from "../packages/file-viewer/build/runtimeAssets.mjs";

/** Both dev and production serve the same locked converter artifacts. */
export function createOfficePreviewAssetsPlugin(repositoryRoot) {
  const workbench = createRequire(
    resolve(repositoryRoot, "web/apps/workbench/package.json"),
  );
  const assets = new Map([
    [
      "dokod_ooxml_calc.js",
      workbench.resolve("@dokod/ooxml-wasm/node/dokod_ooxml_calc.js"),
    ],
    [
      "dokod_ooxml_calc.wasm",
      workbench.resolve("@dokod/ooxml-wasm/node/dokod_ooxml_calc.wasm"),
    ],
    [
      "fflate.js",
      resolve(repositoryRoot, "web/packages/ooxml-convert/public/fflate.js"),
    ],
    [
      "dokod_ooxml_import.js",
      workbench.resolve("@dokod/ooxml-wasm/web/dokod_ooxml_import.js"),
    ],
    [
      "dokod_ooxml_import.wasm",
      workbench.resolve("@dokod/ooxml-wasm/web/dokod_ooxml_import.wasm"),
    ],
  ]);

  const publicAssets = new Map([
    ...[
      "office-navigation.css",
      "pdf-actions.css",
      ...["card", "embedded", "window"].flatMap((variant) =>
        ["plain", "audio", "document", "code"].map(
          (kind) => `chrome-${variant}-${kind}.css`,
        ),
      ),
    ].map((name) => [
      `file-viewer/styles/${name}`,
      resolve(repositoryRoot, "web/packages/file-viewer/src/styles", name),
    ]),
    ...Array.from(assets, ([name, path]) => [`ooxml-convert/${name}`, path]),
    ...Array.from(fileViewerRuntimeAssets(), ([name, path]) => [
      `file-viewer/${name}`,
      path,
    ]),
  ]);
  const runtimeOutputs = new Map(
    Array.from(publicAssets, ([name, path]) => [
      resolve(path).replaceAll("\\", "/"),
      name,
    ]),
  );
  let sourceRoot;
  return {
    name: "dokod-file-viewer-assets",
    configResolved(config) {
      sourceRoot = config.root;
    },
    outputOptions(options) {
      const original = options.assetFileNames;
      assert.ok(typeof original === "string" || typeof original === "function");
      return {
        ...options,
        assetFileNames(asset) {
          for (const name of asset.originalFileNames ?? []) {
            const sourcePath = resolve(sourceRoot, name);
            const output = runtimeOutputs.get(sourcePath.replaceAll("\\", "/"));
            if (
              output &&
              Buffer.from(asset.source).equals(readFileSync(sourcePath))
            )
              return output;
          }
          return typeof original === "function" ? original(asset) : original;
        },
      };
    },
    configureServer(server) {
      const prefix = server.config.base;
      server.middlewares.use(async (request, response, next) => {
        const pathname = new URL(request.url ?? "/", "http://localhost")
          .pathname;
        const source = pathname.startsWith(prefix)
          ? publicAssets.get(pathname.slice(prefix.length))
          : undefined;
        if (!source) return next();
        let content;
        try {
          content = await readFile(source);
        } catch (error) {
          return next(error);
        }
        response.setHeader(
          "Content-Type",
          pathname.endsWith(".css")
            ? "text/css"
            : pathname.endsWith(".wasm")
              ? "application/wasm"
              : /\.m?js$/.test(pathname)
                ? "text/javascript"
                : "application/octet-stream",
        );
        response.end(content);
      });
    },
    generateBundle(_options, bundle) {
      for (const [name, path] of publicAssets) {
        const fileName = name;
        const source = readFileSync(path);
        // Vite's dependency URL and the explicit runtime URL share these bytes.
        // Let the bundler own references and hashes; never rewrite built chunks.
        const existing = bundle[fileName];
        if (existing) {
          assert.equal(existing.type, "asset");
          assert.deepEqual(Buffer.from(existing.source), source);
        } else {
          this.emitFile({ type: "asset", fileName, source });
        }
      }
    },
  };
}
