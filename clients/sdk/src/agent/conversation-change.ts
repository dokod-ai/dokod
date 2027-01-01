import { DokodClientError } from "../transport/errors.js";
import type { ChangesPage, ConversationChange, ConversationSnapshot } from "./models.js";

const entities = ["message", "run", "interaction", "thread"] as const;
const DECIMAL_UINT64 = /^(0|[1-9]\d*)$/;
const MAX_UINT64 = (1n << 64n) - 1n;

const obj = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const invalid = (message: string) => new DokodClientError(message, 200, "INVALID_RESPONSE");

/** Package-internal non-throwing parser for canonical decimal uint64 cursors. */
export function tryParseConversationCursor(value: unknown, allowEmpty = false): bigint | null {
  if (allowEmpty && (value === undefined || value === "")) return 0n;
  if (typeof value !== "string" || !DECIMAL_UINT64.test(value)) return null;
  const n = BigInt(value);
  return n > MAX_UINT64 ? null : n;
}

function parseConversationCursor(value: unknown, positive = false): bigint {
  const n = tryParseConversationCursor(value);
  if (n === null || (positive && !n)) throw invalid("Invalid conversation cursor");
  return n;
}

/**
 * Normalizes a protojson uint64 conversation cursor string. Protojson omits
 * zero uint64 fields (or callers may pass ""), which normalize to "0".
 */
export function normalizeConversationCursor(value: unknown): string {
  if (value === undefined || value === "") return "0";
  parseConversationCursor(value);
  return value as string;
}

/** Compares two canonical decimal uint64 conversation cursors using BigInt. */
export function compareConversationCursors(a: string, b: string): -1 | 0 | 1 {
  const left = parseConversationCursor(a);
  const right = parseConversationCursor(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizeOptionalOrdinal(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return normalizeConversationCursor(value);
}

/** Normalizes conversation snapshot cursors, window bounds, and collection defaults across thread and Router reads. */
export function normalizeConversationSnapshot(snapshot: ConversationSnapshot): ConversationSnapshot {
  const windowStartOrdinal = normalizeOptionalOrdinal(snapshot.windowStartOrdinal);
  const windowEndOrdinal = normalizeOptionalOrdinal(snapshot.windowEndOrdinal);
  const readOrdinal = normalizeOptionalOrdinal(snapshot.readOrdinal);
  return {
    ...snapshot,
    changeCursor: normalizeConversationCursor(snapshot.changeCursor),
    nextHistoryCursor: snapshot.nextHistoryCursor ?? "",
    hasMore: Boolean(snapshot.hasMore),
    nextNewerCursor: snapshot.nextNewerCursor ?? "",
    hasNewer: Boolean(snapshot.hasNewer),
    ...(windowStartOrdinal !== undefined ? { windowStartOrdinal } : {}),
    ...(windowEndOrdinal !== undefined ? { windowEndOrdinal } : {}),
    ...(readOrdinal !== undefined ? { readOrdinal } : {}),
    messages: Array.isArray(snapshot.messages) ? snapshot.messages : [],
    runs: Array.isArray(snapshot.runs) ? snapshot.runs : [],
    interactions: Array.isArray(snapshot.interactions) ? snapshot.interactions : [],
  };
}

/**
 * Decodes one public ConversationChange from the push stream or the HTTP
 * changes page. The contract says a change carries exactly the entity its kind
 * names. A change that breaks it is refused here, before a page could record
 * its cursor without applying anything: the push path then recovers over HTTP,
 * and an HTTP page that still breaks it fails the read.
 */
export function conversationChange(value: unknown): ConversationChange {
  const change = obj(value);
  if (
    !change ||
    typeof change.threadId !== "string" ||
    !change.threadId ||
    typeof change.cursor !== "string" ||
    !change.cursor
  )
    throw invalid("Conversation change has no identity");
  parseConversationCursor(change.cursor, true);
  const present = entities.filter(
    (entity) => change[entity] !== undefined && change[entity] !== null,
  );
  if (present.length !== 1 || present[0] !== change.kind)
    throw invalid("Conversation change does not match its kind");
  return change as unknown as ConversationChange;
}

/**
 * Decodes one ConversationChanges page from HTTP or the push stream, normalizing
 * protojson-omitted zero cursors, empty changes arrays, and false hasMore flags.
 */
export function conversationChangesPage(
  value: unknown,
  expectedThreadId?: string,
): ChangesPage {
  const raw = obj(value);
  if (
    !raw ||
    (raw.hasMore !== undefined && typeof raw.hasMore !== "boolean") ||
    (raw.changes !== undefined && !Array.isArray(raw.changes))
  )
    throw invalid("Invalid conversation changes page");
  const after = tryParseConversationCursor(raw.afterCursor, true);
  const through = tryParseConversationCursor(raw.throughCursor, true);
  if (after === null || through === null) throw invalid("Invalid conversation cursor");
  const badPageCursor = "Invalid conversation changes page cursor";
  if (through < after) throw invalid(badPageCursor);
  const changes = ((raw.changes as unknown[] | undefined) ?? []).map(conversationChange);
  for (const change of changes) {
    if (expectedThreadId !== undefined && change.threadId !== expectedThreadId)
      throw invalid("Conversation change belongs to another Thread");
    if (BigInt(change.cursor) > through) throw invalid(badPageCursor);
  }
  const readOrdinal = normalizeOptionalOrdinal(raw.readOrdinal);
  return {
    ...(expectedThreadId !== undefined ? { threadId: expectedThreadId } : {}),
    changes,
    afterCursor: String(after),
    throughCursor: String(through),
    hasMore: raw.hasMore === true,
    ...(readOrdinal !== undefined ? { readOrdinal } : {}),
  };
}
