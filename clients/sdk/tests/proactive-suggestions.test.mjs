import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient } from "@dokod/sdk";

const signal = () => new AbortController().signal;
const clientAnswering = (envelope) => createDokodClient({ fetch: async () => Response.json(envelope) });
const read = (settings) =>
  clientAnswering({ code: "OK", data: { settings }, errmsg: "" }).assistant.proactiveSuggestions(signal());

test("proactive suggestions settings carry the schedule and last failure facts", async () => {
  const stalled = await read({ enabled: true, scheduleStalled: true, lastFailure: "assistant_not_ready" });
  assert.equal(stalled.scheduleStalled, true);
  assert.equal(stalled.lastFailure, "assistant_not_ready");

  const healthy = await read({ enabled: true });
  assert.equal(healthy.scheduleStalled, false);
  assert.equal(healthy.lastFailure, "");
});

test("running proactive suggestions now rejects with the public code", async () => {
  await clientAnswering({ code: "OK", data: {}, errmsg: "" }).assistant.runProactiveSuggestionsNow(signal());
  await assert.rejects(
    clientAnswering({ code: "PROACTIVE_REVIEW_RUNNING", data: null, errmsg: "A review is already running" })
      .assistant.runProactiveSuggestionsNow(signal()),
    { reason: "PROACTIVE_REVIEW_RUNNING" },
  );
});
