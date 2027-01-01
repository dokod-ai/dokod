import { createTransport, type DokodClientOptions } from "../transport/client.js";
import { bindGetAccount } from "../transport/http.generated.js";
import type { Account } from "./models.js";

export { DokodClientError, DokodServerError } from "../transport/errors.js";

/** Keep standalone sign-in independent of the full client and its upload and realtime dependencies. */
export function getSessionAccount(options: DokodClientOptions, signal: AbortSignal) {
  const { service } = createTransport(options);
  return service(bindGetAccount).api<Account>(signal);
}
