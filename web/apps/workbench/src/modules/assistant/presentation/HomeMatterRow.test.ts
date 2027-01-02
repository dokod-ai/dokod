import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { MatterSummary } from "@dokod/sdk";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const STUBS: Record<string, string> = {
  "../../../i18n":
    "data:text/javascript,export function t(key){ return key; } export function useDokodI18n(){ return { t, locale: 'en-US' }; } export function formatLocaleDateTime(){ return ''; }",
  "@dokod/ui-system/sound": "data:text/javascript,export function playUiSound(){}",
  "@dokod/ui-system/utils": "data:text/javascript,export function isImeKeyboardEvent(){ return false; }",
  "@dokod/ui-system/components/bare-icon-button":
    "data:text/javascript,import React from 'react'; export function BareIconButton({ children, size, sound, ...props }){ return React.createElement('button', { type: 'button', ...props }, children); }",
  "@dokod/ui-system/components/spinner":
    "data:text/javascript,import React from 'react'; export function Spinner(){ return React.createElement('span', { 'data-spinner': 'true' }); }",
  "@dokod/ui-system/icons":
    "data:text/javascript,const Icon = () => null; export { Icon as ArchiveRestoreLinedIcon, Icon as CheckAllLinedIcon, Icon as ForwardLinedIcon, Icon as LocateCrosshairLinedIcon, Icon as PinIcon, Icon as RecentLinedIcon, Icon as StopIcon, Icon as SuccessLinedIcon, Icon as WarningLinedIcon };",
  "@dokod/ui-system/icons/runtime-location-icons":
    "data:text/javascript,const Icon = () => null; export { Icon as CloudRuntimeLinedIcon, Icon as LocalRuntimeLinedIcon };",
  "./homeTaskRailShared": "data:text/javascript,export function recordTaskListPointerY(){}",
  "./TaskPullRequests":
    "data:text/javascript,export function TaskPullRequestBadge(){ return null; }",
  "../../../shared/chat/agentArtwork":
    "data:text/javascript,export function AgentAvatar(){ return null; } export function normalizeAgentKey(k){ return k || ''; }",
  "../../../shared/chat/AgentMonoIcon":
    "data:text/javascript,export function AgentMonoIcon(){ return null; }",
  "../../../shared/hoverPrefetch":
    "data:text/javascript,export function getHoverPrefetcher(){ return { schedule(){}, cancel(){}, now(){} }; } export function isMouseHoverPointer(){ return true; }",
};

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (STUBS[specifier]) {
      return { url: STUBS[specifier], shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".css") || parsed.pathname.endsWith(".svg")) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const transformed = esbuild.transformSync(readFileSync(filePath, "utf8"), {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://app.dokod.test/workbench/",
});
const DOM_KEYS = [
  "window",
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "SVGElement",
] as const;
const savedDescriptors = new Map<string, PropertyDescriptor | undefined>();
for (const key of [...DOM_KEYS, "IS_REACT_ACT_ENVIRONMENT"]) {
  savedDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
}
for (const key of DOM_KEYS) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (dom.window as unknown as Record<string, unknown>)[key],
  });
}
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { HomeMatterRow } = await import("./HomeMatterRow.tsx");

after(() => {
  hooks.deregister();
  dom.window.close();
  for (const [key, desc] of savedDescriptors) {
    if (desc) Object.defineProperty(globalThis, key, desc);
    else delete (globalThis as Record<string, unknown>)[key];
  }
});

const noop = () => {};
const noopAsync = async () => {};
const hover = {
  handlePeekRequestOpen: noop,
  handlePeekRequestClose: noop,
  handleCardPeekCancelOpen: noop,
  handleLeftControlFocus: noop,
  handlePullRequestOpen: noop,
  handleOpenContextMenu: noop,
  handleCloseContextMenu: noop,
  dismissPeekAndRowTooltip: noop,
};
const registerRow = () => noop;

