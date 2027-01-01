import type { DokodSocket, DokodSocketFactory } from "../transport/socket.js";
import type { BrowserLiveView } from "./client.js";

export interface BrowserFrame {
  type: "frame";
  /** Counts the images of a connection from 1. A Browser that sends it takes `acknowledge`. */
  seq?: number;
  tab_id: string;
  width: number;
  height: number;
  data: string;
}
export interface BrowserTab {
  id: string;
  title: string;
  url: string;
}
/** Who has the tab on screen. While nobody has it, the user can work on it as on any tab. */
export interface BrowserTabControl {
  mode: "default" | "agent" | "human";
  /** How the user got the tab: "human_takeover", "agent_handoff" or "page_crashed". */
  reason?: string;
  /** What the Agent asked the user to do. */
  note?: string;
}
const handbackOutcomes = ["continued", "not_notified", "thread_ended", "tab_closed"] as const;
/**
 * The Agent continues, or it has the tab but could not be told. When its Thread can no
 * longer go on, the tab stays without an owner, and a private one closes.
 */
export type BrowserHandbackOutcome = (typeof handbackOutcomes)[number];
/** A view shows one tab, or one of the popups that came from it. */
export interface BrowserViewState {
  type: "ready" | "state";
  tab_id: string;
  shown_tab_id: string;
  tabs: BrowserTab[];
  control: BrowserTabControl;
  /** The page on screen crashed and needs a reload. */
  crashed: boolean;
  can_control: boolean;
  video_stun_urls?: string[] | null;
  /** Present and true when the sandbox accepts trickle-ICE (`video_offer.trickle`, `video_ice`) and `poster`. */
  video_trickle?: boolean;
  /** Present and true when the sandbox accepts `exact_picture`. */
  exact_picture?: boolean;
  /** Present and true when the sandbox accepts `stills_start` and `stills_stop`. */
  stills?: boolean;
  /** Present and true when the sandbox allows switching to sibling tabs in the same Context over this connection. */
  allow_switch_tabs?: boolean;
}
const pointerKinds = ["move", "click", "drag-start", "drag-end", "type", "scroll"] as const;
/** What the Agent does with the mouse and the keyboard, in the coordinates of the page. */
export interface BrowserPointerStep {
  type: "pointer";
  tab_id: string;
  kind: (typeof pointerKinds)[number];
  x: number;
  y: number;
  button?: "left" | "right" | "middle";
  click_count?: number;
  delta_x?: number;
  delta_y?: number;
  /** How long the cursor takes to get there. */
  duration_ms?: number;
  /** The control it is about, when that is known. */
  box?: { x: number; y: number; width: number; height: number };
}
export type BrowserViewEvent =
  | BrowserFrame
  | { type: "video_answer"; tab_id: string; sdp: string }
  | { type: "video_ice"; tab_id: string; candidate: string; sdp_mid?: string; sdp_mline_index?: number }
  | { type: "video_switched"; tab_id: string }
  | { type: "video_size"; tab_id: string; width: number; height: number }
  | { type: "video_stopped"; tab_id: string }
  /** Part of the exact picture of the page, a PNG image, in base64. `offset` and `size` count bytes. */
  | { type: "exact_picture"; tab_id: string; seq: number; offset: number; size: number; data: string }
  | BrowserViewState
  | BrowserPointerStep
  /** Whether the page takes text, after an input of the user that may have moved the focus. */
  | { type: "editing"; tab_id: string; editing: boolean }
  /** What became of the Agent after the user gave the tab back in this view. */
  | { type: "handed_back"; outcome: BrowserHandbackOutcome }
  /** The tab was closed, which ends the view. */
  | { type: "closed" }
  /** The tab cannot be shown at the moment. */
  | { type: "error"; error: string }
  | { type: "dialog"; message: string; kind: string }
  | { type: "dialog_closed" }
  /** The user copied text in the page. */
  | { type: "copied"; text: string }
  /** The page waits for files of the user. `accept` is that of its input element. */
  | { type: "file_chooser"; chooser: string; multiple: boolean; accept: string }
  /** A download of the user. A completed one waits until a client has read and forgotten it. */
  | { type: "download"; file: string; name: string; size: number; state: "inProgress" | "completed" | "canceled" }
  /** Part of a download, in base64. */
  | { type: "file_part"; file: string; offset: number; data: string };
