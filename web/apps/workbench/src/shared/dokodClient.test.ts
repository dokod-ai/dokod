import assert from "node:assert/strict";
import { it } from "node:test";
import { createWebDokodClient } from "./dokodClient.ts";

function stalledGet(timeoutMs: number) {
  const transports: AbortSignal[] = [];
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const client = createWebDokodClient(async (_, init) => {
    const signal = init!.signal!;
    transports.push(signal);
    return new Response(new ReadableStream({
      start(controller) {
        body = controller;
        signal.addEventListener("abort", () => controller.error(signal.reason));
      },
    }));
  }, timeoutMs);
  return {
    get: client.account.get, transports,
    finish() {
      body.enqueue(new TextEncoder().encode(JSON.stringify({ code: "OK", errmsg: "", data: { id: "a" } })));
      body.close();
    },
  };
}

it("times out after headers and aborts the stalled GET body", { timeout: 1500 }, async () => {
  const { get, transports } = stalledGet(40);
  await assert.rejects(get(new AbortController().signal), { kind: "REQUEST_TIMEOUT" });
  assert.equal(transports[0].aborted, true);
});

it("cancels one consumer during body read without interrupting the other", { timeout: 1500 }, async () => {
  const { get, transports, finish } = stalledGet(1000);
  const caller = new AbortController();
  const first = get(caller.signal);
  const second = get(new AbortController().signal);
  await new Promise<void>(resolve => setImmediate(resolve));
  caller.abort(new Error("leave"));
  await assert.rejects(first, /leave/);
  assert.equal(transports.length, 1);
  assert.equal(transports[0].aborted, false);
  finish();
  assert.equal((await second).id, "a");
});

it("rejects old client reads before they can reach the new account's transport", async () => {
  const { clearBootApiPrefetchPool, confirmBootPrefetchAccount } = await import("./dokodClient.ts");
  let calls = 0;
  const transport = async () => {
    calls++;
    return Response.json({ code: "OK", errmsg: "", data: { id: "b" } });
  };
  confirmBootPrefetchAccount("a");
  const old = createWebDokodClient(transport);
  clearBootApiPrefetchPool();
  confirmBootPrefetchAccount("b");
  await assert.rejects(old.account.get(new AbortController().signal));
  assert.equal(calls, 0);
  const current = createWebDokodClient(transport);
  assert.equal((await current.account.get(new AbortController().signal)).id, "b");
  assert.equal(calls, 1);
  clearBootApiPrefetchPool();
});

it("still releases a live demand once the page's session has ended", async () => {
  const { clearBootApiPrefetchPool } = await import("./dokodClient.ts");
  const sent: string[] = [];
  const client = createWebDokodClient(async (input, init) => {
    sent.push(`${init!.method} ${input} ${init!.signal!.aborted}`);
    return Response.json({ code: "OK", errmsg: "", data: {} });
  });
  // The page's pagehide handlers end the session before the app gives its demands back.
  clearBootApiPrefetchPool();
  const signal = new AbortController().signal;
  await assert.rejects(client.realtime.demand("thread", "client", "lease", signal));
  await client.realtime.releaseDemand("thread", "client", "lease", signal);
  assert.deepEqual(sent, ["DELETE /v1/realtime/threads/thread/live-demand/lease?clientId=client false"]);
});

it("classifies account-session aborts as aborted telemetry rather than client network errors", async () => {
  const { clearBootApiPrefetchPool } = await import("./dokodClient.ts");
  const { receiveTelemetrySignals } = await import("./telemetry/signals.ts");
  const observations: { outcome: string; errorCode?: string }[] = [];
  receiveTelemetrySignals(null);
  receiveTelemetrySignals((signal) => {
    if (signal.name === "http_observation") {
      observations.push({ outcome: signal.detail.outcome, errorCode: signal.detail.errorCode });
    }
  });
  try {
    const client = createWebDokodClient((_input, init) => new Promise((_res, rej) => {
      init!.signal!.addEventListener("abort", () => rej(init!.signal!.reason));
    }));
    const pending = client.account.get(new AbortController().signal);
    clearBootApiPrefetchPool();
    await assert.rejects(pending);
    assert.deepEqual(observations, [{ outcome: "aborted", errorCode: undefined }]);
  } finally {
    receiveTelemetrySignals(null);
  }
});
