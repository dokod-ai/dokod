import {
  sanitizeTelemetryProperties,
  type TelemetryPrimitive,
  type TelemetryProperties,
} from "./sanitize.js";

export interface DataFinderConfig {
  readonly appId: number;
  readonly channelDomain: string;
  /** External DataFinder / `/web-config.json` contract field (not a dokod domain noun). */
  readonly environment?: string;
}

/**
 * Who a batch belongs to. DataFinder joins a visitor to the account they later
 * sign in to through the `webId` both carry.
 */
export interface TelemetryIdentity {
  /** The browser's DataFinder `web_id`; see `createWebId()`. */
  readonly webId: string;
  /** Absent while nobody is signed in. */
  readonly accountId?: string;
}

export type TelemetryFetchMode = "cors" | "no-cors" | "same-origin";
export type TelemetryFetchCredentials = "omit" | "same-origin" | "include";

export interface TelemetryFetchInit {
  readonly method?: string;
  readonly mode?: TelemetryFetchMode;
  readonly credentials?: TelemetryFetchCredentials;
  readonly keepalive?: boolean;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

export interface TelemetryFetchResponse {
  readonly status: number;
  json(): Promise<unknown>;
}

export type TelemetryFetcher = (
  input: string,
  init?: TelemetryFetchInit,
) => Promise<TelemetryFetchResponse> | TelemetryFetchResponse;

export interface TelemetryFlushOptions {
  readonly keepalive?: boolean;
}

export interface DataFinderBatchRecord {
  readonly name: string;
  readonly properties?: TelemetryProperties;
  readonly occurredAtMs: number;
}

export interface DataFinderBatchOptions {
  readonly fetcher?: TelemetryFetcher;
  readonly now?: () => number;
  readonly randomUUID?: () => string;
  readonly flushIntervalMs?: number;
  /** Most events held at once: queued, being sent, and waiting for a retry. */
  readonly maxQueueSize?: number;
  readonly flushBatchSize?: number;
  readonly maxPostBatchSize?: number;
  readonly maxRetryAttempts?: number;
  readonly initialRetryDelayMs?: number;
  readonly maxRetryDelayMs?: number;
  readonly mode?: TelemetryFetchMode;
  readonly credentials?: TelemetryFetchCredentials;
  readonly onReservedKeyDropped?: (key: string, eventName: string) => void;
  /** Events given up on: DataFinder refused them, or every attempt failed. */
  readonly onDeliveryFailed?: (reason: string, eventCount: number) => void;
}

export interface DataFinderBatchSender {
  enqueue(record: DataFinderBatchRecord): void;
  flush(options?: TelemetryFlushOptions): Promise<void>;
  close(options?: TelemetryFlushOptions): Promise<void>;
}

interface DataFinderEventItem {
  readonly event: string;
  readonly local_time_ms: number;
  /** A JSON object in a string, as DataFinder requires. */
  readonly params: string;
}

interface DataFinderBatch {
  readonly events: readonly DataFinderEventItem[];
  readonly attempt: number;
}

const DEFAULT_MAX_QUEUE_SIZE = 200;
const DEFAULT_FLUSH_BATCH_SIZE = 10;
const DEFAULT_MAX_POST_BATCH_SIZE = 20;
const DEFAULT_FLUSH_INTERVAL_MS = 5000;
const DEFAULT_MAX_RETRY_ATTEMPTS = 3;
const DEFAULT_INITIAL_RETRY_DELAY_MS = 1000;
const DEFAULT_MAX_RETRY_DELAY_MS = 16_000;

/**
 * Single boundary parser/validator for external DataFinder configuration (e.g. `/web-config.json`).
 * Returns `null` when disabled, missing, or malformed so callers degrade silently.
 */
export function parseDataFinderConfig(raw: unknown): DataFinderConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.enabled === false) return null;
  const { appId } = record;
  const channelDomain = typeof record.channelDomain === "string" ? record.channelDomain.trim() : "";
  if (typeof appId !== "number" || !Number.isSafeInteger(appId) || appId <= 0 || !channelDomain) return null;
  try {
    const parsed = new URL(channelDomain);
    if (
      parsed.protocol !== "https:" ||
      parsed.origin !== channelDomain ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
  } catch {
    return null;
  }
  const environment = typeof record.environment === "string" ? record.environment.trim() : "";
  return environment ? { appId, channelDomain, environment } : { appId, channelDomain };
}

