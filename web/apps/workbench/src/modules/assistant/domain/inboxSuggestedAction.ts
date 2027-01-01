import type { InboxItem, InboxPullRequest } from "@dokod/sdk";
import type { DokodTranslateFn } from "../../../i18n";

export type InboxPullRequestStatus =
  | "merged"
  | "closed"
  | "draft"
  | "reviewRequested"
  | "changesRequested"
  | "checksFailed"
  | "checksPassed"
  | "open";

export function inboxPullRequestStatus(pr: InboxPullRequest): InboxPullRequestStatus {
  if (pr.merged) return "merged";
  if (pr.state === "closed") return "closed";
  if (pr.draft) return "draft";
  if (pr.reviewRequested) return "reviewRequested";
  if (pr.review === "changes_requested") return "changesRequested";
  if (pr.checks === "failed") return "checksFailed";
  if (pr.checks === "passed") return "checksPassed";
  return "open";
}

/** What the owner can do about the item; empty when its facts suggest nothing. */
export function inboxSuggestedAction({ facts }: Pick<InboxItem, "facts">, t: DokodTranslateFn): string {
  if (facts.pullRequest) {
    return t(`assistant.inbox.cards.pullRequest.actions.${inboxPullRequestStatus(facts.pullRequest)}`);
  }
  if (facts.mail) return t("assistant.inbox.cards.mail.action");
  if (facts.calendarInvitation) return t("assistant.inbox.cards.calendar.invitationAction");
  if (facts.calendarConflict) return t("assistant.inbox.cards.calendar.conflictAction");
  return "";
}
