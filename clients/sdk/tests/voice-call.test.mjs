import assert from "node:assert/strict";
import { test } from "node:test";
import { createVoiceCallTransport } from "@dokod/sdk";

function dial({ call = { threadId: "main" }, origin = "https://dokod.test" } = {}) {
  const listeners = new Map();
  const socket = {
    readyState: 0,
    sent: [],
    closed: 0,
    send(data) { this.sent.push(typeof data === "string" ? JSON.parse(data) : data); },
    close() { this.closed += 1; },
    addEventListener(name, listener) { listeners.set(name, listener); },
  };
  const events = [];
  const closed = [];
  let url;
  const stream = createVoiceCallTransport((href) => { url = href; return socket; }, origin)
    .open(call, (event) => events.push(event), (code) => closed.push(code));
  return {
    socket, stream, events, closed, url,
    open() { socket.readyState = 1; listeners.get("open")(); },
    receive(data) { listeners.get("message")({ data: data instanceof ArrayBuffer || typeof data === "string" ? data : JSON.stringify(data) }); },
    drop(code) { socket.readyState = 3; listeners.get("close")({ code }); },
  };
}

test("names the Thread first and sends nothing before that", () => {
  const { socket, stream, url, open } = dial();
  assert.equal(url, "wss://dokod.test/v1/assistant/voice/stream");
  assert.equal(socket.binaryType, "arraybuffer");
  stream.send(new ArrayBuffer(640));
  stream.control("mute");
  open();
  assert.deepEqual(socket.sent, [{ type: "start", thread_id: "main" }]);

  const again = dial({ call: { threadId: "main", voice: "tim", resumed: true }, origin: "http://localhost:3000" });
  again.open();
  assert.equal(again.url, "ws://localhost:3000/v1/assistant/voice/stream");
  assert.deepEqual(again.socket.sent, [{ type: "start", thread_id: "main", voice: "tim", resumed: true }]);
});

test("cuts audio into messages the server takes", () => {
  const { socket, stream, open } = dial();
  open();
  stream.send(new ArrayBuffer(1601));
  assert.deepEqual(socket.sent.slice(1).map(({ byteLength }) => byteLength), [640, 640, 320]);
});

test("a hang-up says so, and is not reported as a broken stream", () => {
  const { socket, stream, events, closed, open, receive, drop } = dial();
  open();
  stream.close();
  stream.close();
  stream.send(new ArrayBuffer(640));
  receive({ type: "ready" });
  drop(1000);
  assert.deepEqual(socket.sent.slice(1), [{ type: "close" }]);
  assert.equal(socket.closed, 1);
  assert.deepEqual([events, closed], [[], []]);

  const broken = dial();
  broken.open();
  broken.drop(1006);
  assert.deepEqual(broken.closed, [1006]);
});

test("reads what the server says and leaves out what it does not know", () => {
  const { events, open, receive } = dial();
  open();
  const pcm = new ArrayBuffer(4);
  const interaction = {
    id: "ask", runId: "run", threadId: "voice",
    form: { kind: "INTERACTION_KIND_APPROVAL", title: "Merge?", options: [{ optionId: "allow", label: "Allow" }, { optionId: "deny" }, { label: "?" }] },
  };
  for (const message of [
    { type: "ready", conversation_id: "main" },
    pcm,
    "not json",
    "null",
    { type: "response.created" },
    { type: "transcript", text: "Hi", pending_main: 1 },
    { type: "main.settled" },
    { type: "main.approval", text: "Merge?", approval: interaction, pending_main: 1 },
    { type: "main.approval", text: "Merge?", approval: { ...interaction, form: {} } },
    { type: "error", code: "NOT_FOUND" },
  ]) receive(message);
  assert.deepEqual(events, [
    { type: "ready" },
    { type: "audio", pcm },
    { type: "transcript", text: "Hi", pending: 1 },
    { type: "main.settled", pending: 0 },
    {
      type: "main.approval", text: "Merge?",
      approval: {
        id: "ask", runId: "run", threadId: "voice", title: "Merge?",
        options: [{ optionId: "allow", label: "Allow" }, { optionId: "deny", label: "deny" }],
      },
    },
    { type: "main.approval", text: "Merge?" },
    { type: "error", code: "NOT_FOUND" },
  ]);
});
