import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RemoteTabMessages, RemoteTabOptions, RemoteTabState } from "@dokod/remote-tab";
import { JSDOM } from "jsdom";

import { CloudLiveTabPool, type PooledRemoteTab } from "./cloudLiveTabPool.ts";

const dom = new JSDOM("<!doctype html><body></body>");
Object.defineProperty(globalThis, "document", { configurable: true, value: dom.window.document });
const doc = dom.window.document;

const emptyMessages = {} as RemoteTabMessages;

const baseState: RemoteTabState = {
  connection: "connecting",
  control: undefined,
  canControl: true,
  usable: true,
  taking: false,
  tabs: [],
  shown: "",
  switching: false,
  crashed: false,
  playing: false,
  stills: false,
  interactive: false,
  width: 0,
  height: 0,
};

class StubRemoteTab implements PooledRemoteTab {
  readonly options: RemoteTabOptions;
  readonly events: string[] = [];
  state: RemoteTabState = baseState;
  posterUrl: string | null = null;
  frameToCapture: string | null = "data:image/jpeg;base64,abc";

  constructor(_container: HTMLElement, options: RemoteTabOptions) {
    this.options = options;
  }

  emit(patch: Partial<RemoteTabState>): void {
    this.state = { ...this.state, ...patch };
    this.options.onChange(this.state);
  }

  async connect(resume = false): Promise<void> {
    this.events.push(`connect:${resume}`);
  }
  async reopen(): Promise<void> {
    this.events.push("reopen");
  }
  adopt(): void {
    this.events.push("adopt");
  }
  suspend(): void {
    this.events.push("suspend");
  }
  dispose(): void {
    this.events.push("dispose");
  }
  setMessages(): void {
    this.events.push("setMessages");
  }
  setPoster(url: string | null): void {
    this.posterUrl = url;
    this.events.push(`setPoster:${url ? "set" : "clear"}`);
  }
  captureFrame(): string | null {
    this.events.push("captureFrame");
    return this.frameToCapture;
  }
  act(): void {}
  async send(): Promise<void> {}
  async takeOver(): Promise<void> {}
  async show(id: string): Promise<void> {
    this.events.push(`show:${id}`);
  }
  focus(): void {}
  toggleInfo(): void {}
}

