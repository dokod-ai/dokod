import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const STUBS: readonly (readonly [suffix: string, source: string])[] = [
  ["/i18n", "export function formatLocaleNumber(n){return String(n);} export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}"],
  ["@dokod/ui-system/components/sonner", "export const toast = { error(){}, success(){} };"],
  ["/localReadCache", "export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function getLocalReadCacheAccount(){return '';} export function getLocalReadCacheClearGeneration(){return 0;} export function isLocalReadCacheAccountCurrentForPersist(){return true;} export function onLocalReadCacheCleared(){return () => {};}"],
];

registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS.find(([suffix]) => specifier.endsWith(suffix));
    if (stub) return { url: `data:text/javascript,${stub[1]}`, shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate)))
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { ComposerPrewarm, isComposerSlashMenuPrefix } = await import("./composerPrewarm.ts");
const { ThreadService } = await import("./threadService.ts");

function composer(origin: "router" | "task") {
  const thread = { id: "thread-1", title: "", status: "open", origin };
  const prewarmed: unknown[] = [];
  const service = new ThreadService(
    { prewarmComposer: async (target: unknown) => { prewarmed.push(target); } } as never,
    thread as never,
    "client",
    () => undefined,
    () => undefined,
  );
  return { service, prewarmed };
}

describe("ComposerPrewarm & slash menu prefix guard (P0-2)", () => {

});

describe("Conversation composer prewarm", () => {
  for (const origin of ["router", "task"] as const) it(`prewarms a ${origin} thread once, 350ms after its text goes from empty to non-empty`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { service, prewarmed } = composer(origin);
    try {
      service.changeText("h", true);
      t.mock.timers.tick(200);
      service.changeText("hello", true);
      t.mock.timers.tick(149);
      assert.deepEqual(prewarmed, []);
      t.mock.timers.tick(1);
      assert.deepEqual(prewarmed, [{ threadId: "thread-1" }]);
      service.changeText("hello there", true);
      t.mock.timers.tick(1000);
      assert.equal(prewarmed.length, 1);
      service.changeText("", true);
      service.changeText("again", true);
      t.mock.timers.tick(350);
      assert.equal(prewarmed.length, 2);
    } finally {
      service.dispose();
    }
  });

  const skips: readonly {
    readonly name: string;
    readonly type: (service: InstanceType<typeof ThreadService>) => void;
  }[] = [
    { name: "a slash-menu prefix", type: (service) => service.changeText("/review", true) },
    { name: "a programmatic draft", type: (service) => service.changeText("hello") },
    {
      name: "text cleared within the debounce",
      type: (service) => {
        service.changeText("hello", true);
        service.changeText("", true);
      },
    },
    {
      name: "a busy composer",
      type: (service) => {
        service.store.inputBusy = true;
        service.changeText("hello", true);
      },
    },
    {
      name: "an active run",
      type: (service) => {
        service.store.runs = [{ run: { id: "run-1", state: "running" } }] as never;
        service.changeText("hello", true);
      },
    },
  ];
  for (const { name, type } of skips) {
    it(`does not prewarm for ${name}`, (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const { service, prewarmed } = composer("router");
      try {
        type(service);
        t.mock.timers.tick(1000);
        assert.deepEqual(prewarmed, []);
      } finally {
        service.dispose();
      }
    });
  }
});
