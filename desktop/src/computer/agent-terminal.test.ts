import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { MessageChannel } from "node:worker_threads";
import { WebSocketServer, type WebSocket } from "ws";
import { attachTerminal } from "./agent-terminal.ts";

test("attach only to the VM login terminal, relay bytes, resize and disconnect", { timeout: 5000 }, async t => {
  const dir = await mkdtemp("/tmp/dokod-terminal-");
  const http = createServer();
  const server = new WebSocketServer({ server: http, path: "/_internal/account/terminal" });
  const { port1, port2 } = new MessageChannel();
  t.after(async () => {
    port1.close();
    for (const socket of server.clients) socket.terminate();
    server.close();
    http.close();
    await rm(dir, { recursive: true, force: true });
  });
  http.listen(dir + "/agent");
  await once(http, "listening");
  const open = once(port1, "message");
  const incoming = once(server, "connection");
  // Use a paired Node port in place of Electron's MessagePortMain.
  const port = {
    start: () => port2.start(),
    close: () => port2.close(),
    once: port2.once.bind(port2),
    postMessage: port2.postMessage.bind(port2),
    on: (_: string, cb: (event: { data: unknown }) => void) => port2.on("message", data => cb({ data })),
  };
  attachTerminal(port as unknown as Electron.MessagePortMain, {
    computerId: "mac", loginId: "login", agentKey: "claude-code", adapterDigest: "digest", rows: 24, cols: 80,
  }, dir + "/agent");
  const [socket] = await incoming as [WebSocket];
  const first = once(socket, "message");
  assert.deepEqual(await open, ["open"]);
  assert.deepEqual(JSON.parse(String((await first)[0])), {
    login_id: "login", agent_key: "claude-code", adapter_digest: "digest", rows: 24, cols: 80,
  });
  const input = once(socket, "message");
  port1.postMessage(new Uint8Array([0, 255]));
  assert.deepEqual(await input, [Buffer.from([0, 255]), true]);
  const size = once(socket, "message");
  port1.postMessage({ rows: 33, cols: 99 });
  assert.deepEqual(JSON.parse(String((await size)[0])), { rows: 33, cols: 99 });
  const output = once(port1, "message");
  socket.send(Buffer.from([1, 2]));
  assert.deepEqual(await output, [new Uint8Array([1, 2])]);
  const closed = once(socket, "close");
  port1.close();
  await closed;
});