describe("CloudLiveTabPool", () => {
  it("immediately disposes the live stream on hide while preserving a frozen poster for instant revisit", () => {
    const pool = new CloudLiveTabPool({ hoverDelayMs: 50, preloadLeaveTtlMs: 50 });
    const created: StubRemoteTab[] = [];
    const containerA = doc.createElement("div");

    const lease1 = pool.acquire({
      contextId: "ctx-1",
      tabId: "tab-1",
      container: containerA,
      messages: emptyMessages,
      open: () => Promise.reject(new Error("unused")),
      callbacks: { onChange: () => {}, onResult: () => {}, onHandedBack: () => {}, onDownload: () => {} },
      createView: (el, opts) => {
        const view = new StubRemoteTab(el, opts);
        created.push(view);
        return view;
      },
    });
    created[0]!.emit({ connection: "live", shown: "tab-1", playing: true });

    // Leaving/hiding immediately snapshots the frame and disposes the live stream (zero background streaming).
    lease1.release();
    assert.ok(created[0]!.events.includes("captureFrame"));
    assert.ok(created[0]!.events.includes("dispose"));
    assert.equal(pool.getPoster("tab-1"), "data:image/jpeg;base64,abc");

    // Re-opening applies the cached frozen poster before connecting.
    const containerB = doc.createElement("div");
    const lease2 = pool.acquire({
      contextId: "ctx-1",
      tabId: "tab-1",
      container: containerB,
      messages: emptyMessages,
      open: () => Promise.reject(new Error("unused")),
      callbacks: { onChange: () => {}, onResult: () => {}, onHandedBack: () => {}, onDownload: () => {} },
      createView: (el, opts) => {
        const view = new StubRemoteTab(el, opts);
        created.push(view);
        return view;
      },
    });
    assert.equal(created.length, 2);
    assert.equal(created[1]!.posterUrl, "data:image/jpeg;base64,abc");
    assert.deepEqual(created[1]!.events.slice(0, 2), ["setPoster:set", "connect:false"]);

    lease2.release({ dispose: true });
    assert.equal(pool.getPoster("tab-1"), null);
  });

  it("prunes closed tabs and clears preloads/posters when the cloud Browser pauses", async () => {
    const pool = new CloudLiveTabPool({ hoverDelayMs: 0, preloadLeaveTtlMs: 1_000, maxPosters: 2 });
    const created: StubRemoteTab[] = [];
    pool.savePoster("tab-1", "data:image/jpeg;base64,1");
    pool.savePoster("tab-2", "data:image/jpeg;base64,2");
    pool.savePoster("tab-3", "data:image/jpeg;base64,3");
    assert.equal(pool.posterCount, 2);
    assert.equal(pool.getPoster("tab-1"), null);

    pool.schedulePreload({
      contextId: "ctx-1",
      tabId: "tab-2",
      messages: emptyMessages,
      open: () => Promise.reject(new Error("unused")),
      createView: (el, opts) => {
        const view = new StubRemoteTab(el, opts);
        created.push(view);
        return view;
      },
    });
    assert.equal(pool.hasPreload, true);

    pool.prune(true, new Set(["tab-3"]));
    assert.equal(pool.hasPreload, false);
    assert.ok(created[0]!.events.includes("dispose"));
    assert.equal(pool.getPoster("tab-2"), null);
    assert.equal(pool.getPoster("tab-3"), "data:image/jpeg;base64,3");

    pool.prune(false, new Set(["tab-3"]));
    assert.equal(pool.posterCount, 0);
  });

  it("avoids promoting an unready cross-tab preload and flushes queued sibling switches asynchronously", async () => {
    const pool = new CloudLiveTabPool({ hoverDelayMs: 0, preloadLeaveTtlMs: 500 });
    const created: StubRemoteTab[] = [];
    const makeView = (el: HTMLElement, opts: RemoteTabOptions) => {
      const view = new StubRemoteTab(el, opts);
      created.push(view);
      return view;
    };

    pool.schedulePreload({
      contextId: "ctx-1",
      tabId: "tab-1",
      messages: emptyMessages,
      open: () => Promise.reject(new Error("unused")),
      createView: makeView,
    });
    assert.equal(created.length, 1);

    // Preload for tab-1 is still connecting (not playing), so acquiring sibling tab-2 disposes it
    // and opens tab-2 directly instead of risking a reentrant show() before #startPicture().
    const changes: RemoteTabState[] = [];
    const container = doc.createElement("div");
    const lease = pool.acquire({
      contextId: "ctx-1",
      tabId: "tab-2",
      container,
      messages: emptyMessages,
      open: () => Promise.reject(new Error("unused")),
      callbacks: {
        onChange: (state) => changes.push(state),
        onResult: () => {},
        onHandedBack: () => {},
        onDownload: () => {},
      },
      createView: makeView,
    });
    assert.ok(created[0]!.events.includes("dispose"));
    assert.equal(created.length, 2);

    // Queueing a switch while still connecting flushes on a microtask once live (never synchronously in onChange).
    lease.requestTab("tab-3");
    created[1]!.emit({ connection: "live", shown: "tab-2", playing: true, canSwitchTabs: true });
    assert.ok(!created[1]!.events.includes("show:tab-3"));
    await Promise.resolve();
    assert.ok(created[1]!.events.includes("show:tab-3"));
    created[1]!.emit({ connection: "live", shown: "tab-3", playing: true, canSwitchTabs: true });

    // Releasing snapshots under the updated currentTabId ("tab-3") and detaches callbacks.
    const countBeforeRelease = changes.length;
    lease.release();
    assert.equal(pool.getPoster("tab-3"), "data:image/jpeg;base64,abc");
    created[1]!.emit({ connection: "connecting", shown: "" });
    assert.equal(changes.length, countBeforeRelease);
  });

  it("updates promoted preload open callback, reopens legacy sibling switches, and clears stale posters", async () => {
    const pool = new CloudLiveTabPool({ hoverDelayMs: 0, preloadLeaveTtlMs: 500 });
    const created: StubRemoteTab[] = [];
    const openedBy: string[] = [];
    const makeView = (el: HTMLElement, opts: RemoteTabOptions) => {
      const view = new StubRemoteTab(el, opts);
      created.push(view);
      return view;
    };

    pool.savePoster("tab-2", "data:image/jpeg;base64,tab2");
    pool.schedulePreload({
      contextId: "ctx-1",
      tabId: "tab-1",
      messages: emptyMessages,
      open: async () => {
        openedBy.push("preload");
        throw new Error("unused");
      },
      createView: makeView,
    });
    created[0]!.emit({ connection: "live", shown: "tab-1", playing: true, canSwitchTabs: false });

    const lease = pool.acquire({
      contextId: "ctx-1",
      tabId: "tab-1",
      container: doc.createElement("div"),
      messages: emptyMessages,
      open: async () => {
        openedBy.push("active");
        throw new Error("unused");
      },
      callbacks: { onChange: () => {}, onResult: () => {}, onHandedBack: () => {}, onDownload: () => {} },
      createView: makeView,
    });

    // Promoted slot delegates open() to the active acquire callback.
    await assert.rejects(() => created[0]!.options.open(false, new AbortController().signal));
    assert.deepEqual(openedBy, ["active"]);

    // Switching to a sibling tab on a legacy sandbox restores the incoming tab's poster and calls reopen() (not show()).
    lease.requestTab("tab-2");
    assert.equal(created[0]!.posterUrl, "data:image/jpeg;base64,tab2");
    assert.ok(created[0]!.events.includes("reopen"));
    assert.ok(!created[0]!.events.includes("show:tab-2"));

    // Switching to a sibling tab with no cached poster clears the previous poster instead of leaking it.
    created[0]!.emit({ connection: "live", shown: "tab-2", playing: false, canSwitchTabs: false });
    lease.requestTab("tab-3");
    assert.equal(created[0]!.posterUrl, null);
    assert.ok(created[0]!.events.includes("setPoster:clear"));
    lease.release();
  });

  it("does not promote a legacy sandbox preload for a different sibling tab", () => {
    const pool = new CloudLiveTabPool({ hoverDelayMs: 0, preloadLeaveTtlMs: 500 });
    const created: StubRemoteTab[] = [];
    const makeView = (el: HTMLElement, opts: RemoteTabOptions) => {
      const view = new StubRemoteTab(el, opts);
      created.push(view);
      return view;
    };

    pool.schedulePreload({
      contextId: "ctx-1",
      tabId: "tab-1",
      messages: emptyMessages,
      open: () => Promise.reject(new Error("unused")),
      createView: makeView,
    });
    created[0]!.emit({ connection: "live", shown: "tab-1", playing: true, canSwitchTabs: false, tabs: [{ id: "tab-1", title: "", url: "" }] });

    const lease = pool.acquire({
      contextId: "ctx-1",
      tabId: "tab-2",
      container: doc.createElement("div"),
      messages: emptyMessages,
      open: () => Promise.reject(new Error("unused")),
      callbacks: { onChange: () => {}, onResult: () => {}, onHandedBack: () => {}, onDownload: () => {} },
      createView: makeView,
    });
    assert.equal(created.length, 2);
    assert.ok(created[0]!.events.includes("dispose"));
    lease.release();
  });
});