export type BrowserViewCommand =
  | {
      type:
        | "takeover"
        | "handback"
        /** Ends the collaboration: the tab stays without an owner, a private tab closes. */
        | "end"
        | "back"
        | "forward"
        | "reload"
        | "ping"
        | "reset_input"
        /** Asks for images of the page beside its video, until `stills_stop`. They are for a video that is late or fails. */
        | "stills_start"
        | "stills_stop"
        /** Asks for what the user copies, uploads and downloads. Without it these events stay away. */
        | "use_device"
        /** Asks for what the Agent does, to draw its cursor. Its clicks then wait until the cursor is there. */
        | "follow_pointer"
        /** Asks for `editing`, to open and close the keyboard of a phone. */
        | "follow_editing";
    }
  | { type: "close_tab"; tab_id?: string; thread_id?: string; run_id?: string; guidance_id?: string }
  /** Shows another tab of the view: the first one, a popup, or a sibling tab when allowed. */
  | { type: "show" | "video_stop" | "poster"; tab_id: string }
  /**
   * Asks for a part of the exact picture of the page beside a video. At 0 the Browser takes a new
   * one, to which the client gives a number.
   */
  | { type: "exact_picture"; tab_id: string; seq: number; offset: number }
  | { type: "video_offer"; tab_id: string; sdp: string; trickle?: boolean }
  | { type: "video_ice"; tab_id: string; candidate: string; sdp_mid?: string; sdp_mline_index?: number }
  | { type: "navigate"; url: string }
  | { type: "text"; text: string }
  | {
      type: "mouse";
      event: string;
      x: number;
      y: number;
      button: string;
      buttons?: number;
      click_count?: number;
      modifiers?: number;
      delta_x?: number;
      delta_y?: number;
    }
  | {
      type: "key";
      event: string;
      key: string;
      code: string;
      key_code: number;
      text?: string;
      commands?: ("selectAll" | "undo" | "redo" | "copy" | "cut")[];
      modifiers: number;
    }
  | { type: "dialog"; accept: boolean; text: string }
  /** Adds up to 128 KiB, in base64, to a file for the page that waits. The parts of a file go in order. */
  | { type: "put_file_part"; chooser: string; index: number; name: string; offset: number; data: string }
  /** Hands the files to the page, or lets it go on without any. */
  | { type: "give_files"; chooser: string; accept: boolean }
  | { type: "get_file_part"; file: string; offset: number }
  | { type: "forget_file"; file: string };
export class BrowserViewError extends Error {
  constructor(
    readonly code: string,
    readonly uncertain = false,
  ) {
    super(code);
    this.name = "BrowserViewError";
  }
}
export interface BrowserViewCallbacks {
  event(event: BrowserViewEvent): void;
  closed(code: number): void;
}

interface PendingCall {
  resolve(): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}
