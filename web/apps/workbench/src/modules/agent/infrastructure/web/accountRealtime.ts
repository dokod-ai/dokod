import { AgentRealtime } from "@dokod/sdk";
import { createWsClient } from "@dokod/ws-client";
import type { DokodPort, RealtimePort } from "../../ports/dokodPort";

// Detect half-open WebSocket connections within ~35s instead of the 3–9 min
// ws-client default, while keeping idle ping traffic lightweight.
const ACCOUNT_REALTIME_HEARTBEAT = {
  intervalMs: 25_000,
  timeoutMs: 10_000,
} as const;

// tsh-websocket expires the device route lease at 3 * heartbeatIntervalMs (75s).
// Flag a delivery gap strictly before that boundary so a late pong reviving the
// route never erases the silence window during which pushes could be skipped.
const ACCOUNT_REALTIME_DELIVERY_GAP_MS = 60_000;

/** Account scope owns lifetime; Web supplies its client identity and authorized socket. */
export class AccountRealtime extends AgentRealtime implements RealtimePort {
  constructor(port: Pick<DokodPort, "endpoint">, accountId: string) {
    super(
      port,
      accountId,
      `web-tab:${crypto.randomUUID()}`,
      (url) =>
        createWsClient({
          url,
          heartbeat: ACCOUNT_REALTIME_HEARTBEAT,
          webSocketFactory: (input) => {
            const socket = new globalThis.WebSocket(input.url);
            socket.addEventListener("message", () => {
              this.noteConnectionActivity();
            });
            return socket;
          },
        }),
      { deliveryGapAfterMs: ACCOUNT_REALTIME_DELIVERY_GAP_MS },
    );
  }
}
