import type { ConversationMessage } from "@dokod/sdk";
import { parseMessageTimestampMs } from "./messageTimestamp";
import { requestCardAttachmentId } from "./requestCardAttachmentId";

export interface RequestCardAnchorEntry {
  readonly id: string;
  readonly runId: string;
  readonly cardKind: string;
  readonly requestId: string;
  readonly occurredAt: number;
  readonly anchorOrdinal: number;
}

export function projectRequestCardAnchors(
  messages: readonly Pick<
    ConversationMessage,
    "kind" | "runId" | "requestCard" | "occurredAtUnixMs" | "createdAtUnixMs" | "ordinal"
  >[],
  threadId: string,
  readOnlyCards: boolean,
): { readonly signature: string; readonly entries: readonly RequestCardAnchorEntry[] } {
  let signature = `${threadId}:${readOnlyCards ? "1" : "0"}`;
  const seen = new Set<string>();
  const entries: RequestCardAnchorEntry[] = [];
  for (const message of messages) {
    if (message.kind !== "request_card" || !message.runId) continue;
    const cardKind = message.requestCard?.cardKind ?? "";
    const requestId = message.requestCard?.requestId ?? "";
    if (!cardKind || !requestId) continue;
    const id = requestCardAttachmentId(cardKind, requestId);
    if (seen.has(id)) continue;
    seen.add(id);
    const occurredAt = parseMessageTimestampMs(message.occurredAtUnixMs || message.createdAtUnixMs);
    const anchorOrdinal = Number(message.ordinal);
    const normalizedOrdinal = Number.isFinite(anchorOrdinal) && anchorOrdinal > 0 ? anchorOrdinal : 0;
    signature += `|${message.runId}:${cardKind}:${requestId}:${occurredAt}:${normalizedOrdinal}`;
    entries.push({ id, runId: message.runId, cardKind, requestId, occurredAt, anchorOrdinal: normalizedOrdinal });
  }
  return { signature, entries };
}
