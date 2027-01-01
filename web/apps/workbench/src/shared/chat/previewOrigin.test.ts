import "../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { standaloneHtmlBridgeScript } from "../../../../../packages/html-preview/src/standalone-html-bridge.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/motion") {
      return {
        url: "data:text/javascript,export function prefersReducedMotion(){ return true; }",
        shortCircuit: true,
      };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}.tsx`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { collectOpenShadowRoots, findTextRangeInContainer } = await import("./previewOrigin.ts");

function withDom(html: string, run: (dom: JSDOM) => void): void {
  const dom = new JSDOM(html, { url: "https://app.dokod.ai/" });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevElement = globalThis.Element;
  const prevShadowRoot = globalThis.ShadowRoot;
  const prevRange = globalThis.Range;

  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true });
  Object.defineProperty(globalThis, "Node", { value: dom.window.Node, configurable: true });
  Object.defineProperty(globalThis, "Element", { value: dom.window.Element, configurable: true });
  Object.defineProperty(globalThis, "ShadowRoot", { value: dom.window.ShadowRoot, configurable: true });
  Object.defineProperty(globalThis, "Range", { value: dom.window.Range, configurable: true });
  try {
    run(dom);
  } finally {
    Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true });
    Object.defineProperty(globalThis, "document", { value: prevDocument, configurable: true });
    Object.defineProperty(globalThis, "Node", { value: prevNode, configurable: true });
    Object.defineProperty(globalThis, "Element", { value: prevElement, configurable: true });
    Object.defineProperty(globalThis, "ShadowRoot", { value: prevShadowRoot, configurable: true });
    Object.defineProperty(globalThis, "Range", { value: prevRange, configurable: true });
    dom.window.close();
  }
}

describe("previewOrigin locate disambiguation and hidden ShadowRoot filtering", () => {
  it("disambiguates duplicate Light DOM passages using section heading location", () => {
    withDom(
      `
      <div id="doc">
        <section>
          <h2>Alpha</h2>
          <p id="p-alpha">Repeated release checklist paragraph.</p>
        </section>
        <section>
          <h2>Beta</h2>
          <p id="p-beta">Repeated release checklist paragraph.</p>
        </section>
      </div>
      `,
      (dom) => {
        const root = dom.window.document.getElementById("doc")!;
        const beta = findTextRangeInContainer(root, "Repeated release checklist paragraph.", {
          location: "Beta",
        });
        assert.ok(beta);
        assert.equal(beta.range.startContainer.parentElement?.id, "p-beta");

        const alpha = findTextRangeInContainer(root, "Repeated release checklist paragraph.", {
          location: "Alpha",
        });
        assert.ok(alpha);
        assert.equal(alpha.range.startContainer.parentElement?.id, "p-alpha");
      },
    );
  });

  it("disambiguates duplicate Shadow DOM passages and skips hidden aria-hidden source layers", () => {
    withDom(
      `
      <div id="viewer">
        <div id="preview-pane" aria-hidden="false"><div id="preview-host"></div></div>
        <div id="code-pane" aria-hidden="true"><div id="code-host"></div></div>
      </div>
      `,
      (dom) => {
        const viewer = dom.window.document.getElementById("viewer")!;
        const previewHost = dom.window.document.getElementById("preview-host")!;
        const codeHost = dom.window.document.getElementById("code-host")!;

        const previewShadow = previewHost.attachShadow({ mode: "open" });
        previewShadow.innerHTML = `
          <article>
            <h2>Alpha</h2>
            <p id="md-alpha">Shared paragraph body.</p>
            <h2>Beta</h2>
            <p id="md-beta">Shared paragraph body.</p>
          </article>
        `;

        const codeShadow = codeHost.attachShadow({ mode: "open" });
        codeShadow.innerHTML = `
          <pre><code id="md-source">## Alpha\nShared paragraph body.\n## Beta\nShared paragraph body.</code></pre>
        `;

        const visibleRoots = collectOpenShadowRoots(viewer, {
          excludeSelector: "[aria-hidden=true]",
        });
        assert.deepEqual(visibleRoots, [previewShadow]);

        const found = findTextRangeInContainer(viewer, "Shared paragraph body.", {
          location: "Beta",
        });
        assert.ok(found);
        assert.equal(found.shadowRoot, previewShadow);
        assert.equal(found.range.startContainer.parentElement?.id, "md-beta");
      },
    );
  });

  it("prefers exact heading match over an earlier >=12-char prefix heading in Light DOM, Shadow DOM, and HTML bridge", async () => {
    withDom(
      `
      <div id="doc">
        <section>
          <h2>Release plan</h2>
          <p id="p-alpha">Identical rollout paragraph.</p>
        </section>
        <section>
          <h2>Release plan for Mac</h2>
          <p id="p-beta">Identical rollout paragraph.</p>
        </section>
      </div>
      <div id="shadow-viewer"><div id="shadow-host"></div></div>
      `,
      (dom) => {
        const doc = dom.window.document.getElementById("doc")!;
        const lightFound = findTextRangeInContainer(doc, "Identical rollout paragraph.", {
          location: "Release plan for Mac",
        });
        assert.ok(lightFound);
        assert.equal(lightFound.range.startContainer.parentElement?.id, "p-beta");

        const shadowViewer = dom.window.document.getElementById("shadow-viewer")!;
        const shadowHost = dom.window.document.getElementById("shadow-host")!;
        const sr = shadowHost.attachShadow({ mode: "open" });
        sr.innerHTML = `
          <article>
            <h2>Release plan</h2>
            <p id="md-alpha">Identical rollout paragraph.</p>
            <h2>Release plan for Mac</h2>
            <p id="md-beta">Identical rollout paragraph.</p>
          </article>
        `;
        const shadowFound = findTextRangeInContainer(shadowViewer, "Identical rollout paragraph.", {
          location: "Release plan for Mac",
        });
        assert.ok(shadowFound);
        assert.equal(shadowFound.range.startContainer.parentElement?.id, "md-beta");
      },
    );

    const dom = new JSDOM(
      `
      <!doctype html>
      <html>
        <head></head>
        <body>
          <section>
            <h2>Release plan</h2>
            <p id="html-alpha">Identical rollout paragraph.</p>
          </section>
          <section>
            <h2>Release plan for Mac</h2>
            <p id="html-beta">Identical rollout paragraph.</p>
          </section>
        </body>
      </html>
      `,
      { url: "https://preview.dokod.ai/", runScripts: "outside-only" },
    );
    const scrolledIds: string[] = [];
    let boundPort: MessagePort | null = null;
    Object.defineProperty(dom.window, "MessageChannel", { value: MessageChannel, configurable: true });
    Object.defineProperty(dom.window, "parent", {
      value: {
        postMessage(data: { kind?: string }, _targetOrigin: string, transfer?: Transferable[]) {
          if (data?.kind === "control-port" && transfer?.[0]) {
            boundPort = transfer[0] as MessagePort;
          }
        },
      },
      configurable: true,
    });
    dom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
      scrolledIds.push(this.id);
    };
    try {
      dom.window.eval(standaloneHtmlBridgeScript("preview-prefix").body);
      assert.ok(boundPort);
      (boundPort as MessagePort).postMessage({
        channel: "dokod:file-preview",
        version: 1,
        preview_id: "preview-prefix",
        kind: "locate",
        details: {
          text: "Identical rollout paragraph.",
          location: "Release plan for Mac",
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.deepEqual(scrolledIds, ["html-beta"]);
    } finally {
      (boundPort as MessagePort | null)?.close();
      dom.window.close();
    }
  });

  it("disambiguates duplicate passages in standaloneHtmlBridgeScript using details.location", async () => {
    const dom = new JSDOM(
      `
      <!doctype html>
      <html>
        <head></head>
        <body>
          <section>
            <h2>Alpha</h2>
            <p id="html-alpha">Identical standalone report paragraph.</p>
          </section>
          <section>
            <h2>Beta</h2>
            <p id="html-beta">Identical standalone report paragraph.</p>
          </section>
        </body>
      </html>
      `,
      { url: "https://preview.dokod.ai/", runScripts: "outside-only" },
    );
    const scrolledIds: string[] = [];
    const highlights = new Map<string, { ranges: Range[] }>();
    let boundPort: MessagePort | null = null;

    class FakeHighlight {
      readonly ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    }

    Object.defineProperty(dom.window, "CSS", {
      value: { highlights },
      configurable: true,
    });
    Object.defineProperty(dom.window, "Highlight", {
      value: FakeHighlight,
      configurable: true,
    });
    Object.defineProperty(dom.window, "MessageChannel", {
      value: MessageChannel,
      configurable: true,
    });
    Object.defineProperty(dom.window, "parent", {
      value: {
        postMessage(data: { kind?: string }, _targetOrigin: string, transfer?: Transferable[]) {
          if (data?.kind === "control-port" && transfer?.[0]) {
            boundPort = transfer[0] as MessagePort;
          }
        },
      },
      configurable: true,
    });
    dom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
      scrolledIds.push(this.id);
    };

    try {
      const script = standaloneHtmlBridgeScript("preview-1");
      dom.window.eval(script.body);
      assert.ok(boundPort, "expected bridge to transfer control port");

      (boundPort as MessagePort).postMessage({
        channel: "dokod:file-preview",
        version: 1,
        preview_id: "preview-1",
        kind: "locate",
        details: {
          text: "Identical standalone report paragraph.",
          location: "Beta",
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 25));

      assert.deepEqual(scrolledIds, ["html-beta"]);
      const entry = highlights.get("dokod-locate-quote");
      assert.ok(entry && entry.ranges.length === 1);
      assert.equal(entry.ranges[0]!.startContainer.parentElement?.id, "html-beta");
    } finally {
      (boundPort as MessagePort | null)?.close();
      dom.window.close();
    }
  });
});
