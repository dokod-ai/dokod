import { DokodClientError, DokodServerError, unconfirmedCode, type DokodErrorReason } from "./errors.js";

/**
 * Deadline for an ordinary dokod JSON call: just above the Server's own 150 s
 * request limit, so the Server answers first whenever it can.
 */
export const dokodRequestTimeoutMs = 170_000;

/**
 * Reason of a request that hit its deadline. The Server may still have
 * completed it: the result is unconfirmed and the request may be retried.
 */
export const requestTimeoutReason = "REQUEST_TIMEOUT";

export interface DokodRequestOptions {
  /** Ends the request with {@link requestTimeoutReason}; none when omitted. */
  timeoutMs?: number;
  /** Extra request headers, e.g. a node credential. */
  headers?: Record<string, string>;
  redirect?: RequestRedirect;
  /** A query may use POST for its body while leaving server state unchanged. */
  readOnly?: boolean;
  /** Lets a small request finish after the page that sent it is gone. */
  keepalive?: boolean;
}

export interface DokodRequestObservation {
  readonly method: string;
  readonly template: string;
  readonly durationMs: number;
  readonly status: number;
  readonly outcome: "ok" | "error" | "aborted";
  readonly errorSource?: "client" | "server";
  readonly errorCode?: string;
  readonly isWrite: boolean;
  readonly uncertain: boolean;
}

export type DokodRequestObserver = (observation: DokodRequestObservation) => void;

function monotonicNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/**
 * `defaults.timeoutMs` applies to every request of this client; a request can
 * pass its own, shorter or longer. The caller's signal still aborts it.
 */
