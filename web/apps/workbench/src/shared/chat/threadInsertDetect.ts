export interface ConversationMessageInsertRowMeta {
  readonly key: string;
  readonly kind:
    | "message"
    | "tool-group"
    | "run-fold"
    | "working-header"
    | "live-work"
    | "memory-sync";
  readonly role: "user" | "assistant" | "system" | "other";
  readonly runId: string;
  readonly attachmentIds: readonly string[];
}

export interface DetectedMidThreadInsert {
  readonly insertedRowKeys: Set<string>;
  readonly insertedAttachmentIds: Set<string>;
  readonly firstInsertIndex: number;
}

export function detectMidThreadInsert(
  prevRows: readonly ConversationMessageInsertRowMeta[],
  nextRows: readonly ConversationMessageInsertRowMeta[],
): DetectedMidThreadInsert | null {
  if (prevRows.length === 0 || nextRows.length === 0) return null;

  // Fast path: pure tail append has no surviving successor after the appended
  // row(s), so a mid-thread insert is impossible.
  if (nextRows.length > prevRows.length) {
    let pureTailAppend = true;
    for (let i = 0; i < prevRows.length; i += 1) {
      const prev = prevRows[i]!;
      const next = nextRows[i]!;
      if (
        prev.key !== next.key ||
        prev.attachmentIds.length !== next.attachmentIds.length
      ) {
        pureTailAppend = false;
        break;
      }
      if (next.attachmentIds.length > 0 && prev.attachmentIds !== next.attachmentIds) {
        for (let j = 0; j < next.attachmentIds.length; j += 1) {
          if (prev.attachmentIds[j] !== next.attachmentIds[j]) {
            pureTailAppend = false;
            break;
          }
        }
        if (!pureTailAppend) break;
      }
    }
    if (pureTailAppend) return null;
  }

  const prevByKey = new Map<string, ConversationMessageInsertRowMeta>();
  const prevAssistantRunIds = new Set<string>();
  for (const row of prevRows) {
    prevByKey.set(row.key, row);
    if (
      row.runId &&
      (row.role === "assistant" ||
        row.kind === "tool-group" ||
        row.kind === "working-header" ||
        row.kind === "live-work" ||
        row.kind === "run-fold")
    ) {
      prevAssistantRunIds.add(row.runId);
    }
  }

  const count = nextRows.length;
  const hasSurvivingBefore = new Uint8Array(count);
  let seenBefore = false;
  for (let i = 0; i < count; i += 1) {
    hasSurvivingBefore[i] = seenBefore ? 1 : 0;
    if (prevByKey.has(nextRows[i]!.key)) {
      seenBefore = true;
    }
  }

  const hasSurvivingAfter = new Uint8Array(count);
  let seenAfter = false;
  for (let i = count - 1; i >= 0; i -= 1) {
    hasSurvivingAfter[i] = seenAfter ? 1 : 0;
    if (prevByKey.has(nextRows[i]!.key)) {
      seenAfter = true;
    }
  }

  const insertedRowKeys = new Set<string>();
  const insertedAttachmentIds = new Set<string>();
  let firstInsertIndex = count;

  for (let i = 0; i < count; i += 1) {
    const row = nextRows[i]!;
    const prev = prevByKey.get(row.key);

    if (!prev) {
      // Require both a surviving predecessor and a surviving successor so initial
      // loads, upward history pagination prepends, and tail appends never trigger.
      if (!hasSurvivingBefore[i] || !hasSurvivingAfter[i]) continue;
      const isAssistantReplyRow =
        (row.kind === "message" && row.role === "assistant") ||
        ((row.kind === "working-header" ||
          row.kind === "live-work" ||
          row.kind === "tool-group") &&
          (!row.runId || !prevAssistantRunIds.has(row.runId)));
      if (isAssistantReplyRow) {
        insertedRowKeys.add(row.key);
        if (i < firstInsertIndex) firstInsertIndex = i;
      }
      continue;
    }

    if (hasSurvivingAfter[i] && row.attachmentIds.length > 0) {
      const prevAttachments = new Set(prev.attachmentIds);
      for (const attId of row.attachmentIds) {
        if (!prevAttachments.has(attId) && attId.startsWith("channel-reply:")) {
          insertedAttachmentIds.add(attId);
          if (i < firstInsertIndex) firstInsertIndex = i;
        }
      }
    }
  }

  if (insertedRowKeys.size === 0 && insertedAttachmentIds.size === 0) {
    return null;
  }

  return {
    insertedRowKeys,
    insertedAttachmentIds,
    firstInsertIndex,
  };
}
