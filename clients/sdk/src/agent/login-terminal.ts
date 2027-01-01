import type { DokodSocketFactory } from "../transport/socket.js";
import { TerminalOpenError } from "../workspace/terminal.js";
import type { LoginTerminalPort } from "./login-terminal-contract.js";

const inputLimit = 16 * 1024;

export function createAgentLoginTerminal(
  createSocket: DokodSocketFactory,
  origin: string,
): LoginTerminalPort {
  return {
    connect(grant, size, callbacks) {
      const url = new URL(grant.websocketUrl);
      const expected = new URL(origin);
      expected.protocol = expected.protocol === "https:" ? "wss:" : "ws:";
      if (
        !["ws:", "wss:"].includes(url.protocol) ||
        url.origin !== expected.origin ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !grant.accessToken
      )
        throw new TerminalOpenError("invalid_address");

      const socket = createSocket(url.href);
      socket.binaryType = "arraybuffer";
      let closed = false;
      let token = grant.accessToken;
      let dimensions = size;
      const close = () => {
        if (closed) return;
        closed = true;
        token = "";
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
      };
      socket.onopen = () => {
        if (closed) return;
        socket.send(
          JSON.stringify({ type: "authenticate", token, ...dimensions }),
        );
        token = "";
        callbacks.open();
      };
      socket.onmessage = ({ data }) => {
        if (closed) return;
        if (!(data instanceof ArrayBuffer)) {
          close();
          callbacks.error();
          return;
        }
        callbacks.data(new Uint8Array(data));
      };
      socket.onerror = () => {
        if (closed) return;
        close();
        callbacks.error();
      };
      socket.onclose = ({ code }) => {
        if (closed) return;
        close();
        callbacks.close(code);
      };
      return {
        write(data) {
          if (closed || socket.readyState !== 1) return;
          for (let offset = 0; offset < data.byteLength; offset += inputLimit)
            socket.send(
              new Uint8Array(data.subarray(offset, offset + inputLimit)),
            );
        },
        resize(rows, cols) {
          dimensions = { rows, cols };
          if (!closed && socket.readyState === 1)
            socket.send(JSON.stringify(dimensions));
        },
        close,
      };
    },
  };
}