function defaultRandomUUID(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  const handle = timer as { unref?: () => void };
  if (typeof handle.unref === "function") {
    handle.unref();
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/** DataFinder answers a refused batch with a non-zero `e`, whatever the HTTP status. */
async function wasAccepted(response: TelemetryFetchResponse): Promise<boolean> {
  if (response.status < 200 || response.status > 299) return false;
  const body: unknown = await response.json();
  return !!body && typeof body === "object" && (body as { e?: unknown }).e === 0;
}

/**
 * Internal DataFinder batch sender owned by `TelemetryReporter`. It posts to `/list`, the
 * endpoint of DataFinder's own Web SDK: `/sdk/log` identifies the application by an
 * `X-MCS-AppKey` header that DataFinder's CORS policy does not allow a browser to send.
 */
export function createDataFinderBatchSender(
  identity: TelemetryIdentity,
  config: DataFinderConfig,
  commonProperties: Readonly<Record<string, TelemetryPrimitive>>,
  options: DataFinderBatchOptions,
): DataFinderBatchSender {
  const fetcher: TelemetryFetcher = options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  const randomUUID = options.randomUUID ?? defaultRandomUUID;
  const flushIntervalMs = Math.max(0, options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS);
  const maxQueueSize = Math.max(1, options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE);
  const flushBatchSize = Math.max(1, options.flushBatchSize ?? DEFAULT_FLUSH_BATCH_SIZE);
  const maxPostBatchSize = Math.max(1, options.maxPostBatchSize ?? DEFAULT_MAX_POST_BATCH_SIZE);
  const maxRetryAttempts = Math.max(0, options.maxRetryAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS);
  const initialRetryDelayMs = Math.max(1, options.initialRetryDelayMs ?? DEFAULT_INITIAL_RETRY_DELAY_MS);
  const maxRetryDelayMs = Math.max(
    initialRetryDelayMs,
    options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS,
  );
  const { mode, credentials, onReservedKeyDropped, onDeliveryFailed } = options;
  // As DataFinder's own SDK does, a visitor's user_unique_id is their web_id.
  const user = {
    user_unique_id: identity.accountId ?? identity.webId,
    web_id: identity.webId,
  };

  let queue: DataFinderEventItem[] = [];
  let held = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const retries = new Map<ReturnType<typeof setTimeout>, DataFinderBatch>();
  const inFlight = new Set<Promise<void>>();
  let closed = false;

  const giveUp = (batch: DataFinderBatch, reason: string): void => {
    held -= batch.events.length;
    try {
      onDeliveryFailed?.(reason, batch.events.length);
    } catch {
      // Ignore callback failures.
    }
  };

  const retryLater = (batch: DataFinderBatch, reason: string): void => {
    if (closed || batch.attempt >= maxRetryAttempts) {
      giveUp(batch, reason);
      return;
    }
    const delayMs = Math.min(maxRetryDelayMs, initialRetryDelayMs * 2 ** batch.attempt);
    const next = { events: batch.events, attempt: batch.attempt + 1 };
    const retryTimer = setTimeout(() => {
      retries.delete(retryTimer);
      sendBatch(next, false);
    }, delayMs);
    unrefTimer(retryTimer);
    retries.set(retryTimer, next);
  };

  const deliver = async (batch: DataFinderBatch, keepalive: boolean): Promise<void> => {
    let response: TelemetryFetchResponse;
    try {
      response = await fetcher(`${config.channelDomain}/list`, {
        method: "POST",
        ...(mode ? { mode } : {}),
        ...(credentials ? { credentials } : {}),
        ...(keepalive ? { keepalive: true } : {}),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([{ events: batch.events, user, header: { app_id: config.appId } }]),
      });
    } catch {
      retryLater(batch, "network");
      return;
    }
    if (isRetryableStatus(response.status)) {
      retryLater(batch, `http_${response.status}`);
      return;
    }
    if (await wasAccepted(response).catch(() => false)) {
      held -= batch.events.length;
    } else {
      giveUp(batch, "refused");
    }
  };

  const sendBatch = (batch: DataFinderBatch, keepalive: boolean): void => {
    const task = deliver(batch, keepalive).finally(() => {
      inFlight.delete(task);
    });
    inFlight.add(task);
  };

  const flush = async (flushOptions?: TelemetryFlushOptions): Promise<void> => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const keepalive = flushOptions?.keepalive ?? false;
    const waiting = [...retries];
    retries.clear();
    for (const [retryTimer, batch] of waiting) {
      clearTimeout(retryTimer);
      sendBatch(batch, keepalive);
    }
    const pending = queue;
    queue = [];
    for (let offset = 0; offset < pending.length; offset += maxPostBatchSize) {
      sendBatch({ events: pending.slice(offset, offset + maxPostBatchSize), attempt: 0 }, keepalive);
    }
    await Promise.allSettled([...inFlight]);
  };

  return {
    enqueue(record) {
      if (closed || held >= maxQueueSize) return;
      held += 1;
      queue.push({
        event: record.name,
        local_time_ms: record.occurredAtMs,
        params: JSON.stringify({
          ...sanitizeTelemetryProperties(record.name, record.properties, commonProperties, onReservedKeyDropped),
          // A retry may deliver an event twice; its event_id tells the copies apart from two events.
          event_id: randomUUID(),
          // DataFinder's analysis API cannot filter on user_unique_id, so the account is also a property.
          ...(identity.accountId ? { account_id: identity.accountId } : {}),
        }),
      });
      if (queue.length >= flushBatchSize) {
        void flush();
      } else if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          void flush();
        }, flushIntervalMs);
        unrefTimer(timer);
      }
    },

    flush,

    close(flushOptions) {
      closed = true;
      return flush(flushOptions);
    },
  };
}
