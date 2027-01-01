import { request } from "node:http";
import { socketPath } from "./paths.ts";
import { ControlError, type ControlReply, type Route, type Routes } from "./control-contract.ts";

/** DokodDaemon is not answering on its socket: not installed, not running or turned off. */
export class DaemonUnavailableError extends Error {
  constructor() {
    super("DokodDaemon is not running. Check System Settings › General › Login Items.");
  }
}

/** Calls DokodDaemon's local control interface. Failures throw ControlError. */
export function callDaemon<R extends Route>(route: R, body?: Routes[R]["request"], signal?: AbortSignal,
  socket = socketPath()): Promise<Routes[R]["reply"]> {
  const [method, path] = route.split(" ");
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const call = request({ socketPath: socket, method, path, signal,
      headers: payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {} }, response => {
      const chunks: Buffer[] = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => {
        let reply: ControlReply<Routes[R]["reply"]>;
        try { reply = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
        catch { return reject(new Error("DokodDaemon returned an invalid reply")); }
        if (reply.code === "OK") resolve(reply.data);
        else reject(new ControlError(reply.code, reply.errmsg));
      });
    });
    call.on("error", error => {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      reject(["ENOENT", "ECONNREFUSED"].includes(code) ? new DaemonUnavailableError() : error);
    });
    call.end(payload);
  });
}
