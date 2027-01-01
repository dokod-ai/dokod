import type { InboxItem, InboxItemState } from "@dokod/sdk";

export interface InboxRowUnreadInput {
  readonly itemState: InboxItemState;
  readonly unread: boolean;
}

export interface InboxRowHoverDismissUnreadInput extends InboxRowUnreadInput {
  readonly item?: Pick<InboxItem, "originRef" | "facts" | "group">;
  readonly archiving?: boolean;
  readonly pointerType: string;
  readonly buttons: number;
  readonly resizingPane?: boolean;
}

/**
 * Matches the right-rail Inbox tab unread count rule: only active unread items
 * show the unread dot and unread emphasis (archived items never show unread state).
 */
export function isInboxRowUnread(input: InboxRowUnreadInput): boolean {
  return input.itemState === "active" && Boolean(input.unread);
}

/** How long the pointer stays on an unread row before it counts as read, so that passing over the list reads nothing. */
export const INBOX_HOVER_READ_DWELL_MS = 220;

function isGitHubOriginRef(originRef: string | undefined): boolean {
  const normalized = originRef?.trim().toLowerCase() ?? "";
  return normalized === "github" || normalized.startsWith("github-");
}

/**
 * GitHub items (PRs, issues, or groups containing GitHub items) stay unread on hover
 * and are only marked read when opened.
 */
export function isGitHubInboxItem(
  item: Pick<InboxItem, "originRef" | "facts" | "group"> | undefined,
): boolean {
  if (!item) return false;
  if (item.facts.pullRequest) return true;
  if (isGitHubOriginRef(item.originRef)) return true;
  if (item.group?.memberOrigins.some(isGitHubOriginRef)) return true;
  return false;
}

/**
 * An unpressed mouse that stays on the row for `INBOX_HOVER_READ_DWELL_MS` reads it, except for
 * GitHub items (which require opening) or while the rail is resizing or the row is archiving.
 */
export function shouldDismissInboxUnreadOnHover(
  input: InboxRowHoverDismissUnreadInput,
): boolean {
  return (
    isInboxRowUnread(input) &&
    !isGitHubInboxItem(input.item) &&
    !input.archiving &&
    input.pointerType === "mouse" &&
    input.buttons === 0 &&
    !input.resizingPane
  );
}
