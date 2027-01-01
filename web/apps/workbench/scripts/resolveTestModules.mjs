// Workbench sources import each other without file extensions, which Vite
// resolves and Node does not. Import this before loading such a module in a
// test, and load that module with `await import(...)`.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const i18nRuntime = new URL("../src/i18n/runtime.ts", import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      // The i18n index also exports React hooks; services only need its runtime.
      if (specifier.endsWith("/i18n")) return { url: i18nRuntime, shortCircuit: true };
      // A dotted name such as `./locales/en.core` still has no extension.
      if (!/\.(?:[cm]?[jt]sx?|json)$/i.test(specifier)) {
        const base = new URL(specifier, context.parentURL).href;
        for (const candidate of [`${base}.ts`, `${base}/index.ts`]) {
          if (existsSync(fileURLToPath(candidate))) return { url: candidate, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