export function createDokodRequest(
  fetcher: (path: string, init: RequestInit) => Promise<Response>,
  defaults: DokodRequestOptions = {},
) {
  return async function request<T>(
    path: string,
    signal: AbortSignal,
    method = "GET",
    body?: unknown,
    options: DokodRequestOptions = {},
    meta?: { onStatus?: (status: number) => void; onHostAbort?: () => void },
  ): Promise<T> {
    let json: string | undefined;
    if (body !== undefined) {
      try {
        json = JSON.stringify(body);
      } catch {
        // Local serialization failed; no request was sent.
      }
      if (json === undefined)
        throw new DokodClientError("Request body cannot be encoded as JSON", 0, "INVALID_INPUT");
    }
    const write = method !== "GET" && !options.readOnly;
    const timeoutMs = options.timeoutMs ?? defaults.timeoutMs;
    const deadline = new AbortController();
    const timer =
      timeoutMs === undefined
        ? null
        : setTimeout(() => deadline.abort(), timeoutMs);
    const combined = timer ? AbortSignal.any([signal, deadline.signal]) : signal;
    const timedOut = () =>
      !signal.aborted && deadline.signal.aborted
        ? new DokodClientError(
            "Request timed out",
            0,
            requestTimeoutReason,
            write,
          )
        : null;
    try {
      let response: Response;
      try {
        response = await fetcher(path, {
          method,
          ...(options.redirect ? { redirect: options.redirect } : {}),
          ...(options.keepalive ? { keepalive: true } : {}),
          credentials: "same-origin",
          cache: "no-store",
          signal: combined,
          ...(body === undefined && !options.headers
            ? {}
            : {
                headers: {
                  ...options.headers,
                  ...(body === undefined ? {} : { "Content-Type": "application/json" }),
                },
              }),
          ...(json === undefined ? {} : { body: json }),
        });
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        const timeout = timedOut();
        if (timeout) throw timeout;
        if (error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError") {
          meta?.onHostAbort?.();
        }
        throw new DokodClientError(
          error instanceof Error ? error.message : "Network connection interrupted",
          0,
          "NETWORK_UNCONFIRMED",
          write,
        );
      }
      const value: unknown = await response.json().catch((error: unknown) => {
        signal.throwIfAborted();
        const timeout = timedOut();
        if (timeout) throw timeout;
        if (error instanceof SyntaxError) return null;
        if (error && typeof error === "object" && (error as { name?: unknown }).name === "AbortError") {
          meta?.onHostAbort?.();
        }
        throw new DokodClientError("Network connection interrupted", response.status, "NETWORK_UNCONFIRMED", write);
      });
      signal.throwIfAborted();
      const late = timedOut();
      if (late) throw late;
      const wire = value as { code?: unknown; errmsg?: unknown; data?: unknown } | null;
      if (!wire || typeof wire !== "object" || typeof wire.code !== "string" || !wire.code || typeof wire.errmsg !== "string" || !("data" in wire))
        throw new DokodClientError(
          response.ok ? "Response is not a dokod envelope" : `Request failed with HTTP ${response.status}`,
          response.status,
          "INVALID_RESPONSE",
          write,
        );
      if (wire.code !== "OK")
        throw new DokodServerError(
          wire.errmsg.trim() || "Request failed",
          response.status,
          wire.code as DokodErrorReason,
          write && unconfirmedCode(wire.code),
          wire.data ?? null,
        );
      meta?.onStatus?.(response.status);
      return wire.data as T;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

type QueryValue = string | number | boolean;

interface OperationInput {
  path?: Record<string, string | number>;
  query?: Record<string, QueryValue | readonly QueryValue[] | undefined>;
  body?: unknown;
}

// A domain model can narrow wire fields, but every top-level field must exist on
// the RPC response. Callers of an empty response can keep their Promise<void> API.
type OperationResult<Data, Result> =
  | (Data & Record<Exclude<keyof Result, keyof Data>, never>)
  | (Data extends Record<string, never> ? void : never);

type Operation<Input, Data extends object> = <Result extends OperationResult<Data, Result> = Data>(
  signal: AbortSignal,
  ...options: {} extends Input ? [options?: Input & DokodRequestOptions] : [options: Input & DokodRequestOptions]
) => Promise<Result>;

/** Each generated RPC binds its method, template, parameters and successful data type together. */
export type BindOperation = <Input extends OperationInput, Data extends object>(
  method: string, template: string,
) => Operation<Input, Data>;

export function bindOperations(
  request: ReturnType<typeof createDokodRequest>,
  defaults?: DokodRequestOptions,
  onRequest?: DokodRequestObserver,
): BindOperation {
  const emit = (observation: DokodRequestObservation) => {
    if (!onRequest) return;
    try {
      onRequest(observation);
    } catch {
      // Never let a host observer break an SDK request.
    }
  };
  return (method, template) => async <Result>(signal: AbortSignal, input?: OperationInput & DokodRequestOptions) => {
    const upperMethod = method.toUpperCase();
    const isWrite = upperMethod !== "GET" && !(input?.readOnly ?? defaults?.readOnly);
    const startedAt = onRequest ? monotonicNow() : 0;
    let observedStatus = 200;
    let hostAborted = false;
    try {
      const path = template.replace(/\{([^}]+)\}/g, (_, key: string) => {
        const value = input?.path?.[key];
        if (value === undefined) throw new DokodClientError("Missing path parameter " + key, 0, "INVALID_INPUT");
        return encodeURIComponent(String(value));
      });
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(input?.query ?? {})) {
        if (value === undefined) continue;
        for (const item of Array.isArray(value) ? value : [value]) query.append(key, String(item));
      }
      const headers = defaults?.headers || input?.headers ? { ...defaults?.headers, ...input?.headers } : undefined;
      const options: DokodRequestOptions = {
        timeoutMs: input?.timeoutMs ?? defaults?.timeoutMs,
        ...(headers ? { headers } : {}),
        redirect: input?.redirect ?? defaults?.redirect,
        readOnly: input?.readOnly ?? defaults?.readOnly,
        keepalive: input?.keepalive,
      };
      const data = await request<Result | null>(
        query.size ? path + "?" + query : path,
        signal,
        method,
        input?.body,
        options,
        onRequest
          ? {
              onStatus: (status) => { observedStatus = status; },
              onHostAbort: () => { hostAborted = true; },
            }
          : undefined,
      );
      if (!data || typeof data !== "object" || Array.isArray(data))
        throw new DokodClientError("Response data is not an object", observedStatus, "INVALID_RESPONSE", isWrite);
      if (onRequest) {
        emit({
          method: upperMethod,
          template,
          durationMs: Math.max(0, Math.round(monotonicNow() - startedAt)),
          status: observedStatus,
          outcome: "ok",
          isWrite,
          uncertain: false,
        });
      }
      return data;
    } catch (error) {
      if (onRequest) {
        const durationMs = Math.max(0, Math.round(monotonicNow() - startedAt));
        if (signal.aborted || hostAborted) {
          emit({
            method: upperMethod,
            template,
            durationMs,
            status: 0,
            outcome: "aborted",
            isWrite,
            uncertain: false,
          });
        } else if (error instanceof DokodServerError) {
          emit({
            method: upperMethod,
            template,
            durationMs,
            status: error.status,
            outcome: "error",
            errorSource: "server",
            errorCode: error.reason,
            isWrite,
            uncertain: error.uncertain,
          });
        } else if (error instanceof DokodClientError) {
          emit({
            method: upperMethod,
            template,
            durationMs,
            status: error.status,
            outcome: "error",
            errorSource: "client",
            errorCode: error.kind,
            isWrite,
            uncertain: error.uncertain,
          });
        } else {
          emit({
            method: upperMethod,
            template,
            durationMs,
            status: 0,
            outcome: "error",
            errorSource: "client",
            errorCode: error instanceof Error && error.name ? error.name : "UNKNOWN",
            isWrite,
            uncertain: isWrite,
          });
        }
      }
      throw error;
    }
  };
}
