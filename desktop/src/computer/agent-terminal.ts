import type { MessagePortMain } from "electron";
import WebSocket from "ws";

export interface TerminalRequest {
  computerId: string;
  agentKey: string;
  adapterDigest: string;
  loginId: string;
  rows: number;
  cols: number;
}

// The page attaches to an existing VM login. It never selects a socket,
// supplies a command, or receives the Agent service control key.
export function attachTerminal(port: MessagePortMain, request: TerminalRequest, socket: string) {
  const ws = new WebSocket(`ws+unix:${socket}:/_internal/account/terminal`);
  ws.binaryType = "arraybuffer";
  port.once("close", () => ws.close());
  port.on("message", ({ data }) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (data instanceof Uint8Array) {
      for (let i = 0; i < data.length; i += 16384) ws.send(data.subarray(i, i + 16384));
    } else {
      ws.send(JSON.stringify({ rows: data.rows, cols: data.cols }));
    }
  });
  ws.on("open", () => {
    ws.send(JSON.stringify({
      agent_key: request.agentKey, adapter_digest: request.adapterDigest,
      login_id: request.loginId, rows: request.rows, cols: request.cols,
    }));
    port.postMessage("open");
    port.start();
  });
  ws.on("message", bytes => port.postMessage(new Uint8Array(bytes as ArrayBuffer)));
  ws.on("error", () => ws.terminate());
  ws.on("close", code => {
    port.postMessage(code);
    port.close();
  });
}
