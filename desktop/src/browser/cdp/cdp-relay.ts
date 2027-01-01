/**
 * Loopback CDP endpoint between the page driver and Electron's per-WebContents
 * `debugger`. A connection belongs to one controller (an Agent session) and sees a
 * browser that holds only the tabs of that controller. It gets its own CDP session
 * on each of them, so connections never disturb each other.
 *
 * Besides CDP it speaks the `dokod.*` messages listed in the page driver's
 * index.mjs: who controls a tab, downloads, and files given to a page.
 *
 * Security:
 *   1. Listens only on 127.0.0.1 with a constant-time Bearer token check, and
 *      refuses any WebSocket upgrade with an `Origin` header.
 *   2. Serves only tabs in browser partitions, never `persist:dokod-desktop`.
 *   3. Checks on every command that the controller still holds the tab. A tab the
 *      user takes over is detached at once and attached again on handback.
 *   4. Lets a controller do anything inside its own tabs. Scripts of an Agent can send
 *      any command, so those that reach past the tab are refused.
 *   5. Keeps pages on http(s). Cookies are those of the partition of the tab, never
 *      those of the workbench.
 */

import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocketServer, type WebSocket } from "ws";

import { decideBrowserNavigation } from "../address.ts";
import { isAllowedBrowserPartition } from "../tabs/partitions.ts";

const MAX_CDP_PAYLOAD_BYTES = 64 * 1024 * 1024;
const BROWSER_CONTEXT_ID = "dokod-local-browser";
/** The page driver maps this text to BROWSER_USER_CONTROL. */
const USER_CONTROL = "DOKOD_BROWSER_USER_CONTROL";
/** What Chromium answers when a session has ended. */
const SESSION_NOT_FOUND = "Session with given id not found.";

/** What a page session may use. Chromium lets it reach the whole browser with the others, such as Tracing. */
const PAGE_DOMAINS = new Set([
  "Accessibility", "CSS", "DOM", "DOMDebugger", "DOMSnapshot", "Debugger", "Emulation", "Fetch", "Input", "Inspector", "Log",
  "Network", "Overlay", "Page", "Performance", "Profiler", "Runtime", "dokod",
]);
const PAGE_TARGET_METHODS = new Set(["Target.detachFromTarget", "Target.getTargetInfo", "Target.setAutoAttach"]);
/** In those domains, what reaches the whole partition at once, or files of this Mac. */
const REACHES_PAST_THE_TAB = new Set([
  "DOM.setFileInputFiles",
  "Network.clearBrowserCache",
  "Network.clearBrowserCookies",
  "Network.getAllCookies",
  "Page.setDownloadBehavior",
]);
/** What stops the page for good, which no script needs. */
const STOPS_THE_PAGE = new Set(["Page.crash", "Page.setWebLifecycleState"]);
/** How long a popup waits for the connections that have it. One of them may be busy. */
const DRIVER_SETUP_TIMEOUT_MS = 2_000;

function staysInTheTab(method: string, params: Params): boolean {
  if (PAGE_TARGET_METHODS.has(method)) return true;
  if (!PAGE_DOMAINS.has(method.split(".", 1)[0]!) || REACHES_PAST_THE_TAB.has(method)) return false;
  switch (method) {
    case "Input.dispatchDragEvent": {
      // The page that a drag ends on may read the files it carries.
      const files = (params["data"] as Params | undefined)?.["files"];
      return files === undefined || (Array.isArray(files) && files.length === 0);
    }
    case "Fetch.continueRequest":
    case "Network.loadNetworkResource":
      return params["url"] === undefined || decideBrowserNavigation(String(params["url"])) === "keep";
    default:
      return true;
  }
}

/** What Chromium measures on the screen, where a page may be smaller than it believes. The wheel scrolls by lengths of the page. */
const SCREEN_LENGTHS = new Set(["x", "y", "radiusX", "radiusY"]);

