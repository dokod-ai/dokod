import { createFeishuRegistrationsClient } from "./feishu-registrations.js";
import { DokodClientError } from "../transport/errors.js";
import type { DokodTransport } from "../transport/client.js";

export type FeishuResourceGrantStatus = "unauthorized" | "connected" | "expired";
export type FeishuResourceFlowStatus = "" | "pending" | "denied" | "expired" | "wrong_user";

export interface FeishuResourceAuthorization {
  readonly connectionId: string;
  readonly status: FeishuResourceGrantStatus;
  readonly flowStatus: FeishuResourceFlowStatus;
  readonly verificationUri: string;
  readonly expiresAt: string;
  readonly intervalSeconds: number;
  readonly scopes: readonly string[];
  readonly tenantScopes: readonly string[];
  readonly missingScopes: readonly string[];
  readonly actionUrl: string;
}

function decode(value: unknown, write = false): FeishuResourceAuthorization {
  const invalid = (): never => { throw new DokodClientError("Invalid Feishu authorization response", 200, "INVALID_RESPONSE", write); };
  const row = value as Record<string, unknown>;
  if (typeof row.connectionId !== "string" || !row.connectionId || typeof row.status !== "string" ||
    !["unauthorized", "connected", "expired"].includes(row.status) ||
    typeof row.flowStatus !== "string" || !["", "pending", "denied", "expired", "wrong_user"].includes(row.flowStatus) ||
    typeof row.verificationUri !== "string" || typeof row.expiresAt !== "string" || typeof row.actionUrl !== "string" ||
    !Number.isInteger(row.intervalSeconds) || [row.scopes,row.tenantScopes,row.missingScopes].some(scopes => !Array.isArray(scopes) || scopes.some(scope => typeof scope !== "string"))) return invalid();
  for (const candidate of [row.verificationUri, row.actionUrl]) {
    if (!candidate) continue;
    let url: URL;
    try { url = new URL(candidate); } catch { return invalid(); }
    if (url.protocol !== "https:" || url.username || url.password || !["accounts.feishu.cn", "accounts.larksuite.com", "accounts.larkoffice.com", "open.feishu.cn", "open.larksuite.com"].includes(url.hostname)) return invalid();
  }
  if (row.flowStatus === "pending" && (!row.verificationUri || !Number.isFinite(Date.parse(row.expiresAt)) || Number(row.intervalSeconds) < 1 || Number(row.intervalSeconds) > 300)) return invalid();
  return row as unknown as FeishuResourceAuthorization;
}

/** Reuses an existing channel connection; these operations never activate a Cloud Computer. */
export function createFeishuClient(transport: DokodTransport<"channel">) {
  const { api } = transport;
  return {
    registrations: createFeishuRegistrationsClient(transport),
    authorization: (id: string, signal: AbortSignal) =>
      api.getFeishuResourceAuthorization(signal, { path: { connectionId: id } }).then(value => decode(value, false)),
    start: (id: string, signal: AbortSignal, additionalScopes: readonly string[] = []) =>
      api
        .startFeishuResourceAuthorization(signal, {
          path: { connectionId: id },
          body: additionalScopes.length ? { additionalScopes } : {},
        })
        .then(value => decode(value, true)),
    poll: (id: string, signal: AbortSignal) =>
      api.pollFeishuResourceAuthorization(signal, { path: { connectionId: id }, body: {} }).then(value => decode(value, true)),
  };
}
export type FeishuClient = ReturnType<typeof createFeishuClient>;
