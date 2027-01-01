import "../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const notices: string[] = [];
Reflect.set(globalThis, "noteToast", (line: string) => notices.push(line));
const stubs: Record<string, string> = {
  "../i18n": 'export const t = (key, params) => [key.split(".").at(-1), params?.name].filter(Boolean).join(" ");',
  "@dokod/ui-system/components/sonner":
    'export const toast = { success: (text) => noteToast(text), error: (text, { description }) => noteToast(text + " " + description) };',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = stubs[specifier];
    if (stub) return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { downloadBlob, downloadExternalImage, downloadFileFromUrl } = await import("./fileDownload.ts");

type Save = (url: string, name: string) => Promise<unknown>;
/** The page inside a desktop client, or in an ordinary browser without one. */
function page(fileDownload?: { save: Save; queuesSaves?: boolean }) {
  const clicked: string[] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { dokodDesktop: fileDownload && { fileDownload }, setTimeout: () => 0 },
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { body: { append() {} }, createElement: () => ({ click() { clicked.push(this.download); }, remove() {}, download: "" }) },
  });
  return clicked;
}
afterEach(() => { notices.length = 0; });

const FILE = "https://objects.example/a.png";

test("an older desktop client gets the next file once it answered for the last", async () => {
  const asked: { name: string; answer(result: string): void }[] = [];
  const save: Save = (_url, name) => new Promise((answer) => asked.push({ name, answer }));
  const names = () => asked.map(({ name }) => name);
  const settled = () => new Promise((resolve) => setTimeout(resolve));

  page({ save });
  const first = downloadFileFromUrl(FILE, "a.png");
  const second = downloadFileFromUrl(FILE, "b.png");
  await settled();
  assert.deepEqual(names(), ["a.png"]);
  asked[0]!.answer("cancelled");
  assert.equal(await first, "cancelled");
  await settled();
  assert.deepEqual(names(), ["a.png", "b.png"]);
  asked[1]!.answer("saved");
  assert.equal(await second, "saved");

  asked.length = 0;
  page({ save, queuesSaves: true });
  void downloadFileFromUrl(FILE, "a.png");
  void downloadFileFromUrl(FILE, "b.png");
  await settled();
  assert.deepEqual(names(), ["a.png", "b.png"]);
});

test("an older desktop client that never answers holds up nothing for long", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const asked: string[] = [];
  let answerFirst!: (result: string) => void;
  page({
    save: (_url, name) => {
      asked.push(name);
      return new Promise((answer) => { if (name === "a.png") answerFirst = answer; else answer("saved"); });
    },
  });
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  const first = downloadFileFromUrl(FILE, "a.png");
  const second = downloadFileFromUrl(FILE, "b.png");
  await settled();
  assert.deepEqual(asked, ["a.png"]);
  context.mock.timers.tick(60_000);
  assert.equal(await first, "started");
  assert.equal(await second, "saved");
  assert.deepEqual(notices.splice(0), ["fileSaved b.png"]);
  answerFirst("saved");
  await settled();
  assert.deepEqual(notices, ["fileSaved a.png"]);
});
