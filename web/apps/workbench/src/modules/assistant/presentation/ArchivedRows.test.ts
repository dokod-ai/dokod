import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it } from "node:test";

const requireFromWeb = createRequire(new URL("../../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

function stub(source: string): string {
  return `data:text/javascript,${encodeURIComponent(source)}`;
}

const react = pathToFileURL(requireFromWorkbench.resolve("react")).href;
const STUBS: Record<string, string> = {
  "../../../i18n": stub("export function useDokodI18n(){ return { t: (k) => k }; }"),
  "@dokod/ui-system/components/button": stub(
    `import React from "${react}"; export function Button({ size, ...props }){ return React.createElement("button", props); }`,
  ),
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(STUBS, specifier)) return { url: STUBS[specifier]!, shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      for (const ext of [".tsx", ".ts"]) {
        const candidate = new URL(`${specifier}${ext}`, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true };
      }
    }
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && (url.endsWith(".tsx") || url.endsWith(".ts"))) {
      const filePath = fileURLToPath(url);
      const { code } = esbuild.transformSync(readFileSync(filePath, "utf8"), {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        jsx: "automatic",
        format: "esm",
        sourcefile: filePath,
        target: "es2022",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const dom = new JSDOM("<!doctype html><body></body>");
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.IS_REACT_ACT_ENVIRONMENT = true;

const React = requireFromWorkbench("react") as typeof import("react");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const { useArchivedRows, withArchivedRows } = (await import(
  pathToFileURL(fileURLToPath(new URL("./ArchivedRows.tsx", import.meta.url))).href
)) as typeof import("./ArchivedRows");

interface Item {
  readonly id: string;
}

const getId = (item: Item) => item.id;
const itemsOf = (...ids: string[]): Item[] => ids.map((id) => ({ id }));
const idsOf = (items: readonly Item[]): string[] => items.map(getId);

function fakePress(title: string) {
  const card = dom.window.document.createElement("div");
  card.className = "dokod-inbox-card";
  card.getBoundingClientRect = () =>
    ({ top: 0, left: 0, right: 300, bottom: 48, width: 300, height: 48, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  const button = dom.window.document.createElement("button");
  button.getBoundingClientRect = () =>
    ({ top: 10, left: 260, right: 288, bottom: 38, width: 28, height: 28, x: 260, y: 10, toJSON: () => ({}) }) as DOMRect;
  card.appendChild(button);
  return { button, title };
}

function mountHook() {
  const host = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
  const root = createRoot(host);
  let latest!: ReturnType<typeof useArchivedRows<Item>>;
  function Harness() {
    latest = useArchivedRows<Item>();
    return null;
  }
  React.act(() => root.render(React.createElement(Harness)));
  return {
    get rows() {
      return latest.rows;
    },
    archive(id: string, orderedIds: readonly string[]) {
      React.act(() => {
        latest.show(fakePress(id), { id, item: { id }, orderedIds }, () => {});
      });
    },
    unmount() {
      React.act(() => root.unmount());
      host.remove();
    },
  };
}

describe("ArchivedRows placement across pagination", () => {
  it("keeps an archived end-of-page row in place when the next page loads", () => {
    const hook = mountHook();
    try {
      hook.archive("C", ["A", "B", "C"]);
      assert.deepEqual(idsOf(withArchivedRows(itemsOf("A", "B"), hook.rows, getId)), ["A", "B", "C"]);
      assert.deepEqual(
        idsOf(withArchivedRows(itemsOf("A", "B", "D", "E", "F"), hook.rows, getId)),
        ["A", "B", "C", "D", "E", "F"],
      );
    } finally {
      hook.unmount();
    }
  });

  it("preserves order when archiving an entire page sequentially with live-only orderedIds", () => {
    const hook = mountHook();
    try {
      hook.archive("A", ["A", "B"]);
      // Caller passes only live remaining IDs (A already removed from store).
      hook.archive("B", ["B"]);
      assert.deepEqual(idsOf(withArchivedRows([], hook.rows, getId)), ["A", "B"]);
      assert.deepEqual(idsOf(withArchivedRows(itemsOf("C", "D"), hook.rows, getId)), ["A", "B", "C", "D"]);
      assert.deepEqual(
        hook.rows.map((r) => [r.id, r.phase]),
        [
          ["A", "blank"],
          ["B", "notice"],
        ],
      );
    } finally {
      hook.unmount();
    }
  });

  it("keeps consecutive end-of-page archives (top-down and bottom-up) ahead of newly loaded pages", () => {
    const topDown = mountHook();
    const bottomUp = mountHook();
    try {
      topDown.archive("B", ["A", "B", "C"]);
      topDown.archive("C", ["A", "C"]);
      assert.deepEqual(
        idsOf(withArchivedRows(itemsOf("A", "D", "E", "F"), topDown.rows, getId)),
        ["A", "B", "C", "D", "E", "F"],
      );
      assert.deepEqual(
        topDown.rows.map((r) => [r.id, r.phase]),
        [
          ["B", "blank"],
          ["C", "notice"],
        ],
      );

      bottomUp.archive("C", ["A", "B", "C"]);
      bottomUp.archive("B", ["A", "B"]);
      assert.deepEqual(
        idsOf(withArchivedRows(itemsOf("A", "D", "E", "F"), bottomUp.rows, getId)),
        ["A", "B", "C", "D", "E", "F"],
      );
    } finally {
      topDown.unmount();
      bottomUp.unmount();
    }
  });

  it("keeps an earlier end-of-page archive blank when archiving a newly paginated row below it", () => {
    const hook = mountHook();
    try {
      hook.archive("B", ["A", "B"]);
      // Page 2 loads C and D; caller passes live-only IDs (without B) when archiving C.
      hook.archive("C", ["A", "C", "D"]);
      assert.deepEqual(
        hook.rows.map((r) => [r.id, r.phase]),
        [
          ["B", "blank"],
          ["C", "notice"],
        ],
      );
      assert.deepEqual(idsOf(withArchivedRows(itemsOf("A", "D"), hook.rows, getId)), ["A", "B", "C", "D"]);
    } finally {
      hook.unmount();
    }
  });

  it("keeps an end-of-section archive in place when that section paginates before a following section", () => {
    const hook = mountHook();
    try {
      hook.archive("R2", ["R1", "R2", "L1", "L2"]);
      // Section 1 paginates R3, R4 while section 2 stays [L1, L2]; caller passes section-merged display order.
      const section1Rows = withArchivedRows(itemsOf("R1", "R3", "R4"), hook.rows, getId);
      assert.deepEqual(idsOf(section1Rows), ["R1", "R2", "R3", "R4"]);
      hook.archive("R3", [...idsOf(section1Rows), "L1", "L2"]);
      assert.deepEqual(
        hook.rows.map((r) => [r.id, r.phase]),
        [
          ["R2", "blank"],
          ["R3", "notice"],
        ],
      );
      assert.deepEqual(idsOf(withArchivedRows(itemsOf("R1", "R4"), hook.rows, getId)), ["R1", "R2", "R3", "R4"]);
    } finally {
      hook.unmount();
    }
  });

  it("keeps archived top rows below newly arrived items at the top of the list", () => {
    const hook = mountHook();
    try {
      hook.archive("A", ["A", "B", "C"]);
      assert.deepEqual(idsOf(withArchivedRows(itemsOf("N", "B", "C"), hook.rows, getId)), ["N", "A", "B", "C"]);
    } finally {
      hook.unmount();
    }
  });
});
