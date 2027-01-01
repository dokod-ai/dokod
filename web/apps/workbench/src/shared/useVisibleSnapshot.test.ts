import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { proxy } = await import("valtio/vanilla");

/**
 * Minimal DOM stub sufficient for `react-dom/client` `createRoot` to mount
 * hook-driving test components and flush `useSyncExternalStore` / `useEffect`.
 */
function installMinimalDom() {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevShadowRoot = (globalThis as Record<string, unknown>).ShadowRoot;
  class FakeShadowRoot {}

  class FakeNode {
    nodeType: number;
    nodeName: string;
    tagName?: string;
    namespaceURI = "http://www.w3.org/1999/xhtml";
    parentNode: FakeNode | null = null;
    childNodes: FakeNode[] = [];
    ownerDocument: FakeDocument;
    nodeValue: string | null = null;
    textContentValue = "";
    style: Record<string, string> = {};
    attributes = new Map<string, string>();
    listeners = new Map<string, Set<(...args: unknown[]) => void>>();

    constructor(nodeType: number, nodeName: string, ownerDocument: FakeDocument) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      if (nodeType === 1) this.tagName = nodeName.toUpperCase();
      this.ownerDocument = ownerDocument;
    }

    get firstChild(): FakeNode | null {
      return this.childNodes[0] ?? null;
    }

    get lastChild(): FakeNode | null {
      return this.childNodes[this.childNodes.length - 1] ?? null;
    }

    get nextSibling(): FakeNode | null {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }

    get textContent(): string {
      if (this.nodeType === 3) return this.nodeValue ?? "";
      return this.childNodes.map((child) => child.textContent).join("");
    }

    set textContent(value: string) {
      if (this.nodeType === 3) {
        this.nodeValue = value;
        return;
      }
      this.childNodes = [];
      if (value) {
        const text = this.ownerDocument.createTextNode(value);
        text.parentNode = this;
        this.childNodes.push(text);
      }
    }

    appendChild(child: FakeNode): FakeNode {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }

    insertBefore(child: FakeNode, ref: FakeNode | null): FakeNode {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx < 0) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }

    removeChild(child: FakeNode): FakeNode {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }

    setAttribute(name: string, value: string): void {
      this.attributes.set(name, String(value));
    }

    removeAttribute(name: string): void {
      this.attributes.delete(name);
    }

    addEventListener(type: string, fn: (...args: unknown[]) => void): void {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(fn);
    }

    removeEventListener(type: string, fn: (...args: unknown[]) => void): void {
      this.listeners.get(type)?.delete(fn);
    }
  }

  class FakeDocument extends FakeNode {
    defaultView: Record<string, unknown>;
    documentElement: FakeNode;
    body: FakeNode;
    activeElement: FakeNode | null = null;

    constructor(win: Record<string, unknown>) {
      super(9, "#document", null as unknown as FakeDocument);
      this.ownerDocument = this;
      this.defaultView = win;
      this.documentElement = new FakeNode(1, "HTML", this);
      this.body = new FakeNode(1, "BODY", this);
      this.documentElement.appendChild(this.body);
    }

    createElement(tag: string): FakeNode {
      return new FakeNode(1, tag.toUpperCase(), this);
    }

    createElementNS(_ns: string, tag: string): FakeNode {
      return new FakeNode(1, tag.toUpperCase(), this);
    }

    createTextNode(text: string): FakeNode {
      const node = new FakeNode(3, "#text", this);
      node.nodeValue = text;
      return node;
    }

    createComment(text: string): FakeNode {
      const node = new FakeNode(8, "#comment", this);
      node.nodeValue = text;
      return node;
    }
  }

  const fakeWindow: Record<string, unknown> = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (cb: (ts: number) => void) => setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    HTMLElement: FakeNode,
    HTMLIFrameElement: class FakeIFrameElement {},
    Node: FakeNode,
    Element: FakeNode,
    ShadowRoot: FakeShadowRoot,
  };
  const fakeDocument = new FakeDocument(fakeWindow);
  fakeWindow.document = fakeDocument;

  (globalThis as Record<string, unknown>).window = fakeWindow;
  (globalThis as Record<string, unknown>).document = fakeDocument;
  (globalThis as Record<string, unknown>).ShadowRoot = FakeShadowRoot;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: fakeDocument.createElement("div") as unknown as HTMLElement,
    cleanup() {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).ShadowRoot = prevShadowRoot;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    },
  };
}

