import { createTerminalTransport } from "@dokod/sdk";
import type { TerminalTransport } from "../../ports/terminalTransport";
export function createWebTerminalTransport(
  createSocket: (url: string) => WebSocket = (url) => new WebSocket(url),
  origin = globalThis.location.origin,
): TerminalTransport {
  return createTerminalTransport(createSocket, origin);
}