function makeMatter(): MatterSummary {
  return {
    id: "matter-1",
    section: "active",
    taskTakeovers: [],
    title: "Refactor build pipeline",
    latestAssistantReply: "**Summary** with [link](https://example.com)",
    hasRunningTask: true,
    runningTaskCount: 1,
    hasWaitingInput: false,
    hasUnreadDone: false,
    pinned: false,
    archivedAt: "",
    taskThreadIds: ["task-1"],
    previewTasks: [{ id: "task-1", title: "Task 1" }],
    pullRequests: [],
    lastActivityAt: "2027-01-01T10:00:00.000Z",
    updatedAt: "2027-01-01T10:00:00.000Z",
  } as unknown as MatterSummary;
}

describe("HomeMatterRow", () => {
  it("skips re-rendering the exported memo component across parent updates while preserving running, hold, and stop controls", () => {
    const matter = makeMatter();
    let renderCount = 0;
    // The row reads its title once per render, including updates to the stop controls.
    const item = {
      ...matter,
      get title() {
        renderCount += 1;
        return matter.title;
      },
    };
    const runningAgents = ["codex"];

    function Parent({
      tick,
      runningLive,
      holdRunningVisual,
      stopping,
    }: {
      tick: number;
      runningLive: boolean;
      holdRunningVisual: boolean;
      stopping: boolean;
    }) {
      return React.createElement(
        "div",
        { "data-parent-tick": String(tick) },
        React.createElement(HomeMatterRow, {
          item,
          summaryMode: "hover",
          runningLive,
          holdRunningVisual,
          unreadFailure: false,
          hoverRead: false,
          runningAgentKeys: runningAgents,
          highlighted: false,
          locating: false,
          busy: false,
          canStop: true,
          stopping,
          isMenuOpen: false,
          hover,
          onRegisterRow: registerRow,
          onSelect: noop,
          onPrefetch: noopAsync,
          onLocateLatest: noop,
          onOpenTask: noop,
          onStop: noop,
          onToggleArchive: noop,
        }),
      );
    }

    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);

    React.act(() => {
      root.render(
        React.createElement(Parent, {
          tick: 0,
          runningLive: true,
          holdRunningVisual: false,
          stopping: false,
        }),
      );
    });
    assert.equal(renderCount, 1);
    assert.ok(host.querySelector(".dokod-matter-row__running-agents"), "Running agents should render");
    assert.equal(host.querySelector(".dokod-matter-row__meta"), null, "Hover mode hides inline meta row");
    const stopBtn = host.querySelector(".dokod-home-task-card__stop-btn") as HTMLButtonElement | null;
    assert.ok(stopBtn, "Stop button should render while canStop is true");
    assert.equal(stopBtn.disabled, false);

    // Parent re-renders with identical props for the row: exported React.memo must bail out.
    for (let tick = 1; tick <= 5; tick += 1) {
      React.act(() => {
        root.render(
          React.createElement(Parent, {
            tick,
            runningLive: true,
            holdRunningVisual: false,
            stopping: false,
          }),
        );
      });
    }
    assert.equal(renderCount, 1, "Exported HomeMatterRow must not re-render on unrelated parent updates");

    // Stopping state disables stop button and marks wrapper data-stopping="true".
    React.act(() => {
      root.render(
        React.createElement(Parent, {
          tick: 6,
          runningLive: false,
          holdRunningVisual: false,
          stopping: true,
        }),
      );
    });
    assert.equal(renderCount, 2);
    assert.equal(host.querySelector(".dokod-home-task-card__stop-wrap")?.getAttribute("data-stopping"), "true");
    assert.equal((host.querySelector(".dokod-home-task-card__stop-btn") as HTMLButtonElement | null)?.disabled, true);
    assert.equal(host.querySelector(".dokod-matter-row__running-agents"), null);

    // Finishing hold keeps running agent icons after runningLive turns false.
    React.act(() => {
      root.render(
        React.createElement(Parent, {
          tick: 7,
          runningLive: false,
          holdRunningVisual: true,
          stopping: false,
        }),
      );
    });
    assert.ok(host.querySelector(".dokod-matter-row__running-agents"), "Finishing hold keeps running agents");

    // Once hold ends as well, running agent icons disappear.
    React.act(() => {
      root.render(
        React.createElement(Parent, {
          tick: 8,
          runningLive: false,
          holdRunningVisual: false,
          stopping: false,
        }),
      );
    });
    assert.equal(host.querySelector(".dokod-matter-row__running-agents"), null);

    React.act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("turns a failure another Task took over into an arrow to that Task and keeps Locate in the row", () => {
    const opened: string[] = [];
    const located: string[] = [];
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);
    const render = (unreadFailure: boolean) =>
      React.act(() => {
        root.render(
          React.createElement(HomeMatterRow, {
            item: { ...makeMatter(), hasRunningTask: false },
            runningLive: false,
            unreadFailure,
            failureTakeover: {
              successorThreadId: "task-2",
              successorTitle: "Release",
              reason: "usageLimit",
            },
            highlighted: false,
            locating: false,
            busy: false,
            isMenuOpen: false,
            hover,
            onRegisterRow: registerRow,
            onSelect: noop,
            onPrefetch: noopAsync,
            onLocateLatest: (id: string) => located.push(id),
            onOpenTask: (id: string) => opened.push(id),
            onToggleArchive: noop,
          }),
        );
      });
    const click = (selector: string) =>
      React.act(() => {
        (host.querySelector(selector) as HTMLElement).click();
      });

    render(true);
    assert.equal(host.querySelector(".is-failed"), null);
    click(".dokod-home-task-card__transfer-btn");
    assert.deepEqual([opened, located], [["task-2"], []]);
    click(".dokod-home-task-card__actions > button");
    assert.deepEqual([opened, located], [["task-2"], ["matter-1"]]);

    render(false);
    assert.equal(host.querySelector(".dokod-home-task-card__transfer-btn"), null);

    React.act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("renders stripped summary text only when summaryMode is always", () => {
    const item = makeMatter();
    const host = dom.window.document.createElement("div");
    dom.window.document.body.appendChild(host);
    const root = createRoot(host);

    React.act(() => {
      root.render(
        React.createElement(HomeMatterRow, {
          item,
          summaryMode: "always",
          runningLive: false,
          unreadFailure: false,
          highlighted: false,
          locating: false,
          busy: false,
          isMenuOpen: false,
          hover,
          onRegisterRow: registerRow,
          onSelect: noop,
          onPrefetch: noopAsync,
          onLocateLatest: noop,
          onOpenTask: noop,
          onToggleArchive: noop,
        }),
      );
    });

    const reply = host.querySelector(".dokod-matter-row__reply");
    assert.equal(reply?.textContent, "Summary with link");

    React.act(() => {
      root.unmount();
    });
    host.remove();
  });

  it("receives a primitive runningLive flag from HomeMattersPanel without per-render liveProgress objects or dead observers", () => {
    const panelSource = readFileSync(new URL("./HomeMattersPanel.tsx", import.meta.url), "utf8");
    const rowCallMatch = panelSource.match(/<HomeMatterRow[\s\S]*?\/>/u);
    assert.ok(rowCallMatch, "Expected HomeMattersPanel to render <HomeMatterRow />");
    const rowCall = rowCallMatch[0];
    assert.match(rowCall, /\brunningLive=\{Boolean\(meta\?\.isRunningActive\)\}/u);
    assert.doesNotMatch(rowCall, /\bliveProgress=/u);
    assert.doesNotMatch(panelSource, /\bIntersectionObserver\b/u);
    assert.doesNotMatch(panelSource, /\bvisibleRunningIds\b/u);
  });
});
