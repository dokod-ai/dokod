import { describeFailure, settleHandback, TabOperation } from "@dokod/remote-tab/tab-operation";
import type { ControlBarPlace } from "@dokod/remote-tab/control-bar";
import type { BrowserLiveView, BrowserTabClose, BrowserTabHandback, BrowserTabs, BrowserTabTask, Thread } from "@dokod/sdk";
import { proxy } from "valtio/vanilla";

import { scheduleDeferredWhenVisible } from "../../../shared/deferredForegroundTask.ts";
import { desktopBrowserBridge, type CloudBrowserStore, type CloudBrowserTabPayload, type DesktopBrowserTabSummary, type ICloudBrowser } from "../contract.ts";
import { cloudBrowserTab } from "./cloudBrowserTab.ts";
import { CloudLiveTabPool } from "./cloudLiveTabPool.ts";
import { reportFrom } from "./reportBrowserOperation.ts";
import { syncCloudStripTabOrder } from "./stripTabOrder.ts";

/** The first read stays out of the way of what the workbench shows first. */
const FIRST_READ_DELAY_MS = 3_000;
/** Changes come in groups, such as an address and then its title. */
const READ_DELAY_MS = 100;

export interface CloudBrowserPort {
  tabTask(tabId: string, threadId: string, contextId: string | undefined, signal: AbortSignal): Promise<BrowserTabTask>;
  tabs(signal: AbortSignal): Promise<BrowserTabs>;
  createLiveView(
    contextId: string,
    input: { tabId: string; allowControl: boolean; resume: boolean; allowSwitchTabs?: boolean },
    signal: AbortSignal,
  ): Promise<BrowserLiveView>;
  handBackTab(tabId: string, signal: AbortSignal): Promise<BrowserTabHandback>;
  closeTab(tabId: string, signal: AbortSignal, intent?: BrowserTabClose): Promise<void>;
}

export interface ThreadAgentResolver {
  stop(threadId: string): Promise<"stopped" | "already_ended">;
  peek(threadId: string): string | undefined;
  read(threadId: string): Promise<string | undefined>;
  readRunModel?(threadId: string): Promise<Thread["latestRunModel"]>;
  peekTitle?(threadId: string): string | undefined;
  readTitle?(threadId: string): Promise<string | undefined>;
}

/** Knows the tabs of the cloud Browser, for as long as the account is signed in. */
export class CloudBrowserService implements ICloudBrowser {
  readonly _serviceBrand = undefined;
  readonly store = proxy<CloudBrowserStore>({ tabs: [], running: false });
  readonly livePool = new CloudLiveTabPool();
  readonly controlBarPlaces = new Map<string, ControlBarPlace>();
  readonly #port: CloudBrowserPort;
  readonly #threadAgents: ThreadAgentResolver | undefined;
  readonly #lifetime = new AbortController();
  readonly #releaseHints: () => void;
  /** Cancels the read that waits for its turn. */
  #cancelRead: (() => void) | undefined;
  #reading = false;
  #readAgain = false;

  /** `onChanged` calls back whenever the tabs may have changed. */
  constructor(
    port: CloudBrowserPort,
    onChanged: (changed: () => void) => () => void,
    threadAgents?: ThreadAgentResolver,
  ) {
    this.#port = port;
    this.#threadAgents = threadAgents;
    this.#releaseHints = onChanged(() => this.refresh());
    this.#readIn(FIRST_READ_DELAY_MS);
  }

