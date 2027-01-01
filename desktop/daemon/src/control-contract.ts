import type { ComputerRoutes } from "./computer/control.ts";
import type { Session } from "@dokod/auth";
export type { Session };

// The local control contract of DokodDaemon: HTTP over its owner-private Unix
// socket. Desktop calls this interface directly. Replies use the
// {code, data, errmsg} envelope; callers branch on code, never on errmsg.

export type ControlCode = "OK" | "INVALID_ARGUMENT" | "FAILED_PRECONDITION" | "NOT_FOUND" |
  "INSTALL_FAILED" | "UNAUTHENTICATED" | "UNAVAILABLE" | "INTERNAL";

export type ControlReply<T> = { code: "OK"; data: T } | { code: Exclude<ControlCode, "OK">; errmsg: string };

export type Routes = ComputerRoutes & {
  "GET /status": { request: undefined; reply: { version: string; exiting: boolean; busy?: boolean } };
  /** Re-read the account after Desktop login while an existing daemon is still alive. */
  "POST /resume": { request: undefined; reply: void };
  /** Exit for an upgrade without changing the Computer preference. */
  "POST /exit": { request: undefined; reply: void };
};

export type Route = keyof Routes;
export type Handlers = {
  [R in Route]: (body: Routes[R]["request"], signal: AbortSignal) => Promise<Routes[R]["reply"]>;
};

export class ControlError extends Error {
  readonly code: Exclude<ControlCode, "OK">;
  constructor(code: Exclude<ControlCode, "OK">, message: string) {
    super(message);
    this.code = code;
  }
}