describe("usePaneSnapshot hidden-pane pause and immediate resync", () => {
  it("pauses Valtio re-renders while pane is hidden and resyncs immediately when re-shown", async () => {
    const { PaneVisibilityProvider, usePaneSnapshot } = await import(
      "./useVisibleSnapshot.ts"
    );
    const dom = installMinimalDom();
    const store = proxy({ count: 1, label: "initial" });
    const observedRenders: Array<{ count: number; label: string }> = [];

    function Reader() {
      const snap = usePaneSnapshot(store);
      observedRenders.push({ count: snap.count, label: snap.label });
      return React.createElement("span", null, `${snap.label}:${snap.count}`);
    }

    const root = createRoot(dom.container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: true },
            React.createElement(Reader),
          ),
        );
      });
      assert.equal(dom.container.textContent, "initial:1");
      assert.equal(observedRenders.length, 1);

      // Visible mutation updates immediately.
      await act(async () => {
        store.count = 2;
        store.label = "live";
        await Promise.resolve();
      });
      assert.equal(dom.container.textContent, "live:2");
      assert.equal(observedRenders.length, 2);

      // Hide the keep-alive pane.
      await act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: false },
            React.createElement(Reader),
          ),
        );
      });
      const rendersAfterHide = observedRenders.length;

      // Mutate store repeatedly while hidden: ZERO re-renders allowed.
      await act(async () => {
        store.count = 3;
        await Promise.resolve();
        store.count = 4;
        store.label = "updated-while-hidden";
        await Promise.resolve();
        store.count = 5;
        await Promise.resolve();
      });
      assert.equal(
        observedRenders.length,
        rendersAfterHide,
        "Hidden pane must not re-render on background store mutations",
      );

      // Show the pane again: latest state syncs immediately on the very first frame.
      await act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible: true },
            React.createElement(Reader),
          ),
        );
      });
      assert.equal(dom.container.textContent, "updated-while-hidden:5");

      // Live reactivity works seamlessly after returning.
      await act(async () => {
        store.count = 6;
        await Promise.resolve();
      });
      assert.equal(dom.container.textContent, "updated-while-hidden:6");
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.cleanup();
    }
  });

  it("derives live store field state synchronously on the first frame when returning visible (P2-4)", async () => {
    const { useVisibleDerivedStoreFields } = await import(
      "./useVisibleSnapshot.ts"
    );
    const dom = installMinimalDom();
    const store = proxy({ status: "idle" as "idle" | "thinking" | "responding", unrelated: 0 });
    const fields = ["status"] as const;
    const renderedActivities: string[] = [];
    let deriveCalls = 0;

    function ActivityProbe({ visible }: { readonly visible: boolean }) {
      const activity = useVisibleDerivedStoreFields(
        store,
        fields,
        visible,
        () => {
          deriveCalls += 1;
          return store.status;
        },
        "idle",
      );
      renderedActivities.push(activity);
      return React.createElement("span", null, activity);
    }

    const root = createRoot(dom.container);
    try {
      await act(async () => {
        root.render(React.createElement(ActivityProbe, { visible: true }));
      });
      assert.equal(dom.container.textContent, "idle");
      assert.deepEqual(renderedActivities, ["idle"]);

      // Hide Home keep-alive pane.
      await act(async () => {
        root.render(React.createElement(ActivityProbe, { visible: false }));
      });
      const deriveCountWhileHidden = deriveCalls;
      const rendersWhileHidden = renderedActivities.length;

      // Mutate thread status while hidden: zero derive scans, zero re-renders.
      await act(async () => {
        store.status = "thinking";
        await Promise.resolve();
        store.status = "responding";
        await Promise.resolve();
      });
      assert.equal(
        deriveCalls,
        deriveCountWhileHidden,
        "Hidden view must not scan derive callback on background store updates",
      );
      assert.equal(renderedActivities.length, rendersWhileHidden);

      // Return to Home (`visible: true`): the VERY FIRST render must show "responding"
      // directly with NO intermediate "idle" flash.
      const beforeShowCount = renderedActivities.length;
      await act(async () => {
        root.render(React.createElement(ActivityProbe, { visible: true }));
      });
      assert.equal(dom.container.textContent, "responding");
      assert.deepEqual(
        renderedActivities.slice(beforeShowCount),
        ["responding"],
        "Returning to visible must render live activity on frame 1 without an idle flash",
      );

      // Unrelated store field mutation must not trigger re-renders or derive scans.
      const derivesAfterReturn = deriveCalls;
      const rendersAfterReturn = renderedActivities.length;
      await act(async () => {
        store.unrelated += 1;
        await Promise.resolve();
      });
      assert.equal(deriveCalls, derivesAfterReturn);
      assert.equal(renderedActivities.length, rendersAfterReturn);

      // Live transition back to idle updates immediately.
      await act(async () => {
        store.status = "idle";
        await Promise.resolve();
      });
      assert.equal(dom.container.textContent, "idle");
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.cleanup();
    }
  });

  it("keeps the last value of a retained reader while hidden and resyncs when shown", async () => {
    const { useRetainedStoreFields } = await import("./useVisibleSnapshot.ts");
    const dom = installMinimalDom();
    const store = proxy({ selected: "first", unrelated: 0 });
    const fields = ["selected"] as const;
    const rendered: string[] = [];

    function Probe({ visible }: { readonly visible: boolean }) {
      const selected = useRetainedStoreFields(store, fields, visible, () => store.selected);
      rendered.push(selected);
      return React.createElement("span", null, selected);
    }

    const root = createRoot(dom.container);
    try {
      await act(async () => {
        root.render(React.createElement(Probe, { visible: true }));
      });
      await act(async () => {
        store.selected = "second";
        await Promise.resolve();
      });
      assert.equal(dom.container.textContent, "second");

      await act(async () => {
        root.render(React.createElement(Probe, { visible: false }));
      });
      assert.equal(dom.container.textContent, "second", "hiding must not reset the value");
      const rendersWhileHidden = rendered.length;
      await act(async () => {
        store.selected = "third";
        await Promise.resolve();
      });
      assert.equal(rendered.length, rendersWhileHidden);

      await act(async () => {
        root.render(React.createElement(Probe, { visible: true }));
      });
      assert.deepEqual(rendered.slice(rendersWhileHidden), ["third"]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.cleanup();
    }
  });
});
