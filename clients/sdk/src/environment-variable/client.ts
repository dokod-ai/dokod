import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";

/** The account's environment variable names, never values. */
export interface EnvironmentVariablesMetadata { names: string[]; }
/** syncStatus: applied (every running sandbox confirmed), deferred (none runs: each gets the values when it next starts) or failed. */
export interface EnvironmentVariablesSaveResult { syncStatus: string; }
export interface EnvironmentVariableRequest {
  id: string; threadId: string; runId: string;
  fields: { name: string; description: string }[];
  state: "pending" | "provided" | "dismissed" | "expired";
  expiresAtUnixMs: string; inputId: string; acceptedInputId: string; continuationError: string;
}
export interface EnvironmentVariableRequestSaveResult { request: EnvironmentVariableRequest; save: EnvironmentVariablesSaveResult; }

export function createEnvironmentVariableClient({ api }: DokodTransport<"environmentVariable">) {
  return {
    /** The account's variable names. Never starts a sandbox. */
    metadata: (signal: AbortSignal) => api.getAccountEnvironmentVariables<EnvironmentVariablesMetadata>(signal),
    /** Saves into the account's variables; running sandboxes get them at once, sleeping ones when they next start. */
    save: async (values: Record<string, string>, deleteNames: string[], signal: AbortSignal) =>
      parseSave(await api.updateAccountEnvironmentVariables<EnvironmentVariablesSaveResult>(signal, { body: { values, deleteNames } })),
    async requests(threadId: string, signal: AbortSignal): Promise<EnvironmentVariableRequest[]> {
      const value = await api.listEnvironmentVariableRequests(signal, { query: { threadId } });
      if (!Array.isArray(value?.requests)) throw invalidResponse();
      return value.requests.map(parseRequest);
    },
    async getRequest(id: string, signal: AbortSignal) {
      return parseRequest(await api.getEnvironmentVariableRequest(signal, { path: { id } }));
    },
    async saveRequest(id: string, values: Record<string, string>, signal: AbortSignal): Promise<EnvironmentVariableRequestSaveResult> {
      const result = await api.saveEnvironmentVariableRequest(signal, { path: { id }, body: { values } });
      return { request: parseRequest(result?.request), save: parseSave(result?.save) };
    },
    /** Continues the requesting Thread; a source Run that can no longer continue records continuationError FAILED_PRECONDITION. */
    async continueRequest(id: string, signal: AbortSignal) {
      return parseRequest(await api.continueEnvironmentVariableRequest(signal, { path: { id }, body: {} }));
    },
    async dismissRequest(id: string, signal: AbortSignal) {
      return parseRequest(await api.dismissEnvironmentVariableRequest(signal, { path: { id }, body: {} }));
    },
  };
}
export type EnvironmentVariableClient = ReturnType<typeof createEnvironmentVariableClient>;

function invalidResponse(): DokodClientError { return new DokodClientError("Invalid environment variable response", 200, "INVALID_RESPONSE", true); }
function parseRequest(value: unknown): EnvironmentVariableRequest {
  const v = value as EnvironmentVariableRequest | undefined;
  if (!v || [v.id, v.threadId, v.runId, v.expiresAtUnixMs, v.inputId, v.acceptedInputId, v.continuationError].some(s => typeof s !== "string") || !["pending", "provided", "dismissed", "expired"].includes(v.state) || !Array.isArray(v.fields) || v.fields.some(f => typeof f?.name !== "string" || typeof f.description !== "string")) throw invalidResponse();
  return { id: v.id, threadId: v.threadId, runId: v.runId, fields: v.fields.map(f => ({ name: f.name, description: f.description })), state: v.state, expiresAtUnixMs: v.expiresAtUnixMs, inputId: v.inputId, acceptedInputId: v.acceptedInputId, continuationError: v.continuationError };
}
function parseSave(value: unknown): EnvironmentVariablesSaveResult {
  const v = value as EnvironmentVariablesSaveResult | undefined;
  if (!v || typeof v.syncStatus !== "string") throw invalidResponse();
  return { syncStatus: v.syncStatus };
}
