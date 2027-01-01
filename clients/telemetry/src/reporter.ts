import {
  createDataFinderBatchSender,
  type DataFinderBatchOptions,
  type DataFinderBatchRecord,
  type DataFinderBatchSender,
  type DataFinderConfig,
  type TelemetryFlushOptions,
  type TelemetryIdentity,
} from "./datafinder.js";
import {
  mergeSanitizedCommonProperties,
  sanitizeTelemetryValue,
  type TelemetryPrimitive,
  type TelemetryProperties,
} from "./sanitize.js";

export interface TelemetryTrackOptions {
  readonly occurredAtMs?: number;
}

export interface TelemetryReporterOptions extends DataFinderBatchOptions {
  readonly commonProperties?: TelemetryProperties;
  /** Most events kept until the first `activate()` says whose they are. */
  readonly maxPendingBufferSize?: number;
  /** Default flush options used by `close()` (when omitted), zero-arg `dispose()`, and re-entrant `activate()`. */
  readonly defaultFlushOptions?: TelemetryFlushOptions;
}

export interface TelemetryActivateOptions extends TelemetryIdentity {
  /** Pre-validated DataFinder configuration (e.g. from `parseDataFinderConfig`); `null`/`undefined` degrades to no-op. */
  readonly config?: DataFinderConfig | null;
  /** Properties of every event of this identity; the next `activate()` replaces them. */
  readonly commonProperties?: TelemetryProperties;
}

export interface TelemetryReporter {
  track(name: string, properties?: TelemetryProperties, options?: TelemetryTrackOptions): void;
  setCommonProperties(properties: TelemetryProperties): void;
  /** Reports from now on as this identity: a signed-in account, or a visitor when `accountId` is absent. */
  activate(options: TelemetryActivateOptions): boolean;
  deactivate(options?: TelemetryFlushOptions): Promise<void>;
  flush(options?: TelemetryFlushOptions): Promise<void>;
  close(options?: TelemetryFlushOptions): Promise<void>;
  /** Zero-arg synchronous release compatible with DI containers (`dispose.length === 0`). */
  dispose(): void;
  isActive(): boolean;
}

type ReporterState = "pending" | "active" | "inactive" | "disposed";

const DEFAULT_MAX_PENDING_BUFFER_SIZE = 50;

/**
 * Creates a runtime-agnostic DataFinder telemetry reporter with:
 * - Bounded buffering until the identity is known, preserving original `occurredAtMs` timestamps;
 * - Reports with or without a signed-in account;
 * - Single config validation boundary (callers validate external input once with `parseDataFinderConfig`);
 * - Safe no-op degradation when config is absent/disabled;
 * - One batch queue per identity, so a switch never mixes their events;
 * - Awaitable `flush()` / `deactivate()` / `close()` Promises and zero-arg sync `dispose()`.
 */
export function createTelemetryReporter(options: TelemetryReporterOptions = {}): TelemetryReporter {
  const maxPendingBufferSize = Math.max(
    0,
    options.maxPendingBufferSize ?? DEFAULT_MAX_PENDING_BUFFER_SIZE,
  );
  const now = options.now ?? (() => Date.now());
  const defaultFlushOptions = options.defaultFlushOptions;
  const baseCommon: Record<string, TelemetryPrimitive> = {};
  if (options.commonProperties) {
    mergeSanitizedCommonProperties(baseCommon, options.commonProperties);
  }

  let state: ReporterState = "pending";
  let activeSender: DataFinderBatchSender | null = null;
  let activeCommon: Record<string, TelemetryPrimitive> | null = null;
  let pendingBuffer: DataFinderBatchRecord[] = [];
  const draining = new Set<Promise<void>>();

  /** Stops the current sender; what it still holds gets one last attempt. */
  const retireSender = (flushOptions?: TelemetryFlushOptions): void => {
    const sender = activeSender;
    activeSender = null;
    activeCommon = null;
    if (!sender) return;
    const drain = sender.close(flushOptions).finally(() => {
      draining.delete(drain);
    });
    draining.add(drain);
  };

  const awaitDraining = async (): Promise<void> => {
    await Promise.allSettled([...draining]);
  };

  const close = async (flushOptions?: TelemetryFlushOptions): Promise<void> => {
    pendingBuffer = [];
    state = "disposed";
    retireSender(flushOptions ?? defaultFlushOptions);
    await awaitDraining();
  };

  return {
    track(name, properties, trackOptions) {
      const trimmedName = name.trim();
      if (!trimmedName || state === "disposed" || state === "inactive") return;
      const record: DataFinderBatchRecord = {
        name: trimmedName,
        properties: { ...properties },
        occurredAtMs: trackOptions?.occurredAtMs ?? now(),
      };
      if (state === "pending") {
        if (pendingBuffer.length < maxPendingBufferSize) {
          pendingBuffer.push(record);
        }
        return;
      }
      activeSender?.enqueue(record);
    },

    setCommonProperties(properties) {
      if (state === "disposed") return;
      mergeSanitizedCommonProperties(baseCommon, properties);
      if (activeCommon) {
        mergeSanitizedCommonProperties(activeCommon, properties);
      }
    },

    activate({ webId, accountId, config, commonProperties }) {
      if (state === "disposed") return false;
      retireSender(defaultFlushOptions);
      const buffered = pendingBuffer;
      pendingBuffer = [];
      if (!config) {
        state = "inactive";
        return false;
      }

      const nextCommon: Record<string, TelemetryPrimitive> = { ...baseCommon };
      const environment = sanitizeTelemetryValue(config.environment);
      if (environment !== undefined) {
        nextCommon.environment ??= environment;
      }
      if (commonProperties) {
        mergeSanitizedCommonProperties(nextCommon, commonProperties);
      }

      activeSender = createDataFinderBatchSender({ webId, accountId }, config, nextCommon, options);
      activeCommon = nextCommon;
      state = "active";
      for (const record of buffered) {
        activeSender.enqueue(record);
      }
      return true;
    },

    async deactivate(flushOptions) {
      pendingBuffer = [];
      if (state !== "disposed") {
        state = "inactive";
      }
      retireSender(flushOptions);
      await awaitDraining();
    },

    async flush(flushOptions) {
      await activeSender?.flush(flushOptions);
      await awaitDraining();
    },

    close,

    dispose() {
      void close();
    },

    isActive() {
      return state === "active";
    },
  };
}
