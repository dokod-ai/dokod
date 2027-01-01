import { createAgentLoginTerminal } from "@dokod/sdk";
import type { LoginTerminalPort } from "../../ports/loginTerminal";
export function createWebAgentLoginTerminal(
  createSocket: (url: string) => WebSocket = (url) => new WebSocket(url),
  origin = globalThis.location.origin,
): LoginTerminalPort {
  return createAgentLoginTerminal(createSocket, origin);
}
