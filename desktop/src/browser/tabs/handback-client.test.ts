import assert from "node:assert/strict";
import test from "node:test";

import {
  notifyServerBrowserHandback,
  type BrowserHandbackPayload,
} from "./handback-client.ts";

const samplePayload: BrowserHandbackPayload = {
  providerSessionId: "ps_123",
  tabId: "tab-1",
  epoch: 7,
};

test("notifyServerBrowserHandback posts with session cookie and returns continued", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const result = await notifyServerBrowserHandback(
    {
      getSession: async () => ({
        dokodOrigin: "https://app.dokod.ai",
        sessionId: "sess-secret",
      }),
      fetch: async (target, init) => {
        capturedUrl = String(target);
        capturedInit = init;
        return new Response(
          JSON.stringify({
            code: "OK",
            data: { continued: true, threadId: "th_9", inputId: "browser_handback_abc" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
    samplePayload,
  );

  assert.equal(capturedUrl, "https://app.dokod.ai/v1/agent-execute/browser-handback");
  assert.equal(capturedInit?.method, "POST");
  assert.equal(capturedInit?.credentials, "omit");
  assert.equal(capturedInit?.redirect, "error");
  assert.equal(capturedInit?.cache, "no-store");
  assert.equal((capturedInit?.headers as Record<string, string>).cookie, "session_id=sess-secret");
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), samplePayload);
  assert.deepEqual(result, {
    status: "continued",
    threadId: "th_9",
    inputId: "browser_handback_abc",
  });
});

test("notifyServerBrowserHandback distinguishes not_continuable from unavailable", async () => {
  const notContinuable = await notifyServerBrowserHandback(
    {
      getSession: async () => ({ dokodOrigin: "https://app.dokod.ai", sessionId: "s" }),
      fetch: async () =>
        new Response(
          JSON.stringify({
            code: "OK",
            data: { continued: false, threadId: "th_9", reason: "thread_not_continuable" },
          }),
          { status: 200 },
        ),
    },
    samplePayload,
  );
  assert.deepEqual(notContinuable, {
    status: "not_continuable",
    threadId: "th_9",
    reason: "thread_not_continuable",
  });

  const http404 = await notifyServerBrowserHandback(
    {
      getSession: async () => ({ dokodOrigin: "https://app.dokod.ai", sessionId: "s" }),
      fetch: async () => new Response("Not Found", { status: 404 }),
    },
    samplePayload,
  );
  assert.deepEqual(http404, { status: "unavailable", reason: "http_404" });

  const http500 = await notifyServerBrowserHandback(
    {
      getSession: async () => ({ dokodOrigin: "https://app.dokod.ai", sessionId: "s" }),
      fetch: async () => new Response("err", { status: 500 }),
    },
    samplePayload,
  );
  assert.deepEqual(http500, { status: "unavailable", reason: "http_500" });

  const offline = await notifyServerBrowserHandback(
    {
      getSession: async () => ({ dokodOrigin: "https://app.dokod.ai", sessionId: "s" }),
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    },
    samplePayload,
  );
  assert.deepEqual(offline, { status: "unavailable", reason: "network_error" });

  const unauth = await notifyServerBrowserHandback(
    {
      getSession: async () => undefined,
      fetch: async () => {
        throw new Error("should not call fetch");
      },
    },
    samplePayload,
  );
  assert.deepEqual(unauth, { status: "unavailable", reason: "unauthenticated" });
});
