import type { DokodTranscriptMessage, TranscriptRun } from "../../../shared/chat/conversation";
import { isAutomationInputMessage, isUndeliveredSameRunUser } from "./taskContext";

/**
 * IDs of automation inputs whose Run completed with nothing shown after them,
 * either because the assistant skipped the reply or ended without one.
 */
export function silentAutomationInputIds({
  messages,
  runs,
  handoffReadRunIds,
  answeredRunIds,
  historyFocused,
}: {
  /** Drawn rows in display order. */
  readonly messages: readonly DokodTranscriptMessage[];
  readonly runs: readonly { readonly run: Pick<TranscriptRun, "id" | "state"> }[];
  /** Runs whose dispatched Tasks are known; any other Run may have sent work out. */
  readonly handoffReadRunIds: readonly string[];
  /** Runs whose output is not a drawn row: published replies, dispatched Tasks, cards, and files. */
  readonly answeredRunIds: ReadonlySet<string>;
  readonly historyFocused: boolean;
}): Set<string> {
  const silent = new Set<string>();
  const completed = new Set<string>();
  for (const { run } of runs) if (run.state === "completed") completed.add(run.id);
  const handoffsRead = new Set(handoffReadRunIds);
  // An earlier page may end inside a Run whose output is on the next page.
  const cutRunId = historyFocused ? messages.at(-1)?.runId : undefined;
  const repliedBelow = new Set<string>();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    const runId = message.runId;
    if (!runId) continue;
    if (message.role !== "user") {
      repliedBelow.add(runId);
      continue;
    }
    if (
      isAutomationInputMessage(message) &&
      !isUndeliveredSameRunUser(message) &&
      completed.has(runId) &&
      !repliedBelow.has(runId) &&
      !answeredRunIds.has(runId) &&
      handoffsRead.has(runId) &&
      runId !== cutRunId
    ) {
      silent.add(message.id);
    }
  }
  return silent;
}
