import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxFacts, InboxPullRequest } from "@dokod/sdk";
import { inboxSuggestedAction } from "./inboxSuggestedAction.ts";

const t = ((key: string) => key) as never;

test("a pull request suggests the step its most decisive fact asks for", () => {
  const actionOf = (pr: Partial<InboxPullRequest>) =>
    inboxSuggestedAction({ facts: { pullRequest: { repository: "acme/api", number: 7, state: "open", ...pr } } }, t)
      .split(".").at(-1);
  const everything = {
    draft: true, reviewRequested: true, review: "changes_requested", checks: "failed",
  } as const;

  assert.equal(actionOf({ ...everything, merged: true, state: "closed" }), "merged");
  assert.equal(actionOf({ ...everything, state: "closed" }), "closed");
  assert.equal(actionOf(everything), "draft");
  assert.equal(actionOf({ ...everything, draft: false }), "reviewRequested");
  assert.equal(actionOf({ review: "changes_requested", checks: "failed" }), "changesRequested");
  assert.equal(actionOf({ review: "approved", checks: "failed" }), "checksFailed");
  assert.equal(actionOf({ review: "approved", checks: "passed" }), "checksPassed");
  assert.equal(actionOf({ checks: "pending" }), "open");
});

test("mail, invitations and conflicts each suggest a step; other items suggest none", () => {
  const event = { id: "e1", title: "Standup" };
  const cases: readonly [InboxFacts, string][] = [
    [{ mail: { subject: "Hello" } }, "assistant.inbox.cards.mail.action"],
    [{ calendarInvitation: { event } }, "assistant.inbox.cards.calendar.invitationAction"],
    [{ calendarConflict: { event, other: { id: "e2" } } }, "assistant.inbox.cards.calendar.conflictAction"],
    [{ chatMessage: { chatName: "Team", text: "Ready?" } }, ""],
    [{ ownerNote: { title: "Buy milk" } }, ""],
  ];
  for (const [facts, want] of cases) assert.equal(inboxSuggestedAction({ facts }, t), want);
});
