import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { connect, createServer as createTcpServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream";
import test, { type TestContext } from "node:test";
import { setDefaultCACertificates } from "node:tls";

import { RELAY_TOKEN, startRelay } from "./relay.fixture.ts";
import { dialTunnel, isTunnelUrl } from "./tunnel.ts";

async function listen(t: TestContext, server: Server): Promise<number> {
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => { sockets.add(socket); socket.on("error", () => {}); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); for (const socket of sockets) socket.destroy(); });
  return (server.address() as AddressInfo).port;
}

/** What the user's network has: a proxy that can refuse. */
async function network(t: TestContext) {
  const state = { status: 200, asked: [] as string[] };
  const server = createServer((_request, response) => response.writeHead(400).end());
  server.on("connect", (request, socket: Socket) => {
    state.asked.push(request.url!);
    if (state.status !== 200) return void socket.end(`HTTP/1.1 ${state.status} No\r\nContent-Length: 0\r\n\r\n`);
    const remote = connect(Number(request.url!.split(":")[1]), "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      pipeline(socket, remote, socket, () => {});
    });
    remote.on("error", () => socket.destroy());
    socket.once("close", () => remote.destroy());
  });
  return { state, port: await listen(t, server) };
}

test("reaches the tunnel the way the user's system would, and checks its certificate", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dokod-tunnel-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const [keyFile, certFile] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", keyFile, "-out", certFile], { stdio: "ignore" });
  const tls = { key: readFileSync(keyFile), cert: readFileSync(certFile, "utf8") };
  setDefaultCACertificates([tls.cert]);
  const echo = await listen(t, createTcpServer((socket) => socket.pipe(socket)));
  const relay = await startRelay(tls);
  t.after(relay.stop);
  const proxy = await network(t);
  const dial = (ways: string, { host = "localhost", token = RELAY_TOKEN, signal = AbortSignal.timeout(5_000) } = {}) =>
    dialTunnel({ url: `wss://${host}:${relay.port}/relay`, token }, echo, async (url) => {
      assert.equal(url, `https://${host}:${relay.port}/`);
      return ways;
    }, signal);
  const says = async (stream: Awaited<ReturnType<typeof dial>>) => {
    stream.write("ping");
    assert.equal(String((await once(stream, "data"))[0]), "ping");
  };

  const direct = await dial("DIRECT");
  await says(direct);
  direct.destroy();
  assert.deepEqual(proxy.state.asked, []);

  // The time to connect is limited, and not that of the connection.
  const limit = new AbortController();
  const proxied = await dial(`PROXY 127.0.0.1:${proxy.port}; DIRECT`, { signal: limit.signal });
  assert.deepEqual(proxy.state.asked, [`localhost:${relay.port}`]);
  limit.abort();
  await says(proxied);
  proxied.destroy();

  proxy.state.status = 407;
  await assert.rejects(dial(`PROXY 127.0.0.1:${proxy.port}`), /answered 407/u);
  await says(await dial(`PROXY 127.0.0.1:${proxy.port}; DIRECT`));
  await assert.rejects(dial("SOCKS5 127.0.0.1:1"), /no way/u);
  await assert.rejects(dial("DIRECT", { token: "other" }), /403/u);
  await assert.rejects(dial("DIRECT", { host: "127.0.0.1" }), /altnames|IP/u);
  proxy.state.status = 200;
  await assert.rejects(dial(`PROXY 127.0.0.1:${proxy.port}`, { host: "127.0.0.1" }), /altnames|IP/u);
});

test("gives up when the tunnel does not answer in time", async (t) => {
  const port = await listen(t, createTcpServer());
  await assert.rejects(dialTunnel({ url: `ws://127.0.0.1:${port}/relay`, token: "t" }, 1, async () => "DIRECT", AbortSignal.timeout(50)));
  await assert.rejects(dialTunnel({ url: `ws://127.0.0.1:1/relay`, token: "t" }, 1, async () => `PROXY 127.0.0.1:${port}; DIRECT`, AbortSignal.timeout(50)));
});

test("sends the token to a tunnel only", () => {
  assert.ok(isTunnelUrl("wss://t.dokod.dev/relay"));
  assert.ok(isTunnelUrl("ws://127.0.0.1:9/relay"));
  for (const url of ["", "ws://t.dokod.dev/relay", "https://t.dokod.dev/relay", "wss://t.dokod.dev/", "wss://t.dokod.dev/relay?port=1", "wss://a:b@t.dokod.dev/relay"]) assert.equal(isTunnelUrl(url), false, url);
});
