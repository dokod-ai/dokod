import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, DokodRequestError, DokodClientError } from "@dokod/sdk";

test("prompt debugging uses private envelope reads and supports removing just the SP override", async () => {
  const calls = [], signal = new AbortController().signal;
  const snapshot = { boundary: "model-request", system_prompt: "new SP", request: { messages: [{ role: "user", content: "hello" }] } };
  const client = createDokodClient({ fetch: async (url, init) => {
    calls.push({ url, ...init });
    return Response.json({ code: "OK", errmsg: "", data: url.endsWith("model-input") ? { snapshotJson: JSON.stringify(snapshot) } : { captureInput: true } });
  } });
  assert.deepEqual(await client.assistant.promptDebug.get(signal), { systemPrompt: null, captureInput: true });
  await client.assistant.promptDebug.save({ systemPrompt: null, captureInput: true }, signal);
  assert.deepEqual(JSON.parse(calls[1].body), { captureInput: true });
  assert.deepEqual(await client.assistant.promptDebug.input("thread", "run", signal), snapshot);
  assert.equal(calls[2].url, "/v1/assistant/prompt-debug/threads/thread/runs/run/model-input");
  assert.deepEqual(calls.map(call => call.method), ["GET", "PUT", "GET"]);
});

test("input inspection retains missing-record errors and rejects malformed snapshots", async () => {
  let data = { code: "NOT_FOUND", data: null, errmsg: "No input recorded" };
  const client = createDokodClient({ fetch: async () => Response.json(data) });
  await assert.rejects(client.assistant.promptDebug.input("s", "t", new AbortController().signal), error => error instanceof DokodRequestError && error.reason === "NOT_FOUND");
  data = { code: "OK", data: { snapshotJson: JSON.stringify({ boundary: "response", request: {} }) }, errmsg: "" };
  await assert.rejects(client.assistant.promptDebug.input("s", "t", new AbortController().signal), error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE");
});