type BrowserResult = {
  type: "result";
  id: number;
  ok: boolean;
  error?: string;
};
function parseMessage(data: unknown): BrowserViewEvent | BrowserResult {
  const value = JSON.parse(String(data));
  if (!value || typeof value !== "object")
    throw new Error("Invalid Browser message");
  switch (value.type) {
    case "result":
      if (
        Number.isSafeInteger(value.id) &&
        typeof value.ok === "boolean" &&
        (value.error === undefined || typeof value.error === "string")
      )
        return value;
      break;
    case "video_answer":
      if (typeof value.tab_id === "string" && typeof value.sdp === "string") return value;
      break;
    case "video_ice":
      if (typeof value.tab_id === "string" && typeof value.candidate === "string") return value;
      break;
    case "video_switched":
      if (typeof value.tab_id === "string") return value;
      break;
    case "video_size":
      if (typeof value.tab_id === "string" && Number.isFinite(value.width) && Number.isFinite(value.height)) return value;
      break;
    case "exact_picture":
      if (
        typeof value.tab_id === "string" &&
        [value.seq, value.offset, value.size].every(Number.isSafeInteger) &&
        typeof value.data === "string"
      )
        return value;
      break;
    case "video_stopped":
      if (typeof value.tab_id === "string") return value;
      break;
    case "frame":
      if (
        typeof value.tab_id === "string" &&
        typeof value.data === "string" &&
        (value.seq === undefined || Number.isSafeInteger(value.seq)) &&
        Number.isFinite(value.width) &&
        Number.isFinite(value.height)
      )
        return value;
      break;
    case "ready":
    case "state":
      if (
        typeof value.tab_id === "string" &&
        typeof value.shown_tab_id === "string" &&
        ["default", "agent", "human"].includes(value.control?.mode) &&
        typeof value.crashed === "boolean" &&
        typeof value.can_control === "boolean" &&
        Array.isArray(value.tabs) &&
        value.tabs.every(
          (tab: BrowserTab) =>
            typeof tab?.id === "string" && typeof tab.title === "string" && typeof tab.url === "string",
        )
      )
        return value;
      break;
    case "pointer":
      if (
        typeof value.tab_id === "string" &&
        pointerKinds.includes(value.kind) &&
        Number.isFinite(value.x) &&
        Number.isFinite(value.y) &&
        (value.box === undefined || ["x", "y", "width", "height"].every((side) => Number.isFinite(value.box?.[side])))
      )
        return value;
      break;
    case "editing":
      if (typeof value.tab_id === "string" && typeof value.editing === "boolean") return value;
      break;
    case "handed_back":
      if (handbackOutcomes.includes(value.outcome)) return value;
      break;
    case "error":
      if (typeof value.error === "string") return value;
      break;
    case "dialog":
      if (typeof value.message === "string" && typeof value.kind === "string")
        return value;
      break;
    case "copied":
      if (typeof value.text === "string") return value;
      break;
    case "file_chooser":
      if (typeof value.chooser === "string" && typeof value.multiple === "boolean" && typeof value.accept === "string")
        return value;
      break;
    case "download":
      if (
        typeof value.file === "string" &&
        typeof value.name === "string" &&
        Number.isSafeInteger(value.size) &&
        ["inProgress", "completed", "canceled"].includes(value.state)
      )
        return value;
      break;
    case "file_part":
      if (typeof value.file === "string" && Number.isSafeInteger(value.offset) && typeof value.data === "string")
        return value;
      break;
    case "dialog_closed":
    case "closed":
      return value;
  }
  throw new Error("Invalid Browser message");
}

export interface BrowserLiveConnectionOptions {
  /** Max time to wait for initial `ready` event from connection start (ms). 0 disables. Default 25000. */
  handshakeTimeoutMs?: number;
  /** Interval for application-level `ping` keepalive probes (ms). 0 disables. Default 25000. */
  pingIntervalMs?: number;
}

