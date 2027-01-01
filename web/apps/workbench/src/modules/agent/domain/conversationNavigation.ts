import type { UnreadAssistantDigest } from "../../../shared/chat/unreadAssistantReplyState";

export interface NewRepliesBelow {
  readonly count: number;
  readonly targetId: string;
  readonly ids: readonly string[];
}

/**
 * New replies below the view that the reader has not been taken to yet. `announced` holds the below-viewport unread
 * replies already offered when they last pressed the down button: those are no longer news, though they stay unread
 * until seen.
 */
export function resolveNewRepliesBelow(
  digest: Pick<UnreadAssistantDigest, "belowUnreadIds">,
  announced: ReadonlySet<string>,
): NewRepliesBelow | null {
  const below = digest.belowUnreadIds;
  if (!below || below.length === 0) return null;
  const fresh = below.filter((id) => !announced.has(id));
  if (fresh.length === 0) return null;
  return { count: fresh.length, targetId: fresh[0]!, ids: fresh };
}

/** The one way down: what it says, and so where it goes. */
export type DownControl =
  | { readonly kind: "sent" }
  | ({ readonly kind: "new-replies" } & NewRepliesBelow)
  | { readonly kind: "end" };

export function resolveDownControl(input: {
  readonly awayFromEnd: boolean;
  readonly justSent: boolean;
  readonly newReplies: NewRepliesBelow | null;
}): DownControl | null {
  if (input.justSent) return { kind: "sent" };
  if (input.newReplies) return { kind: "new-replies", ...input.newReplies };
  return input.awayFromEnd ? { kind: "end" } : null;
}
