/** The end of dokod's tunnel, for tests: takes one TCP connection to this Mac per WebSocket. */

import { createServer, type Server } from "node:http";
import { createServer as createSecureServer, type ServerOptions } from "node:https";
import { connect, type AddressInfo } from "node:net";
import { once } from "node:events";
import { pipeline } from "node:stream";
import { createWebSocketStream, WebSocketServer } from "ws";

export const RELAY_TOKEN = "relay-token";

export async function startRelay(tls?: ServerOptions): Promise<{ readonly port: number; readonly seen: string[]; readonly stop: () => void }> {
  const seen: string[] = [];
  const server: Server = tls ? createSecureServer(tls) : createServer();
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    seen.push(request.url!);
    const port = new URL(request.url!, "http://relay").searchParams.get("port");
    if (request.headers.authorization !== `Bearer ${RELAY_TOKEN}`) return void socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    sockets.handleUpgrade(request, socket, head, (client) => {
      const remote = connect(Number(port), "127.0.0.1");
      const stream = createWebSocketStream(client);
      pipeline(stream, remote, stream, () => client.terminate());
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const stop = () => {
    for (const client of sockets.clients) client.terminate();
    server.close();
    server.closeAllConnections();
  };
  return { port: (server.address() as AddressInfo).port, seen, stop };
}
