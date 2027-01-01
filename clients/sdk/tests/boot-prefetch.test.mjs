import assert from "node:assert/strict";
import test from "node:test";
import {
  bootPrefetchDefaults,
  bootPrefetchRoutes,
  buildAssistantHomePrefetchPath,
  canonicalBootPrefetchKey,
} from "../output/boot-prefetch.js";
import { createDokodClient } from "../output/index.js";

test("computers, agents, and routerProfile boot routes match the exact SDK client reads", async () => {
  const urls = [];
  const client = createDokodClient({
    baseUrl: "https://dokod.ai",
    fetch: async (url) => {
      urls.push(url);
      return Response.json({ code: "OK", data: {}, errmsg: "" });
    },
  });
  const signal = new AbortController().signal;
  await client.computer.list(0, signal);
  await client.agentManage.listAgents(signal);
  await client.assistant.routerProfile.get(signal);
  await client.assistant.pendingItems(signal);
  assert.equal(urls.length, 4);
  assert.equal(
    canonicalBootPrefetchKey("GET", bootPrefetchRoutes.computers, "https://dokod.ai"),
    canonicalBootPrefetchKey("GET", urls[0], "https://dokod.ai"),
  );
  assert.equal(
    canonicalBootPrefetchKey("GET", bootPrefetchRoutes.agents, "https://dokod.ai"),
    canonicalBootPrefetchKey("GET", urls[1], "https://dokod.ai"),
  );
  assert.equal(
    canonicalBootPrefetchKey("GET", bootPrefetchRoutes.routerProfile, "https://dokod.ai"),
    canonicalBootPrefetchKey("GET", urls[2], "https://dokod.ai"),
  );
  assert.equal(
    canonicalBootPrefetchKey("GET", bootPrefetchRoutes.pendingItems, "https://dokod.ai"),
    canonicalBootPrefetchKey("GET", urls[3], "https://dokod.ai"),
  );
});

test("threadDirectory is the read the Tasks panel issues, so the first directory read claims it", async () => {
  const urls = [];
  const client = createDokodClient({
    baseUrl: "https://dokod.ai",
    fetch: async (url) => {
      urls.push(url);
      return Response.json({ code: "OK", data: {}, errmsg: "" });
    },
  });
  await client.thread.directory({ includeRouter: false, includePreview: true }, new AbortController().signal);
  assert.equal(urls.length, 1);
  assert.equal(
    canonicalBootPrefetchKey("GET", bootPrefetchRoutes.threadDirectory, "https://dokod.ai"),
    canonicalBootPrefetchKey("GET", urls[0], "https://dokod.ai"),
  );
});

test("canonicalBootPrefetchKey normalizes query order and rejects non-GET or cross-origin URLs", () => {
  const a = canonicalBootPrefetchKey(
    "get",
    "/v1/assistant/home?maxBodyBytes=2048&pageSize=20",
    "https://dokod.ai",
  );
  const b = canonicalBootPrefetchKey(
    "GET",
    "https://dokod.ai/v1/assistant/home?pageSize=20&maxBodyBytes=2048",
    "https://dokod.ai",
  );
  assert.equal(a, "GET /v1/assistant/home?maxBodyBytes=2048&pageSize=20");
  assert.equal(a, b);

  assert.equal(canonicalBootPrefetchKey("POST", "/v1/account", "https://dokod.ai"), null);
  assert.equal(
    canonicalBootPrefetchKey("GET", "https://evil.example/v1/account", "https://dokod.ai"),
    null,
  );
  assert.equal(canonicalBootPrefetchKey("GET", "//evil.example/v1/account", "https://dokod.ai"), null);

  // Relative order of repeated same-name query parameters must be preserved.
  const sameNameA = canonicalBootPrefetchKey(
    "GET",
    "/v1/items?z=1&tag=second&tag=first&a=0",
    "https://dokod.ai",
  );
  const sameNameB = canonicalBootPrefetchKey(
    "GET",
    "/v1/items?a=0&tag=second&z=1&tag=first",
    "https://dokod.ai",
  );
  const sameNameReversed = canonicalBootPrefetchKey(
    "GET",
    "/v1/items?a=0&tag=first&tag=second&z=1",
    "https://dokod.ai",
  );
  assert.equal(sameNameA, "GET /v1/items?a=0&tag=second&tag=first&z=1");
  assert.equal(sameNameA, sameNameB);
  assert.notEqual(sameNameA, sameNameReversed);
});
