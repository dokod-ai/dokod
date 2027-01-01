import { useEffect, useState } from "react";
import type { AssistantWorkActivity } from "../domain/assistant-avatar/states";

/** Grace window before concluding work has finished so rapid tool/task handoffs never flicker to idle. */
export const HERO_ACTIVITY_SETTLE_MS = 350;
/** A catch-up gives up after 15s. The cat's timeline leaves the desk at the same time (`unreadRun`). */
const UNREAD_RUN_MS = 15_500;

interface Hold {
  readonly thread: object | null;
  readonly scope: string;
  /** -1 once the conversation could not be read: from then on only the same Run counts. */
  readonly revision: number;
  readonly run: string;
  readonly activity: AssistantWorkActivity;
  /** Whether it stays up while the conversation is unreadable: not after a question, nor for long. */
  readonly unread: boolean;
}

/**
 * Whether tasks outside the open conversation are at work. Their list does not depend on
 * that conversation, so one already seen here goes on for as long as the list says so,
 * also while the conversation is unreadable. One first listed meanwhile waits until it is back.
 */
export function useObservedBackground({ thread, scope, running, ready }: {
  readonly thread: object | null;
  readonly scope: string;
  readonly running: boolean;
  readonly ready: boolean;
}): boolean {
  const [seen, setSeen] = useState<{ readonly thread: object | null; readonly scope: string } | null>(null);
  useEffect(() => {
    if (!running) setSeen(null);
    else if (ready) setSeen({ thread, scope });
  }, [thread, scope, running, ready]);
  return running && (ready || (seen !== null && seen.thread === thread && seen.scope === scope));
}

/**
 * What the cat is at. The conversation shows no progress row after a finished
 * commentary line or while it streams its reasoning, but the Run goes on. The cat
 * keeps its last work for as long as that very Run is `engaged`, briefly over a
 * handoff between two jobs, and over a catch-up, so that the motion and its clock
 * go on. A wait, a stop and an ending are never covered up.
 */
export function useHeldWorkActivity({ background, ...conversation }: ConversationWork & {
  /** From `useObservedBackground`. It needs no hold: it lasts exactly as long as it is reported. */
  readonly background: boolean;
}): AssistantWorkActivity {
  const held = useHeldConversationWork(conversation);
  return held === "idle" && !conversation.ready && background ? "orchestrating" : held;
}

interface ConversationWork {
  readonly thread: object | null;
  readonly scope: string;
  readonly revision: number;
  /** The Run at work, also while it is still pending. */
  readonly run: string;
  readonly engaged: boolean;
  /** What the conversation itself reports now. */
  readonly live: AssistantWorkActivity;
  readonly ready: boolean;
  /** Stopping, stopped, failed or handed over. */
  readonly ended: boolean;
}

function useHeldConversationWork(
  { thread, scope, revision, run, engaged, live, ready, ended }: ConversationWork,
): AssistantWorkActivity {
  const [hold, setHold] = useState<Hold | null>(null);
  const paused = !ended && (!ready || live === "waiting");
  const here = hold !== null && hold.thread === thread && hold.scope === scope ? hold : null;
  const sameJob = engaged && here !== null && here.run === run;
  useEffect(() => {
    if (ended) {
      setHold(null);
    } else if (paused) {
      setHold((previous) => previous?.run
        ? { ...previous, revision: -1, unread: previous.unread && !ready } : null);
      if (ready) return;
      const timeout = setTimeout(
        () => setHold((previous) => previous && { ...previous, unread: false }), UNREAD_RUN_MS,
      );
      return () => clearTimeout(timeout);
    } else if (live !== "idle") {
      setHold({ thread, scope, revision, run, activity: live, unread: true });
    } else if (!sameJob) {
      const timeout = setTimeout(() => setHold(null), HERO_ACTIVITY_SETTLE_MS);
      return () => clearTimeout(timeout);
    }
  }, [thread, scope, revision, run, live, ready, paused, ended, sameJob]);
  if (live !== "idle" || ended || !here) return live;
  if (!ready) return here.run && here.unread ? here.activity : "idle";
  return sameJob || here.revision === revision ? here.activity : "idle";
}
