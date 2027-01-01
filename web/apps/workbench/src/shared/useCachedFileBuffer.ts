import { useEffect, useMemo, useState } from "react";
import {
  awaitInFlightFileContent,
  hasInFlightFileContent,
  isLocalFileContent,
  peekCachedFileContent,
} from "./fileContentPreloadCache";

/**
 * Resolves a preloaded file body from the in-memory cache for a viewer URL or
 * stable content cache key (`resourceId` / `itemId@revisionId`).
 * - On synchronous cache hit, returns a stable ArrayBuffer copy on render #1.
 * - When a speculative prefetch for the same resource is already in flight,
 *   joins and promotes that single request instead of firing a duplicate fetch.
 * - On miss or when `bypassCache` is true (e.g. manual Reload), returns
 *   `buffer: undefined` immediately so FileViewer fetches normally.
 */
export function useCachedFileBuffer(
  url: string,
  options?: {
    readonly enabled?: boolean;
    readonly bypassCache?: boolean;
    readonly cacheKey?: string;
  },
): {
  readonly buffer: ArrayBuffer | undefined;
  readonly awaitingPrefetch: boolean;
} {
  const enabled = options?.enabled !== false && Boolean(url);
  const bypassCache = Boolean(options?.bypassCache) && !isLocalFileContent(url);
  const cacheKey = options?.cacheKey;
  const lookupIdentity = `${cacheKey ?? ""}\u0000${url}`;

  const syncLookup = useMemo(() => {
    if (!enabled || bypassCache) {
      return { buffer: undefined as ArrayBuffer | undefined, inFlight: false };
    }
    const cached = peekCachedFileContent(url, cacheKey);
    if (cached) {
      return { buffer: cached, inFlight: false };
    }
    return { buffer: undefined, inFlight: hasInFlightFileContent(url, cacheKey) };
  }, [bypassCache, cacheKey, enabled, url]);

  const [joined, setJoined] = useState<{
    readonly identity: string;
    readonly buffer: ArrayBuffer | undefined;
    readonly settled: boolean;
  }>({ identity: "", buffer: undefined, settled: false });

  useEffect(() => {
    if (!enabled || bypassCache || syncLookup.buffer || !syncLookup.inFlight) {
      return;
    }
    const controller = new AbortController();
    let active = true;
    void awaitInFlightFileContent(url, controller.signal, cacheKey).then((buffer) => {
      if (!active || controller.signal.aborted) return;
      setJoined({
        identity: lookupIdentity,
        buffer: buffer ?? undefined,
        settled: true,
      });
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [bypassCache, cacheKey, enabled, lookupIdentity, syncLookup.buffer, syncLookup.inFlight, url]);

  if (!enabled || bypassCache) {
    return { buffer: undefined, awaitingPrefetch: false };
  }
  if (syncLookup.buffer) {
    return { buffer: syncLookup.buffer, awaitingPrefetch: false };
  }
  if (syncLookup.inFlight) {
    if (joined.identity === lookupIdentity && joined.settled) {
      return { buffer: joined.buffer, awaitingPrefetch: false };
    }
    return { buffer: undefined, awaitingPrefetch: true };
  }
  return { buffer: undefined, awaitingPrefetch: false };
}
