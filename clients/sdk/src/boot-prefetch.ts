import { assistantHomeQueryDefaults } from "./assistant/home-query.js";

/**
 * Builds the canonical read-only Assistant Home GET path used by both the
 * inline HTML boot launcher and SDK transport claim matching.
 */
export function buildAssistantHomePrefetchPath(routerConversationId?: string): string {
  const params = new URLSearchParams({
    pageSize: String(assistantHomeQueryDefaults.pageSize),
    maxBodyBytes: String(assistantHomeQueryDefaults.maxBodyBytes),
  });
  const trimmed = routerConversationId?.trim() ?? "";
  if (trimmed) {
    params.set("routerConversationId", trimmed);
  }
  return `/v1/assistant/home?${params.toString()}`;
}

/**
 * Default timing and query parameters shared by the HTML early-fetch launcher
 * and the Workbench SDK claim pool.
 */
export const bootPrefetchDefaults = {
  ttlMs: 15_000,
  assistantHomePageSize: assistantHomeQueryDefaults.pageSize,
  assistantHomeMaxBodyBytes: assistantHomeQueryDefaults.maxBodyBytes,
} as const;

/**
 * Read-only dokod GET endpoints eligible for speculative browser boot
 * prefetching before the workbench bundle evaluates.
 *
 * Every route listed here is a pure dokod-state read that never creates,
 * wakes, or prolongs a sandbox. Keeping the routes inside `@dokod/sdk`
 * preserves the SDK as the single source of truth for dokod HTTP paths.
 */
export const bootPrefetchRoutes = {
  account: "/v1/account",
  realtimeEndpoint: "/v1/realtime/endpoint",
  assistantHome: "/v1/assistant/home",
  pendingItems: "/v1/assistant/pending-items",
  computers: "/v1/computer?limit=100&offset=0",
  agents: "/v1/agent-manage/agents",
  routerProfile: "/v1/assistant/router-profile",
  inbox: "/v1/inbox/items?state=active&pageSize=50",
  threadDirectory: "/v1/threads/directory?includePreview=true",
  home: [
    buildAssistantHomePrefetchPath(),
    "/v1/agent-manage/agents",
  ],
  tasks: [
    "/v1/threads",
    "/v1/agent-manage/agents",
  ],
  threadDetail: [
    "/v1/threads/{id}/conversation?pageSize=40&summarizeTools=true&viewMode=outline&maxBodyBytes=2048",
    "/v1/agent-execute/threads/{id}/queued-inputs?limit=100&recoverableOnly=true",
  ],
} as const;

const FALLBACK_ORIGIN = "https://dokod.invalid";

/**
 * Normalizes a request into its canonical early-fetch pool key:
 * `(method, same-origin path, normalized query)`.
 *
 * Returns `null` for non-GET methods, non-same-origin URLs, or malformed inputs.
 */
export function canonicalBootPrefetchKey(
  method: string | undefined,
  input: string | URL,
  baseOrigin?: string,
): string | null {
  const normalizedMethod = (method ?? "GET").toUpperCase();
  if (normalizedMethod !== "GET") return null;

  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : "";
  if (!raw) return null;

  const origin = baseOrigin && baseOrigin !== "null" ? baseOrigin : FALLBACK_ORIGIN;
  if (!baseOrigin && !raw.startsWith("/")) return null;
  if (raw.startsWith("//")) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw, origin);
  } catch {
    return null;
  }

  if (parsed.origin !== origin || !parsed.pathname.startsWith("/")) {
    return null;
  }

  const indexed = [...parsed.searchParams.entries()].map(([key, value], index) => ({
    key,
    value,
    index,
  }));
  // Sort parameter names deterministically while preserving relative order for
  // repeated same-name parameters.
  indexed.sort((a, b) => {
    if (a.key !== b.key) return a.key < b.key ? -1 : 1;
    return a.index - b.index;
  });
  if (indexed.length === 0) {
    return `${normalizedMethod} ${parsed.pathname}`;
  }
  const normalized = new URLSearchParams();
  for (const { key, value } of indexed) {
    normalized.append(key, value);
  }
  return `${normalizedMethod} ${parsed.pathname}?${normalized.toString()}`;
}
