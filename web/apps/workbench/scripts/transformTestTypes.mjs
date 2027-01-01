// Node strip-only mode cannot load parameter properties in Workbench services.
// Use Node's own TypeScript transform in tests without changing ESM resolution.
import { registerHooks, stripTypeScriptTypes } from "node:module";

if (process.features.typescript === "strip") {
  const src = new URL("../src/", import.meta.url).href;
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (!url.startsWith(src) || loaded.format !== "module-typescript") return loaded;
      return {
        format: "module",
        source: stripTypeScriptTypes(loaded.source.toString(), { mode: "transform", sourceMap: true, sourceUrl: url }),
      };
    },
  });
}
