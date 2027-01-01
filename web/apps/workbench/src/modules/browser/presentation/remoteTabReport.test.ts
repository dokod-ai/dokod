import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import type { BrowserViewEvent } from "@dokod/sdk";
import { DokodServerError } from "@dokod/sdk";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
class Observer {
  observe(): void {}
  disconnect(): void {}
}
/** The other end of a view: it accepts whatever the view sends, and says what the test tells it to. */
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  static readonly OPEN = 1;
  readonly readyState = 1;
  readonly bufferedAmount = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  refuses: Record<string, string> = {};
  constructor() {
    super();
    FakeSocket.all.push(this);
    queueMicrotask(() => this.onopen?.({}));
  }
  send(data: string): void {
    const { id, type } = JSON.parse(data) as { id?: number; type: string };
    const error = this.refuses[type];
    if (id !== undefined) queueMicrotask(() => this.say({ type: "result", id, ok: !error, error }));
  }
  say(event: object): void {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
  close(): void {}
}
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node,
  ResizeObserver: Observer, IntersectionObserver: Observer, WebSocket: FakeSocket,
  AbortController: window.AbortController, AbortSignal: window.AbortSignal,
  matchMedia: () => ({ matches: false }), requestAnimationFrame: () => 0, cancelAnimationFrame() {},
}))
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener() {} }) });
// jsdom has the elements of a dialog, but does not open or close it.
Object.assign(window.HTMLDialogElement.prototype, { show() {}, showModal() {}, close() {} });

const { RemoteTab } = await import("@dokod/remote-tab");

type Seen = Record<string, unknown>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const state = (more: object = {}): BrowserViewEvent =>
  ({
    type: "state", tab_id: "tab-1", shown_tab_id: "tab-1", tabs: [{ id: "tab-1", title: "", url: "" }],
    control: { mode: "agent" }, crashed: false, can_control: true, ...more,
  }) as unknown as BrowserViewEvent;

let view: InstanceType<typeof RemoteTab> | undefined;
afterEach(() => view?.dispose());
after(() => window.close());

function mount(open: () => Promise<unknown>, preloading = false) {
  FakeSocket.all.length = 0;
  const events: Seen[] = [];
  const host = window.document.body.appendChild(window.document.createElement("div"));
  view = new RemoteTab(host as unknown as HTMLElement, {
    messages: new Proxy({}, { get: () => "" }) as never,
    open: open as never,
    onChange() {}, onResult() {}, onHandedBack() {}, onDownload() {},
    preloading,
    report: (name, properties) => events.push({ name, ...properties }),
  });
  return { view, events, image: host.querySelector("img")!, info: host.querySelector<HTMLElement>(".tab-info")! };
}
const access = async () => ({ websocketUrl: "wss://example.test/", accessToken: "t", expiresAt: new Date(Date.now() + 900_000).toISOString() });

/** Without WebRTC the view falls back to images, and jsdom loads none by itself. */
async function showImage(image: HTMLImageElement): Promise<FakeSocket> {
  await settle();
  FakeSocket.all.at(-1)!.say(state({ type: "ready" }));
  await settle(); // The view connects again, for images.
  const socket = FakeSocket.all.at(-1)!;
  socket.say(state({ type: "ready" }));
  socket.say({ type: "frame", tab_id: "tab-1", seq: 1, width: 800, height: 600, data: "AAAA" });
  image.dispatchEvent(new window.Event("load"));
  await settle();
  return socket;
}

test("reports one opening that falls back to images, taking the tab, giving it back and leaving", async () => {
  const { view, events, image } = mount(access);
  void view.connect();
  const socket = await showImage(image);
  assert.equal(events.length, 1);
  const { grant_ms, connect_ms, video_ms, duration_ms, ...opened } = events[0]!;
  for (const ms of [grant_ms, connect_ms, video_ms, duration_ms]) assert.equal(typeof ms, "number");
  assert.deepEqual(opened, {
    name: "dokod.browser.operation", browser_kind: "cloud", scenario: "view_open", actor: "user",
    trigger: "open", picture_mode: "auto", picture: "stills", video_failure: "unsupported", outcome: "succeeded",
  });

  await view.send({ type: "takeover" });
  socket.say(state({ control: { mode: "human" } }));
  await view.send({ type: "handback" });
  socket.say({ type: "handed_back", outcome: "continued" });
  view.dispose();
  assert.deepEqual(
    events.slice(1).map(({ name, scenario, outcome, end_reason }) => [name, scenario, outcome, end_reason]),
    [
      ["dokod.browser.operation", "takeover", "succeeded", undefined],
      ["dokod.browser.operation", "handback", "succeeded", undefined],
      ["dokod.browser.view_ended", undefined, undefined, "left"],
    ],
  );
  const known = JSON.stringify(events);
  for (const secret of ["tab-1", "example.test"]) assert.ok(!known.includes(secret), secret);
});

test("reports nothing for a paused Browser, and the reason when the access is refused", async () => {
  const paused = mount(() => Promise.reject(new DokodServerError("paused", 200, "BROWSER_NOT_RUNNING")));
  await paused.view.connect();
  assert.equal(paused.view.state.connection, "paused");
  paused.view.dispose();
  assert.deepEqual(paused.events, []);

  const gone = mount(() => Promise.reject(new DokodServerError("gone", 200, "NOT_FOUND")));
  await gone.view.connect(true);
  assert.deepEqual([gone.view.state.connection, gone.view.state.reason], ["ended", { kind: "tab-closed" }]);
  assert.deepEqual(gone.events.map(({ trigger, outcome, error_code }) => [trigger, outcome, error_code]), [["resume", "failed", "tab_closed"]]);
  gone.view.dispose();

  const down = mount(() => Promise.reject(Object.assign(new Error("https://secret.test"), { code: "UNAVAILABLE" })));
  await down.view.connect();
  assert.deepEqual(down.events.map(({ outcome, failed_stage, error_code, fault }) => [outcome, failed_stage, error_code, fault]), [
    ["failed", "grant", "UNAVAILABLE", "platform"],
  ]);
});

test("reports a view that loaded ahead only once the user opens it", async () => {
  const { view, events, image } = mount(access, true);
  void view.connect();
  await showImage(image);
  assert.deepEqual(events, []);
  view.adopt();
  assert.deepEqual(events.map(({ scenario, preloaded, duration_ms }) => [scenario, preloaded, duration_ms]), [["view_open", true, 0]]);
});

test("closes the picture information once no picture is on its way", async () => {
  const { view, image, info } = mount(access);
  void view.connect();
  const socket = await showImage(image);
  view.toggleInfo();
  assert.equal(info.hidden, false);

  socket.onclose?.({ code: 4409 });
  assert.deepEqual([view.state.connection, info.hidden], ["paused", true]);
  view.toggleInfo();
  assert.equal(info.hidden, true);

  void view.connect();
  await settle();
  view.toggleInfo();
  assert.equal(info.hidden, false);
  FakeSocket.all.at(-1)!.say({ type: "closed" });
  assert.deepEqual([view.state.connection, info.hidden], ["ended", true]);
  view.toggleInfo();
  assert.equal(info.hidden, true);
});