/** Input for a point of the page, as Chromium wants it for a page that is shown at `scale`. */
function scaleInput(params: Params, scale: number): Params {
  if (scale === 1) return params;
  const scaled = (value: Params): Params =>
    Object.fromEntries(Object.entries(value).map(([key, length]) =>
      [key, SCREEN_LENGTHS.has(key) && typeof length === "number" ? length * scale : length]));
  const { touchPoints } = params;
  return { ...scaled(params), ...(Array.isArray(touchPoints) ? { touchPoints: touchPoints.map((point: Params) => scaled(point)) } : {}) };
}

const SYNTHETIC_INPUT_METHODS = new Set([
  "Input.dispatchMouseEvent",
  "Input.dispatchDragEvent",
  "Input.dispatchKeyEvent",
  "Input.dispatchTouchEvent",
  "Input.insertText",
  "Input.imeSetComposition",
]);

const PAGE_ACTIONS = new Set([
  "Runtime.evaluate",
  "Runtime.callFunctionOn",
  "Page.navigate",
  "Page.navigateToHistoryEntry",
  "Page.reload",
  "Page.captureScreenshot",
  "Emulation.setDeviceMetricsOverride",
  "Emulation.clearDeviceMetricsOverride",
  "dokod.setStagedFileInputFiles",
]);

type Params = Record<string, unknown>;

export interface CdpRelayTab {
  readonly tabId: string;
  readonly partition: string;
  readonly onPageUse: (driverKey: string) => void;
  /** Who works in this tab: the controller that holds it, or lent it to the user. */
  readonly controller: () => { readonly id: string; readonly human: boolean } | null;
  readonly info: () => Promise<{
    readonly targetId: string;
    readonly url: string;
    readonly title: string;
    readonly openerId?: string;
  }>;
  /** Without a sessionId the command goes to the host's own CDP session. */
  readonly sendCommand: (method: string, params: Params, sessionId?: string) => Promise<unknown>;
  /** The Agent sets the size of the page, or drops the size it has set. */
  readonly setPageSize: (metrics: Params | null) => Promise<void>;
  /** How large the page is shown, compared with the size it is laid out for. */
  readonly pageScale: () => number;
  readonly reload: () => void;
  readonly stopLoading: () => void;
  readonly close: () => void;
  /** Shows the user what this input does, and says how long it waits for that. */
  readonly beforeSyntheticInput: (method: string, params: Params) => number;
  readonly onSyntheticInputStart: () => void;
  readonly onSyntheticInputEnd: () => void;
}

export interface CdpRelayHost {
  /** Opens a blank tab for the connection and returns its tabId. */
  readonly openTab: (controllerId: string, driverKey: string) => string;
  /** Runs a cookie command on a page of the connection, so on the partition that all its tabs are in. */
  readonly cookies: (controllerId: string, driverKey: string, method: string, params: Params) => Promise<unknown>;
  readonly setPermission: (controllerId: string, name: string, origin: string, granted: boolean) => void;
  readonly stagedFilePath: (controllerId: string, stagedFileId: string) => string;
  /** Keeps a file that a script made, and returns the ID that the reply of the script names it by. */
  readonly saveFile: (controllerId: string, filename: string, data: Uint8Array) => Promise<string>;
}

export interface DownloadChange {
  readonly downloadId: string;
  readonly filename: string;
  readonly url: string;
  readonly state: "inProgress" | "completed" | "canceled";
}

interface CdpCommand {
  readonly id: number;
  readonly method: string;
  readonly params?: Params;
  readonly sessionId?: string;
}

interface Attached {
  /** Unset until Chromium has told the ID of the tab. */
  targetId?: string;
  /** Settles when the connection has the tab, or cannot get it. */
  ready: Promise<void>;
  /** Resolves when the driver has set the tab up, or has lost it. */
  readonly setUp: PromiseWithResolvers<void>;
}

interface Connection {
  readonly socket: WebSocket;
  readonly controllerId: string;
  /** Which of the controller's connections this is. */
  readonly driverKey: string;
  /** CDP sessions by ID. `null` is a session on the browser itself. */
  readonly sessions: Map<string, string | null>;
  /** Tabs this connection has, or is about to have. */
  readonly tabs: Map<string, Attached>;
  /** Tabs the user has taken over, with the target ID when the connection knew it. */
  readonly humanTabs: Map<string, string | undefined>;
  autoAttach: boolean;
  browserSessions: number;
}

