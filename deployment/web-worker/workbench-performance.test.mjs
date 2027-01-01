import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { WORKBENCH_BOOT_REPORT_SCRIPT_HASH, WORKBENCH_BOOT_SCRIPT_HASH, WORKBENCH_BOOT_THEME_SCRIPT_HASH } from "./worker.mjs";
import {
  BOOT_PREFETCH_SCRIPT_ID,
  BOOT_REPORT_SCRIPT_ID,
  computeInlineScriptCspHash,
  extractInlineExecutableScripts,
} from "../../web/apps/workbench/boot/inlineBootPrefetch.mjs";

const html = readFileSync(new URL("../../output/web-app/index.html", import.meta.url), "utf8");
const scripts = extractInlineExecutableScripts(html);

test("assembled workbench HTML authorizes exactly the inline theme, startup report and prefetch scripts", () => {
  assert.deepEqual(scripts.map(({ id, hash }) => [id, hash]), [
    ["dokod-boot-theme", WORKBENCH_BOOT_THEME_SCRIPT_HASH],
    [BOOT_REPORT_SCRIPT_ID, WORKBENCH_BOOT_REPORT_SCRIPT_HASH],
    [BOOT_PREFETCH_SCRIPT_ID, WORKBENCH_BOOT_SCRIPT_HASH],
  ]);
  for (const { body, hash } of scripts) {
    assert.notEqual(computeInlineScriptCspHash(`${body};`), hash);
  }
});

test("assembled workbench starts light and preserves saved theme choices", () => {
  const themeScript = scripts.find(({ id }) => id === "dokod-boot-theme");
  const initialTheme = /<html\b[^>]*\bdata-theme="([^"]+)"/.exec(html)?.[1];
  for (const [stored, expected] of [
    ['{"theme":"light"}', "light"],
    ['{"theme":"dark"}', "dark"],
    ['{"theme":"system"}', "system"],
    [null, "light"],
    ["{}", "light"],
    ["invalid JSON", "light"],
    ["null", "light"],
    [new Error("Storage unavailable"), "light"],
  ]) {
    const dataset = { theme: initialTheme };
    runInNewContext(themeScript.body, {
      document: { documentElement: { dataset } },
      window: {
        localStorage: {
          getItem(key) {
            assert.equal(key, "dokod.settings.general.v1");
            if (stored instanceof Error) throw stored;
            return stored;
          },
        },
        matchMedia: () => ({ matches: true }),
      },
    });
    assert.equal(dataset.theme, expected, `stored=${stored}`);
  }
});
