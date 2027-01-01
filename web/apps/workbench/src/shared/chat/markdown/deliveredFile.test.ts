import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import type { Attachment } from "@dokod/sdk";
import type { DokodPort } from "../../../modules/agent/ports/dokodPort";
import type { DesktopRunFilesBridge } from "../../desktopRunFiles";

const esbuild = createRequire(new URL("../../../../../../package.json", import.meta.url))("esbuild") as typeof import("esbuild");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("?url") || specifier.endsWith(".svg") || specifier.endsWith(".css")) {
      return { url: "data:text/javascript,export default '';", shortCircuit: true };
    }
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      for (const suffix of [".ts", ".tsx", "/index.tsx", "/index.ts"]) {
        const url = new URL(specifier + suffix, context.parentURL);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx") && !url.includes("/node_modules/")) {
      const { code } = esbuild.transformSync(readFileSync(new URL(url), "utf8"), {
        loader: "tsx",
        define: { "import.meta.glob": "Object", "import.meta.env.BASE_URL": '"/workbench/"' },
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { window } = new JSDOM("<!doctype html><body><main></main></body>", { url: "https://example.test/", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "localStorage"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(window, key) });
}
Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: undefined });
Object.defineProperty(globalThis, "Image", {
  configurable: true,
  value: class { src = ""; naturalWidth = 1600; naturalHeight = 1000; async decode() {} },
});
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act, createElement: h, useContext, useEffect, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ChatMessageScopeContext } = await import("../expansionState");
const { AgentMarkdownArtifactContext, AgentMarkdownWorkspaceFileContext, useRunOutputState } = await import("./context");
const { useDeliveredFile } = await import("./deliveredFile");
const { HistoricalAttachmentService } = await import("../../../modules/agent/application/historicalAttachmentService");
const { LocalRunFilesService } = await import("../../../modules/agent/application/localRunFilesService");
const { RunOutputsService } = await import("../../../modules/agent/application/runOutputsService");

type Outputs = Awaited<ReturnType<DokodPort["runOutputs"]>>;
const PATH = "/Users/alice/chart.png";
const UPLOAD_URL = "https://objects.example/att-1";
const DELIVERED = new TextEncoder().encode("the picture that was delivered");
const EDITED = new TextEncoder().encode("the picture as it was changed!");
const NOT_UPLOADED: Outputs = { delivered: false, files: [] };
const attachment = {
  id: "att-1",
  threadId: "task-1",
  name: "chart.png",
  mimeType: "image/png",
  sizeBytes: String(DELIVERED.byteLength),
  sha256: createHash("sha256").update(DELIVERED).digest("hex"),
  downloadUrl: UPLOAD_URL,
} as Attachment;
const UPLOADED: Outputs = { delivered: true, files: [{ workspacePath: PATH, attachment }] };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// A digest is computed on another thread, so how many turns of the event loop it takes depends on the machine.
const digesting = new Set<Promise<ArrayBuffer>>();
const digest = crypto.subtle.digest.bind(crypto.subtle);
Object.defineProperty(crypto.subtle, "digest", {
  configurable: true,
  value: (...args: Parameters<typeof digest>) => {
    const result = digest(...args);
    digesting.add(result);
    return result;
  },
});

/** Runs `change` and lets everything that follows from it finish. */
const settle = (change: () => void) => act(async () => {
  change();
  do {
    await Promise.all(digesting);
    digesting.clear();
    for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  } while (digesting.size > 0);
});

