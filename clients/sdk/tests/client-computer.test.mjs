import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient } from "@dokod/sdk";

const content = [{ type: "text", text: "打开网页" }];

/** The body of every message a client sends, by path. */
async function sent(clientComputerId) {
  const bodies = {};
  const client = createDokodClient({
    clientComputerId,
    fetch: async (path, init) => {
      bodies[path] = JSON.parse(init.body);
      return Response.json({ code: "OK", errmsg: "", data: {
        threadId: "t", inputId: "i", state: "queued", status: "preparing",
        routerConversationId: "t", queuedInput: { threadId: "t", inputId: "i", state: "queued" },
      } });
    },
  });
  const { signal } = new AbortController();
  // Only what was sent matters here, not how the reply reads.
  await Promise.allSettled([
    client.agentExecute.submit("t", "i", content, signal),
    client.agentExecute.acceptInput("t", "i", content, signal),
    client.agentExecute.steer("r", "i", content, signal),
    client.assistant.sendInput("t", "i", content, signal),
    client.assistant.steer("r", "i", content, signal),
    client.assistant.steerQueuedInput("i", "1", "queued", signal),
  ]);
  return bodies;
}

const messages = [
  "/v1/agent-execute/threads/t/runs",
  "/v1/agent-execute/threads/t/queued-inputs",
  "/v1/agent-execute/runs/r/steer",
  "/v1/assistant/inputs",
  "/v1/assistant/runs/r/steer",
];

test("every message sent from dokod.app says which Mac it came from", async () => {
  const bodies = await sent(async () => "cmp_mac");
  assert.deepEqual(messages.map(path => bodies[path]?.clientComputerId), messages.map(() => "cmp_mac"));
  assert.equal("clientComputerId" in bodies["/v1/assistant/runs/queued/steer"], false, "the queued message already says it");
});

test("everywhere else the field is absent", async () => {
  for (const none of [undefined, async () => undefined]) {
    const bodies = await sent(none);
    for (const path of messages) assert.equal("clientComputerId" in bodies[path], false, path);
  }
});
