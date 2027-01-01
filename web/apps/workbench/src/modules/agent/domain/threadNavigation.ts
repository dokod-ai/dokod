import type { Thread } from "./models";

/**
 * Internal or non-work Thread origins that must never surface in work/task
 * listings, cached directory merges, or mention autocomplete. Mirrors the
 * backend's HiddenThreadOrigins plus guest Bot conversations.
 */
const HIDDEN_THREAD_ORIGINS: ReadonlySet<string> = new Set([
  "guest",
  "proactive_suggestion",
  "memory_dream",
  "memory_edit",
  "subtask",
  "voice_call_summary",
]);

export function isHiddenThreadOrigin(origin?: string): boolean {
  return typeof origin === "string" && HIDDEN_THREAD_ORIGINS.has(origin);
}

/**
 * Whether a Thread belongs in work/task listings. Excludes deleted and hidden
 * internal/guest Threads always, and excludes personal Router Threads unless
 * includeRouter is true.
 */
export function isWorkThreadVisible(
  thread: { readonly origin?: Thread["origin"]; readonly status?: string },
  includeRouter: boolean,
): boolean {
  return (
    thread.status !== "deleted" &&
    !isHiddenThreadOrigin(thread.origin) &&
    (includeRouter || thread.origin !== "router")
  );
}
