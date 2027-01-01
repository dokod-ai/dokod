import { DokodClientError } from "../transport/errors.js";
import type { DokodTransport } from "../transport/client.js";

export type FeishuRegistrationBrand = "feishu" | "lark";
export type FeishuRegistrationStatus = "pending" | "done" | "denied" | "expired" | "failed";
export interface FeishuRegistrationConnection {
  readonly id: string;
  readonly displayName: string;
}
export interface FeishuRegistration {
  readonly id: string;
  readonly status: FeishuRegistrationStatus;
  readonly verificationUri: string;
  readonly intervalSeconds: number;
  readonly expiresAt: string;
  readonly connection: FeishuRegistrationConnection | null;
  readonly lastError: string;
}
/** Public authorization links must never execute a browser script or carry credentials. */
function safeVerificationUri(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const string = (value: Record<string, unknown>, key: string): string =>
  typeof value[key] === "string" ? value[key] : "";
const statuses: readonly string[] = ["pending", "done", "denied", "expired", "failed"];

function decode(value: unknown): FeishuRegistration {
  const invalid = () => new DokodClientError("Invalid registration response", 200, "INVALID_RESPONSE");
  if (!record(value) || !string(value, "id") || !statuses.includes(string(value, "status"))) throw invalid();
  const status = string(value, "status") as FeishuRegistrationStatus;
  const verificationUri = string(value, "verificationUri"),
    expiresAt = string(value, "expiresAt");
  const intervalSeconds = typeof value.intervalSeconds === "number" ? value.intervalSeconds : 0;
  if (
    status === "pending" &&
    (!safeVerificationUri(verificationUri) ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      !Number.isInteger(intervalSeconds) ||
      intervalSeconds < 1 ||
      intervalSeconds > 2147483647)
  )
    throw invalid();
  const connection =
    record(value.connection) && string(value.connection, "connectionId")
      ? { id: string(value.connection, "connectionId"), displayName: string(value.connection, "displayName") }
      : null;
  if (status === "done" && !connection) throw invalid();
  return {
    id: string(value, "id"),
    status,
    verificationUri,
    intervalSeconds,
    expiresAt,
    connection,
    lastError: string(value, "lastError"),
  };
}

export function createFeishuRegistrationsClient({ api }: DokodTransport<"channel">) {
  return {
    start: async (brand: FeishuRegistrationBrand, signal: AbortSignal) =>
      decode(await api.startFeishuRegistration(signal, { body: { brand } })),
    get: async (id: string, signal: AbortSignal) =>
      decode(await api.getFeishuRegistration(signal, { path: { id } })),
  };
}