function isCdpCommand(value: unknown): value is CdpCommand {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "number" &&
    typeof (value as { method?: unknown }).method === "string"
  );
}

function safeTokenEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function parseBearerToken(header: string | undefined): string | null {
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

function parsePath(rawUrl: string | undefined): readonly [controllerId: string, driverKey: string] | null {
  const match = /^\/controller\/([a-zA-Z0-9_-]{1,64})\/([a-zA-Z0-9_-]{1,64})$/u.exec(rawUrl ?? "");
  return match ? [match[1]!, match[2]!] : null;
}

export class CdpRelayServer {
  private readonly token: string;
  private readonly host: CdpRelayHost;
  private readonly targets = new Map<string, CdpRelayTab>();
  private readonly connections = new Set<Connection>();
  private readonly connectionBySession = new Map<string, Connection>();
  /** Tabs whose page waits for an answer to a dialog. A new session on them would hang. */
  private readonly dialogs = new Set<string>();
  /** When the last input of a tab may go to the page. */
  private readonly inputTurns = new Map<string, Promise<void>>();
  private server: Server | null = null;
  private wss: WebSocketServer | null = null;
  private listeningPort: number | null = null;

  constructor(token: string, host: CdpRelayHost) {
    if (!token || token.length < 16) {
      throw new Error("CdpRelayServer requires a high-entropy token.");
    }
    this.token = token;
    this.host = host;
  }

  get endpoint(): string {
    if (this.listeningPort === null) throw new Error("CdpRelayServer is not started.");
    return `ws://127.0.0.1:${this.listeningPort}`;
  }

  registerTab(target: CdpRelayTab): void {
    if (!isAllowedBrowserPartition(target.partition)) {
      throw new Error(`Refusing to expose disallowed partition over CdpRelay: ${target.partition}`);
    }
    this.targets.set(target.tabId, target);
  }

  unregisterTab(tabId: string): void {
    this.targets.delete(tabId);
    this.dialogs.delete(tabId);
    this.inputTurns.delete(tabId);
    void this.sync();
  }

  /**
   * Brings every connection in line with who holds which tab. Resolves once the
   * tabs that are new to a connection are attached.
   */
  async sync(): Promise<void> {
    await Promise.all([...this.connections].map((conn) => this.syncConnection(conn)));
  }

  /**
   * Resolves once the page driver has set the new tab up. A dialog that opens before
   * that is lost, so a popup may load only then. Chromium keeps its own popups waiting
   * for the same command. A script that is busy does not hold the popup up for long.
   */
  async waitForDriver(tabId: string): Promise<void> {
    const setUp = async () => {
      await this.sync();
      await Promise.all([...this.connections].map((conn) => conn.tabs.get(tabId)?.setUp.promise));
    };
    await Promise.race([setUp(), delay(DRIVER_SETUP_TIMEOUT_MS, undefined, { ref: false })]);
  }

  notifyDownload(tabId: string, change: DownloadChange): void {
    const target = this.targets.get(tabId);
    const controllerId = target?.controller()?.id;
    if (!target || !controllerId) return;
    void target.info().then(({ targetId, openerId }) => {
      for (const conn of this.connections) {
        if (conn.controllerId !== controllerId) continue;
        this.notify(conn, "dokod.downloadChanged", { ...change, targetId, ...(openerId ? { openerId } : {}) });
      }
    }, () => {});
  }

  /** Passes a `webContents.debugger` event to the connection whose session it belongs to. */
  handleDebuggerEvent(tabId: string, method: string, params: Params, sessionId?: string): void {
    if (method === "Page.javascriptDialogOpening") this.dialogs.add(tabId);
    if (method === "Page.javascriptDialogClosed" && this.dialogs.delete(tabId)) void this.sync();
    const conn = sessionId ? this.connectionBySession.get(sessionId) : undefined;
    if (!conn) return;
    const child = params["sessionId"];
    if (method === "Target.attachedToTarget" && typeof child === "string") this.addSession(conn, child, tabId);
    this.send(conn, { method, params, sessionId });
    if (method === "Target.detachedFromTarget" && typeof child === "string") this.dropSession(conn, child);
  }

  async start(): Promise<string> {
    if (this.server) return this.endpoint;
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CDP_PAYLOAD_BYTES });
    const server = createServer((_req, res) => {
      res.writeHead(404).end();
    });

    server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const refuse = (status: string) => {
        socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
      };
      // A page in any browser can reach this port, and always sends its Origin.
      if (req.headers.origin !== undefined) return refuse("403 Forbidden");
      const provided = parseBearerToken(req.headers.authorization);
      if (!provided || !safeTokenEquals(provided, this.token)) return refuse("401 Unauthorized");
      const path = parsePath(req.url);
      if (!path) return refuse("404 Not Found");
      wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws, ...path));
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind CdpRelayServer to 127.0.0.1.");
    }
    this.server = server;
    this.wss = wss;
    this.listeningPort = addr.port;
    return this.endpoint;
  }

  async stop(): Promise<void> {
    for (const conn of this.connections) conn.socket.close(1001, "relay_shutdown");
    this.targets.clear();
    const { wss, server } = this;
    this.wss = null;
    this.server = null;
    this.listeningPort = null;
    if (wss) await new Promise<void>((resolve) => wss.close(() => resolve()));
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private accept(socket: WebSocket, controllerId: string, driverKey: string): void {
    const conn: Connection = {
      socket,
      controllerId,
      driverKey,
      sessions: new Map(),
      tabs: new Map(),
      humanTabs: new Map(),
      autoAttach: false,
      browserSessions: 0,
    };
    this.connections.add(conn);
    socket.on("close", () => {
      this.connections.delete(conn);
      for (const tabId of [...conn.tabs.keys()]) this.detachTab(conn, tabId);
    });
    socket.on("message", (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }
      if (isCdpCommand(parsed)) void this.answer(conn, parsed);
    });
  }

  private send(conn: Connection, message: Params): void {
    if (conn.socket.readyState !== conn.socket.OPEN) return;
    const encoded = JSON.stringify(message);
    if (Buffer.byteLength(encoded, "utf8") <= MAX_CDP_PAYLOAD_BYTES) {
      conn.socket.send(encoded);
    } else if (message["id"] !== undefined) {
      const { id, sessionId } = message;
      conn.socket.send(JSON.stringify({ id, sessionId, error: { code: -32000, message: "CDP payload exceeded 64 MiB limit" } }));
    }
  }

  private notify(conn: Connection, method: string, params: Params): void {
    for (const [sessionId, tabId] of conn.sessions) {
      if (tabId === null) this.send(conn, { method, params, sessionId });
    }
  }

  private addSession(conn: Connection, sessionId: string, tabId: string): void {
    conn.sessions.set(sessionId, tabId);
    this.connectionBySession.set(sessionId, conn);
  }

  private dropSession(conn: Connection, sessionId: string): void {
    conn.sessions.delete(sessionId);
    this.connectionBySession.delete(sessionId);
  }

  private async syncConnection(conn: Connection): Promise<void> {
    const own = this.tabsOf(conn.controllerId);
    for (const tabId of [...conn.tabs.keys(), ...conn.humanTabs.keys()]) {
      if (own.some((target) => target.tabId === tabId)) continue;
      conn.humanTabs.delete(tabId);
      this.detachTab(conn, tabId);
    }
    for (const target of own) {
      const { tabId } = target;
      const human = target.controller()!.human;
      if (human !== conn.humanTabs.has(tabId)) {
        // The page driver asks who controls each tab before every operation, so it
        // needs a message only about a tab it already works with.
        const targetId = human ? conn.tabs.get(tabId)?.targetId : conn.humanTabs.get(tabId);
        if (human) conn.humanTabs.set(tabId, targetId);
        else conn.humanTabs.delete(tabId);
        if (targetId) this.notify(conn, "dokod.controlChanged", { targetId, mode: human ? "human" : "agent" });
      }
      if (human) this.detachTab(conn, tabId);
      else if (conn.autoAttach && !conn.tabs.has(tabId) && !this.dialogs.has(tabId)) this.attachTab(conn, target);
    }
    await Promise.all([...conn.tabs.values()].map((attached) => attached.ready));
  }

  private tabsOf(controllerId: string): CdpRelayTab[] {
    return [...this.targets.values()].filter((target) => target.controller()?.id === controllerId);
  }

  private holds(conn: Connection, target: CdpRelayTab): boolean {
    const controller = target.controller();
    return controller?.id === conn.controllerId && !controller.human;
  }

  private async targetInfo(target: CdpRelayTab): Promise<{ readonly targetId: string } & Params> {
    return {
      ...(await target.info()),
      type: "page",
      attached: true,
      canAccessOpener: false,
      browserContextId: BROWSER_CONTEXT_ID,
    };
  }

  private attachTab(conn: Connection, target: CdpRelayTab): void {
    const { tabId } = target;
    const attached: Attached = { ready: Promise.resolve(), setUp: Promise.withResolvers() };
    conn.tabs.set(tabId, attached);
    const wanted = () => conn.tabs.get(tabId) === attached;
    const attach = async () => {
      const targetInfo = await this.targetInfo(target);
      attached.targetId = targetInfo.targetId;
      await this.openSession(conn, target, targetInfo, wanted);
    };
    attached.ready = attach().catch(() => {
      // The tab is gone, or changed hands meanwhile.
      if (wanted()) conn.tabs.delete(tabId);
      attached.setUp.resolve();
    });
  }

  private async openSession(
    conn: Connection,
    target: CdpRelayTab,
    targetInfo: { readonly targetId: string },
    wanted: () => boolean,
    parent?: string,
  ): Promise<string> {
    const { sessionId } = (await target.sendCommand("Target.attachToTarget", {
      targetId: targetInfo.targetId,
      flatten: true,
    })) as { sessionId: string };
    if (!wanted() || !this.connections.has(conn)) {
      this.closeSession(target.tabId, sessionId);
      throw new Error("The tab changed hands.");
    }
    this.addSession(conn, sessionId, target.tabId);
    this.send(conn, {
      method: "Target.attachedToTarget",
      params: { sessionId, targetInfo, waitingForDebugger: false },
      ...(parent ? { sessionId: parent } : {}),
    });
    return sessionId;
  }

  private closeSession(tabId: string, sessionId: string): void {
    void this.targets.get(tabId)?.sendCommand("Target.detachFromTarget", { sessionId }).catch(() => {});
  }

  private detachTab(conn: Connection, tabId: string): void {
    const attached = conn.tabs.get(tabId);
    if (!attached) return;
    conn.tabs.delete(tabId);
    attached.setUp.resolve();
    const { targetId } = attached;
    for (const [sessionId, owner] of [...conn.sessions]) {
      if (owner !== tabId) continue;
      this.dropSession(conn, sessionId);
      this.send(conn, { method: "Target.detachedFromTarget", params: { sessionId, targetId } });
      this.closeSession(tabId, sessionId);
    }
    // Chromium dismisses a dialog when the last session that knows it goes away.
    if (![...this.connections].some((other) => other.tabs.has(tabId))) this.dialogs.delete(tabId);
  }

  private async answer(conn: Connection, command: CdpCommand): Promise<void> {
    const { id, method, params = {}, sessionId } = command;
    const base = { id, ...(sessionId ? { sessionId } : {}) };
    try {
      const tabId = sessionId === undefined ? null : conn.sessions.get(sessionId);
      if (tabId === undefined) throw new Error(SESSION_NOT_FOUND);
      const result =
        tabId === null
          ? await this.browserCommand(conn, method, params, sessionId)
          : await this.pageCommand(conn, tabId, method, params, sessionId!);
      this.send(conn, { ...base, result: result ?? {} });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Chromium names no session here. Playwright counts on it: the command then ends quietly with its session, such
      // as for a frame that has just gone, and does not fail what it was part of.
      if (message === SESSION_NOT_FOUND) this.send(conn, { id, error: { code: -32001, message } });
      else this.send(conn, { ...base, error: { code: -32000, message } });
    }
  }

  private async pageCommand(
    conn: Connection,
    tabId: string,
    method: string,
    params: Params,
    sessionId: string,
  ): Promise<unknown> {
    const target = this.targets.get(tabId);
    if (!target) throw new Error("Target closed");
    if (!this.holds(conn, target)) throw new Error(USER_CONTROL);
    if (!staysInTheTab(method, params)) throw new Error(`${method} is not allowed: it reaches past this tab.`);
    if (STOPS_THE_PAGE.has(method)) throw new Error(`${method} is not allowed: it stops the page.`);
    // Playwright attaches to every sibling. Renew only pages the script actually acts on.
    if (SYNTHETIC_INPUT_METHODS.has(method) || PAGE_ACTIONS.has(method)) target.onPageUse(conn.driverKey);
    switch (method) {
      case "Page.bringToFront":
        // An Agent never takes the focus from the user.
        return {};
      case "Target.getTargetInfo": {
        // Scripts find a tab by the ID that the Agent knows.
        const { targetInfo } = (await target.sendCommand(method, {}, sessionId)) as { targetInfo: Params };
        return { targetInfo: { ...targetInfo, dokodTabId: tabId } };
      }
      case "Target.setAutoAttach": {
        // The frames and workers of this page.
        const { autoAttach, waitForDebuggerOnStart } = params;
        return target.sendCommand(method, { autoAttach, waitForDebuggerOnStart, flatten: true }, sessionId);
      }
      case "Target.detachFromTarget":
        if (conn.sessions.get(String(params["sessionId"])) !== tabId) throw new Error("No session with given id");
        return target.sendCommand(method, { sessionId: params["sessionId"] }, sessionId);
      case "Page.reload":
        return target.reload();
      case "Page.stopLoading":
        return target.stopLoading();
      case "Page.close":
        return target.close();
      case "Runtime.runIfWaitingForDebugger":
        // The last command of the setup.
        return target.sendCommand(method, params, sessionId).finally(() => conn.tabs.get(tabId)?.setUp.resolve());
      case "Page.navigate": {
        const url = String(params["url"]);
        if (url !== "about:blank" && decideBrowserNavigation(url) !== "keep") {
          throw new Error("Cannot navigate: only http and https addresses are allowed.");
        }
        break;
      }
      case "Emulation.setDeviceMetricsOverride":
      case "Emulation.clearDeviceMetricsOverride":
        // The size outlasts the session that asked for it.
        await target.setPageSize(method === "Emulation.setDeviceMetricsOverride" ? params : null);
        return {};
      case "Page.captureScreenshot":
        // The host's own session holds the size of the page. A picture that another one takes drops it.
        return target.sendCommand(method, params);
      case "dokod.setStagedFileInputFiles":
        return target.sendCommand(
          "DOM.setFileInputFiles",
          {
            backendNodeId: params["backendNodeId"],
            files: (params["stagedFileIds"] as string[]).map((fileId) => this.host.stagedFilePath(conn.controllerId, fileId)),
          },
          sessionId,
        );
    }
    if (!SYNTHETIC_INPUT_METHODS.has(method)) return target.sendCommand(method, params, sessionId);
    await this.showInput(target, method, params);
    if (!this.holds(conn, target)) throw new Error(USER_CONTROL);
    target.onSyntheticInputStart();
    try {
      return await target.sendCommand(method, scaleInput(params, target.pageScale()), sessionId);
    } finally {
      target.onSyntheticInputEnd();
    }
  }

  /** Waits until the cursor of the overlay has arrived. The input of a tab stays in order. */
  private showInput(target: CdpRelayTab, method: string, params: Params): Promise<void> {
    const show = async () => {
      const waitMs = target.beforeSyntheticInput(method, params);
      if (waitMs > 0) await delay(waitMs);
    };
    const shown = (this.inputTurns.get(target.tabId) ?? Promise.resolve()).then(show);
    this.inputTurns.set(target.tabId, shown);
    return shown;
  }

  private async browserCommand(conn: Connection, method: string, params: Params, sessionId?: string): Promise<unknown> {
    const { controllerId } = conn;
    const own = () => this.tabsOf(controllerId).filter((target) => this.holds(conn, target));
    const named = async (): Promise<CdpRelayTab> => {
      for (const target of own()) {
        if ((await target.info()).targetId === params["targetId"]) return target;
      }
      throw new Error("No target with given id found");
    };
    switch (method) {
      case "Browser.getVersion":
        return { protocolVersion: "1.3", product: `Chrome/${process.versions["chrome"]}`, revision: "", userAgent: "", jsVersion: "" };
      case "Browser.setDownloadBehavior": // The host saves downloads itself.
      case "Target.setDiscoverTargets":
      case "Target.activateTarget":
        return {};
      case "Target.setAutoAttach":
        conn.autoAttach = params["autoAttach"] === true;
        return this.syncConnection(conn);
      case "Target.getBrowserContexts":
        return { browserContextIds: [BROWSER_CONTEXT_ID] };
      case "Target.getTargets": {
        const attached = own().filter((target) => conn.tabs.has(target.tabId));
        return { targetInfos: await Promise.all(attached.map((target) => this.targetInfo(target))) };
      }
      case "Target.getTargetInfo":
        return {
          targetInfo: params["targetId"]
            ? await this.targetInfo(await named())
            : { targetId: "dokod-browser", type: "browser", title: "", url: "", attached: true, canAccessOpener: false },
        };
      case "Target.createTarget": {
        const target = this.targets.get(this.host.openTab(controllerId, conn.driverKey));
        if (!target) throw new Error("The tab did not open.");
        await this.sync();
        return { targetId: (await target.info()).targetId };
      }
      case "Target.closeTarget":
        (await named()).close();
        return { success: true };
      case "Target.attachToBrowserTarget": {
        const browserSession = `dokod-browser-${++conn.browserSessions}`;
        conn.sessions.set(browserSession, null);
        return { sessionId: browserSession };
      }
      case "Target.attachToTarget": {
        const target = await named();
        return { sessionId: await this.openSession(conn, target, await this.targetInfo(target), () => this.holds(conn, target), sessionId) };
      }
      case "Target.detachFromTarget": {
        const closing = String(params["sessionId"]);
        const tabId = conn.sessions.get(closing);
        this.dropSession(conn, closing);
        if (tabId) this.closeSession(tabId, closing);
        return {};
      }
      // On a page, the Storage commands reach the default partition of Electron, and these that of the page.
      case "Storage.getCookies":
        return this.host.cookies(controllerId, conn.driverKey, "Network.getAllCookies", {});
      case "Storage.setCookies":
        return this.host.cookies(controllerId, conn.driverKey, "Network.setCookies", { cookies: params["cookies"] });
      case "Storage.clearCookies":
        return this.host.cookies(controllerId, conn.driverKey, "Network.clearBrowserCookies", {});
      case "Browser.setPermission": {
        const { name } = params["permission"] as { name: string };
        return this.host.setPermission(controllerId, name, String(params["origin"]), params["setting"] === "granted");
      }
      case "dokod.saveFile":
        return { fileId: await this.host.saveFile(controllerId, String(params["filename"]), Buffer.from(String(params["data"]), "base64")) };
      case "dokod.getControlState": {
        const human = this.tabsOf(controllerId).filter((target) => target.controller()!.human);
        return {
          mode: "agent",
          humanTabs: await Promise.all(human.map(async (target) => (await target.info()).targetId)),
        };
      }
      default:
        throw new Error(`'${method}' wasn't found`);
    }
  }
}
