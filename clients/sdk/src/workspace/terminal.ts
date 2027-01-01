import type { DokodSocketFactory } from "../transport/socket.js";
import type {
  TerminalCloseReason,
  TerminalEnd,
  TerminalStream,
  TerminalTransport,
} from "./terminal-contract.js";

/** Matches the relay's per-message limit (TerminalInputLimit). */
const inputLimit = 16 * 1024;

const invalidMessageCode = 4004;

/** Close codes of dokod's terminal relay. */
const closeReasons: ReadonlyMap<number, TerminalCloseReason> = new Map([
  [1000, "ended"],
  [1008, "unauthorized"],
  [4003, "unavailable"],
  [invalidMessageCode, "invalid_message"],
]);

/** A terminal that did not open. Hosts choose their words from `reason`; `message` is for developers. */
export class TerminalOpenError extends Error {
  constructor(readonly reason: TerminalCloseReason) {
    super(`Terminal did not open: ${reason}`);
    this.name = "TerminalOpenError";
  }
}

/**
 * dokod's terminal relay: the first frame authenticates with the grant and the
 * size, `ready` confirms the sandbox shell, then binary frames carry terminal
 * bytes. A final `exit` frame reports the shell's status.
 */
export function createTerminalTransport(
  createSocket: DokodSocketFactory,
  origin: string,
): TerminalTransport {
  return {
    open(access, size, onData, signal) {
      if (signal.aborted) return Promise.reject(abortError(signal));
      const url = new URL(access.url);
      const expected = new URL(origin);
      expected.protocol = expected.protocol === "https:" ? "wss:" : "ws:";
      if (
        url.origin !== expected.origin ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        return Promise.reject(new TerminalOpenError("invalid_address"));
      }
      const socket = createSocket(url.href);
      socket.binaryType = "arraybuffer";
      return new Promise<TerminalStream>((resolve, reject) => {
        let ready = false;
        let exitCode: number | null = null;
        let closedHere = false;
        let settle: (end: TerminalEnd) => void = () => undefined;
        const ended = new Promise<TerminalEnd>((done) => {
          settle = done;
        });
        const abort = () => {
          socket.close();
          reject(abortError(signal));
        };
        if (signal.aborted) {
          abort();
          return;
        }
        signal.addEventListener("abort", abort, { once: true });
        const stream: TerminalStream = {
          ended,
          write(bytes) {
            if (socket.readyState !== 1) return;
            for (
              let offset = 0;
              offset < bytes.byteLength;
              offset += inputLimit
            ) {
              socket.send(bytes.slice(offset, offset + inputLimit));
            }
          },
          resize({ cols, rows }) {
            if (socket.readyState === 1)
              socket.send(JSON.stringify({ cols, rows }));
          },
          close() {
            closedHere = true;
            socket.close();
          },
        };
        socket.addEventListener("open", () => {
          socket.send(
            JSON.stringify({
              type: "authenticate",
              token: access.token,
              cols: size.cols,
              rows: size.rows,
              ...(size.directory ? { directory: size.directory } : {}),
            }),
          );
        });
        socket.addEventListener("message", (event) => {
          if (typeof event.data !== "string") {
            if (ready) onData(new Uint8Array(event.data as ArrayBuffer));
            return;
          }
          const frame = parse(event.data);
          if (!ready && frame.type === "ready") {
            ready = true;
            signal.removeEventListener("abort", abort);
            resolve(stream);
            return;
          }
          if (ready && frame.type === "exit" && Number.isInteger(frame.code)) {
            exitCode = frame.code as number;
            return;
          }
          socket.close(invalidMessageCode);
        });
        // Browsers always follow `error` with `close`, which carries the code.
        socket.addEventListener("close", (event) => {
          if (!ready) {
            signal.removeEventListener("abort", abort);
            reject(new TerminalOpenError(closeReason(event.code)));
            return;
          }
          if (exitCode !== null) settle({ kind: "exit", code: exitCode });
          else
            settle({
              kind: "closed",
              reason: closedHere ? "canceled" : closeReason(event.code),
            });
        });
      });
    },
  };
}

function parse(data: string): { type?: unknown; code?: unknown } {
  try {
    const value = JSON.parse(data) as unknown;
    return typeof value === "object" && value !== null ? value : {};
  } catch {
    return {};
  }
}

function closeReason(code: number): TerminalCloseReason {
  return closeReasons.get(code) ?? "disconnected";
}

function abortError(signal: AbortSignal): TerminalOpenError {
  const reason: unknown = signal.reason;
  const name =
    typeof reason === "object" && reason !== null
      ? (reason as { name?: unknown }).name
      : undefined;
  return new TerminalOpenError(name === "TimeoutError" ? "timeout" : "canceled");
}