/** A reply's card in the desktop client, where the test decides when each side answers. */
async function openCard(onDisk: Uint8Array<ArrayBuffer>, { slowDisk = false } = {}) {
  const found = Promise.withResolvers<void>();
  const answers: PromiseWithResolvers<Outputs>[] = [];
  let hint: ((change: { threadId: string; runId: string }) => void) | undefined;
  const bridge: DesktopRunFilesBridge = {
    computerId: async () => "mac-1",
    stat: async () => {
      await found.promise;
      return { code: "OK", data: { size: onDisk.byteLength } };
    },
    read: () => slowDisk
      ? new Promise(() => {})
      : Promise.resolve({ code: "OK", data: { bytes: onDisk, modifiedAtMs: 1 } }),
  };
  const localFiles = new LocalRunFilesService(() => bridge);
  const runOutputs = new RunOutputsService(
    { runOutputs: () => { const answer = Promise.withResolvers<Outputs>(); answers.push(answer); return answer.promise; } },
    undefined,
    undefined,
    ((_name: string, handlers: { apply: typeof hint }) => { hint = handlers.apply; return () => {}; }) as never,
  );
  const attachments = new HistoricalAttachmentService(
    { attachment: async () => attachment, batchResolveAttachments: async (ids) => ids.map((id) => ({ id, attachment })) },
    undefined,
    localFiles,
  );
  /** Every address the card drew, in order. */
  const drawn: string[] = [];

  function Card() {
    const output = useRunOutputState(PATH, true);
    const file = useDeliveredFile({ path: PATH, enabled: true, published: output.file, answered: output.answered });
    const access = useContext(AgentMarkdownArtifactContext);
    const id = file?.attachmentId;
    const [content, setContent] = useState<{ id: string; url: string } | null>(null);
    useEffect(() => {
      if (!id || !access) return undefined;
      const controller = new AbortController();
      access.resolveContent({ artifactId: id, scopeId: "dokod", signal: controller.signal })
        .then(({ url }) => { if (!controller.signal.aborted) setContent({ id, url }); }, () => {});
      return () => controller.abort();
    }, [access, id]);
    const url = content?.id === id ? content?.url : undefined;
    useEffect(() => { if (url) drawn.push(url); }, [url]);
    return null;
  }

  const access = {
    scopeId: "dokod",
    open: async () => {},
    download: () => {},
    resolveContent: ({ artifactId, signal }: { artifactId: string; signal: AbortSignal }) =>
      attachments.resolveContent(artifactId, signal),
    runOutputs,
    localFiles,
    runComputerId: () => "mac-1",
  };
  const root = createRoot(document.querySelector("main")!);
  cleanups.push(() => act(async () => root.unmount()), () => {
    attachments.dispose();
    localFiles.dispose();
    runOutputs.dispose();
  });
  await settle(() => root.render(
    h(AgentMarkdownArtifactContext.Provider, { value: access },
      h(AgentMarkdownWorkspaceFileContext.Provider, { value: { threadId: "task-1", runId: "run-1" } },
        h(ChatMessageScopeContext.Provider, { value: "msg-1" }, h(Card)))),
  ));
  return {
    drawn,
    findOnDisk: () => settle(() => found.resolve()),
    answer: (outputs: Outputs) => settle(() => answers.at(-1)!.resolve(outputs)),
    refuse: (error: Error) => settle(() => answers.at(-1)!.reject(error)),
    announceUpload: () => settle(() => hint?.({ threadId: "task-1", runId: "run-1" })),
  };
}

for (const first of ["disk", "Server"] as const) {
  const reopen = async (t: TestContext, onDisk: Uint8Array<ArrayBuffer>, options?: { slowDisk?: boolean }) => {
    // The time limit passes only when a test says so, however busy the machine is.
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const card = await openCard(onDisk, options);
    if (first === "disk") await card.findOnDisk();
    await card.answer(UPLOADED);
    if (first === "Server") await card.findOnDisk();
    return card;
  };

  test(`a file changed since its upload is shown as uploaded when the ${first} answers first`, async (t) => {
    assert.deepEqual((await reopen(t, EDITED)).drawn, [UPLOAD_URL]);
  });

  test(`a file that is still what was uploaded is shown from this Mac when the ${first} answers first`, async (t) => {
    const { drawn } = await reopen(t, DELIVERED);
    assert.equal(drawn.length, 1);
    assert.match(drawn[0]!, /^blob:/);
  });

  test(`an uploaded file the disk is slow to read is shown from its upload when the ${first} answers first`, async (t) => {
    const { drawn } = await reopen(t, DELIVERED, { slowDisk: true });
    assert.deepEqual(drawn, []);
    await settle(() => t.mock.timers.tick(1_500));
    assert.deepEqual(drawn, [UPLOAD_URL]);
  });
}

test("a file that is not uploaded yet shows from this Mac and stays when its upload is done", async () => {
  const card = await openCard(DELIVERED);
  await card.findOnDisk();
  assert.deepEqual(card.drawn, []);
  await card.answer(NOT_UPLOADED);
  assert.equal(card.drawn.length, 1);
  assert.match(card.drawn[0]!, /^blob:/);

  await card.announceUpload();
  await card.answer(UPLOADED);
  assert.equal(card.drawn.length, 1);
});

test("a file shows from this Mac when its upload cannot be looked up", async () => {
  const { DokodServerError } = await import("@dokod/sdk");
  const card = await openCard(DELIVERED);
  await card.findOnDisk();
  await card.refuse(new DokodServerError("no", 200, "PERMISSION_DENIED"));
  assert.match(card.drawn[0] ?? "", /^blob:/);
});