/** One authenticated Live View connection. Never replays commands or silently reconnects. */
export class BrowserLiveConnection {
  private readonly socket: DokodSocket;
  private sequence = 0;
  private closed = false;
  private closedNotified = false;
  private ready = false;
  private handshakeTimer?: ReturnType<typeof setTimeout>;
  private pingTimer?: ReturnType<typeof setInterval>;
  private pingInFlight = false;
  private pending = new Map<number, PendingCall>();
  constructor(
    grant: Pick<BrowserLiveView, "websocketUrl" | "accessToken">,
    createSocket: DokodSocketFactory,
    callbacks: BrowserViewCallbacks,
    options: BrowserLiveConnectionOptions = {},
  ) {
    const handshakeTimeoutMs = options.handshakeTimeoutMs ?? 25_000;
    const pingIntervalMs = options.pingIntervalMs ?? 25_000;
    this.socket = createSocket(grant.websocketUrl);
    const socket = this.socket;
    const finishClosed = (code: number) => {
      this.closed = true;
      this.clearTimers();
      this.rejectPending();
      this.detachHandlers(true);
      if (!this.closedNotified) {
        this.closedNotified = true;
        callbacks.closed(code);
      }
    };
    const armHandshake = () => {
      if (handshakeTimeoutMs <= 0 || this.ready || this.closed || this.handshakeTimer !== undefined) return;
      this.handshakeTimer = setTimeout(() => {
        if (this.closed || this.ready) return;
        try {
          socket.close(4008);
        } catch {
          // Ignore host close errors on stalled sockets.
        }
        finishClosed(4008);
      }, handshakeTimeoutMs);
    };
    const startPing = () => {
      if (pingIntervalMs <= 0 || this.pingTimer || this.closed) return;
      this.pingTimer = setInterval(() => {
        if (this.closed || !this.ready || this.pingInFlight) return;
        this.pingInFlight = true;
        this.send({ type: "ping" })
          .catch(() => {
            if (this.closed) return;
            try {
              socket.close(4009);
            } catch {
              // Ignore host close errors on half-open sockets.
            }
            finishClosed(4009);
          })
          .finally(() => {
            this.pingInFlight = false;
          });
      }, pingIntervalMs);
    };
    socket.onopen = () => {
      if (!this.closed) {
        socket.send(
          JSON.stringify({ type: "authenticate", token: grant.accessToken }),
        );
      }
    };
    socket.onmessage = (event) => {
      if (this.closed) return;
      let message: BrowserViewEvent | BrowserResult;
      try {
        message = parseMessage(event.data);
      } catch {
        this.closed = true;
        this.clearTimers();
        this.rejectPending();
        this.detachHandlers(false);
        socket.close(4004);
        return;
      }
      if (message.type === "result") {
        const call = this.pending.get(message.id);
        if (!call) return;
        this.pending.delete(message.id);
        clearTimeout(call.timer);
        if (message.ok) call.resolve();
        else
          call.reject(
            new BrowserViewError(message.error || "operation_failed"),
          );
      } else {
        if (message.type === "ready" && !this.ready) {
          this.ready = true;
          if (this.handshakeTimer !== undefined) {
            clearTimeout(this.handshakeTimer);
            this.handshakeTimer = undefined;
          }
          startPing();
        }
        // The tab may close before the command that closed it is answered.
        if (message.type === "closed") this.settlePending((call) => call.resolve());
        callbacks.event(message);
      }
    };
    socket.onerror = () => {
      // Standard browsers follow onerror with onclose; for custom DokodSocket
      // hosts that omit onclose on an already-closed socket, settle explicitly.
      if (!this.closed && socket.readyState >= 2) {
        finishClosed(1006);
      }
    };
    socket.onclose = (event) => {
      finishClosed(event.code);
    };
    armHandshake();
  }
  get readyState(): number {
    return this.socket.readyState;
  }
  send(command: BrowserViewCommand): Promise<void> {
    if (this.closed || this.socket.readyState !== 1)
      return Promise.reject(new BrowserViewError("disconnected"));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new BrowserViewError("unconfirmed", true));
      }, 15_000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.socket.send(JSON.stringify({ id, ...command }));
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new BrowserViewError("unconfirmed", true));
      }
    });
  }
  /**
   * Tells that an image, and with it all before it, is drawn. Only then the Browser sends the
   * next one, always the newest, so old ones do not pile up on a slow network.
   */
  acknowledge(seq: number): void {
    if (this.closed || this.socket.readyState !== 1) return;
    this.socket.send(JSON.stringify({ type: "ack", seq }));
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearTimers();
    this.rejectPending();
    this.detachHandlers(false);
    this.socket.close();
  }
  private clearTimers(): void {
    if (this.handshakeTimer !== undefined) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = undefined;
    }
    if (this.pingTimer !== undefined) {
      clearInterval(this.pingTimer);
      this.pingTimer = undefined;
    }
  }
  private detachHandlers(includeClose: boolean): void {
    this.socket.onopen = null;
    this.socket.onmessage = null;
    this.socket.onerror = null;
    if (includeClose) this.socket.onclose = null;
  }
  private rejectPending(): void {
    this.settlePending((call) => call.reject(new BrowserViewError("disconnected", true)));
  }
  private settlePending(settle: (call: PendingCall) => void): void {
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      settle(call);
    }
    this.pending.clear();
  }
}
