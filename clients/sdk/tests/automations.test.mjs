import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, DokodRequestError, DokodClientError } from "@dokod/sdk";
const signal = () => new AbortController().signal;
const input = {
  title: "Daily review",
  prompt: "Review",
  triggers: [
    { id: "scheduled", type: "cron", cron: "7 9 * * 1-6", timezone: "Asia/Singapore" },
    { id: "event", type: "github", event: "pr_updated", repositoryConnectionId: "binding", excludeDrafts: true },
  ],
  attachments: [{ resourceId: "file/one", name: "notes.txt" }],
};

test("automation triggers strip proto3 EmitUnpopulated zero values while preserving populated filters", async () => {
  const wireZeroFields = {
    cron: "",
    timezone: "",
    every: 0,
    unit: "",
    startAt: "",
    at: "",
    event: "",
    repositoryConnectionId: "",
    repository: "",
    users: [],
    branches: [],
    labels: [],
    contains: "",
    regex: "",
    reviewStates: [],
    workflows: [],
    outcomes: [],
    excludeDrafts: false,
    ignoreBaseFailures: false,
  };
  const client = createDokodClient({
    fetch: async () =>
      Response.json({
        code: "OK",
        errmsg: "",
        data: {
          id: "auto-1",
          revision: "2",
          title: "Issue watcher",
          prompt: "Inspect issue",
          triggers: [
            {
              ...wireZeroFields,
              id: "tr-cleared",
              type: "github",
              event: "issue_opened",
              repositoryConnectionId: "conn-1",
              repository: "dokod-ai/dokod",
            },
            {
              ...wireZeroFields,
              id: "tr-space",
              type: "github",
              event: "pr_comment_created",
              repositoryConnectionId: "conn-1",
              contains: "   ",
              regex: "^/review ",
              users: ["alice"],
              excludeDrafts: true,
            },
            {
              ...wireZeroFields,
              id: "tr-cron",
              type: "cron",
              cron: "0 9 * * *",
              timezone: "UTC",
            },
            {
              ...wireZeroFields,
              id: "tr-interval",
              type: "interval",
              every: 2,
              unit: "hours",
              startAt: "2026-03-09T13:00:00Z",
            },
            {
              ...wireZeroFields,
              id: "tr-once",
              type: "once",
              at: "2030-03-09T14:00:00Z",
            },
          ],
        },
      }),
  });

  const got = await client.automation.get("auto-1", signal());
  assert.deepEqual(got.triggers, [
    {
      id: "tr-cleared",
      type: "github",
      event: "issue_opened",
      repositoryConnectionId: "conn-1",
      repository: "dokod-ai/dokod",
    },
    {
      id: "tr-space",
      type: "github",
      event: "pr_comment_created",
      repositoryConnectionId: "conn-1",
      contains: "   ",
      regex: "^/review ",
      users: ["alice"],
      excludeDrafts: true,
    },
    {
      id: "tr-cron",
      type: "cron",
      cron: "0 9 * * *",
      timezone: "UTC",
    },
    {
      id: "tr-interval",
      type: "interval",
      every: 2,
      unit: "hours",
      startAt: "2026-03-09T13:00:00Z",
    },
    {
      id: "tr-once",
      type: "once",
      at: "2030-03-09T14:00:00Z",
    },
  ]);
  assert.equal("contains" in got.triggers[0], false);
  assert.equal("users" in got.triggers[0], false);
  assert.equal("excludeDrafts" in got.triggers[0], false);
  assert.equal("cron" in got.triggers[0], false);
});