  refresh(): void {
    if (this.#reading) this.#readAgain = true;
    else this.#readIn(READ_DELAY_MS);
  }

  openView({ contextId, tabId }: CloudBrowserTabPayload, resume: boolean, signal: AbortSignal): Promise<BrowserLiveView> {
    return this.#port.createLiveView(contextId, { tabId, allowControl: true, resume, allowSwitchTabs: true }, signal);
  }

  async readTabTask(tab: DesktopBrowserTabSummary, signal: AbortSignal): Promise<BrowserTabTask> {
    if (tab.ownerKind !== "agent" || !tab.threadId) return {};
    return this.#port.tabTask(tab.tabId, tab.threadId, tab.cloudContextId, signal);
  }

  async stopTabTask(tab: DesktopBrowserTabSummary, expected: BrowserTabTask, signal: AbortSignal) {
    if (!expected.runId || !expected.taskThreadId || !this.#threadAgents) return "changed" as const;
    const current = await this.readTabTask(tab, signal);
    if (current.runId !== expected.runId || current.taskThreadId !== expected.taskThreadId) return "changed" as const;
    // The cloud lookup verifies the live owner. Only the desktop can verify local tabs.
    if (!tab.cloudContextId) {
      const snapshot = await desktopBrowserBridge()?.tabsState?.();
      if (!snapshot?.tabs.some((item) => item.tabId === tab.tabId && item.ownerKind === "agent" && item.threadId === tab.threadId)) {
        return "changed" as const;
      }
    }
    if (signal.aborted || this.#lifetime.signal.aborted) return "changed" as const;
    return this.#threadAgents.stop(expected.taskThreadId);
  }

  peekTabAgentKey(threadId: string): string | undefined {
    return this.#threadAgents?.peek(threadId);
  }

  readTabAgentKey(threadId: string): Promise<string | undefined> {
    return this.#threadAgents?.read(threadId) ?? Promise.resolve(undefined);
  }

  async readTabRunModel(threadId: string) {
    return this.#threadAgents?.readRunModel?.(threadId);
  }

  peekTabThreadTitle(threadId: string): string | undefined {
    return this.#threadAgents?.peekTitle?.(threadId);
  }

  readTabThreadTitle(threadId: string): Promise<string | undefined> {
    return this.#threadAgents?.readTitle?.(threadId) ?? Promise.resolve(undefined);
  }

  async handBack(tabId: string): Promise<BrowserTabHandback> {
    const operation = new TabOperation<"execute" | "notify">(reportFrom("card"), "handback");
    // One request gives the tab back and tells the Agent.
    operation.enter("execute");
    try {
      const outcome = await this.#port.handBackTab(tabId, this.#lifetime.signal);
      settleHandback(operation, outcome);
      return outcome;
    } catch (error) {
      if (this.#lifetime.signal.aborted) operation.cancel();
      else operation.fail(describeFailure(error));
      throw error;
    } finally {
      // Also after a failure: the Agent may have the tab although the answer got lost.
      await this.#readNow();
    }
  }

  async closeTab(tabId: string, intent?: BrowserTabClose): Promise<void> {
    try {
      await this.#port.closeTab(tabId, this.#lifetime.signal, intent);
      this.store.tabs = this.store.tabs.filter((tab) => tab.tabId !== tabId);
    } catch (error) {
      // A paused Browser shows no tabs, so there is nothing left to close on screen.
      if (!this.#lifetime.signal.aborted && describeFailure(error).code !== "BROWSER_NOT_RUNNING") throw error;
    } finally {
      this.refresh();
    }
  }

  wantControl(tabId: string): void {
    this.store.wantedTab = tabId;
  }

  dispose(): void {
    this.#lifetime.abort();
    this.#releaseHints();
    this.#cancelRead?.();
    this.livePool.dispose();
  }

  async #readNow(): Promise<void> {
    if (this.#reading) return this.refresh();
    this.#cancelRead?.();
    await this.#read();
  }

  #readIn(delayMs: number): void {
    if (this.#lifetime.signal.aborted) return;
    this.#cancelRead?.();
    // A page that nobody looks at reads once somebody does.
    this.#cancelRead = scheduleDeferredWhenVisible(delayMs, () => void this.#read());
  }

  async #read(): Promise<void> {
    this.#cancelRead = undefined;
    this.#reading = true;
    this.#readAgain = false;
    const { signal } = this.#lifetime;
    try {
      const { running, tabs } = await this.#port.tabs(signal);
      if (signal.aborted) return;
      const mapped = tabs.map(cloudBrowserTab);
      this.store.tabs = mapped;
      this.store.running = running;
      syncCloudStripTabOrder(mapped, running);
      const open = new Set(tabs.map((tab) => tab.id));
      this.livePool.prune(running, open);
      // A paused Browser has its tabs again once it goes on.
      if (running) for (const id of this.controlBarPlaces.keys()) if (!open.has(id)) this.controlBarPlaces.delete(id);
    } catch {
      // The tabs stay as they were last known until the next change.
    } finally {
      this.#reading = false;
    }
    if (this.#readAgain) this.refresh();
  }
}
