import assert from "node:assert/strict";
import { test } from "node:test";
import { DokodClientError, DokodServerError } from "@dokod/sdk";
import { bindOperations, createDokodRequest } from "../output/transport/http.js";

const envelope = (code, data = null, errmsg = "") => Response.json({ code, data, errmsg });

test("reads use the supplied fetch transport, same-origin identity and cancellation", async () => {
  const signal = new AbortController().signal;
  const calls = [];
  const request = createDokodRequest(async (...args) => {
    calls.push(args);
    return envelope("OK", { workspaces: [] });
  });
  assert.deepEqual(await request("/v1/workspaces", signal), { workspaces: [] });
  assert.deepEqual(calls, [["/v1/workspaces", {
    method: "GET", credentials: "same-origin", cache: "no-store", signal,
  }]]);
});

test("writes serialize JSON once and return the envelope's data", async () => {
  const signal = new AbortController().signal;
  const calls = [];
  const request = createDokodRequest(async (...args) => {
    calls.push(args);
    return envelope("OK", { id: "workspace-1" });
  });
  assert.deepEqual(await request("/v1/workspaces", signal, "POST", { name: "Project" }), { id: "workspace-1" });
  assert.deepEqual(calls, [["/v1/workspaces", {
    method: "POST", credentials: "same-origin", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" }, body: '{"name":"Project"}',
  }]]);
});

test("a handled failure carries its code; only unconfirmed writes are uncertain", async () => {
  for (const [code, unconfirmed] of [["COMPUTER_UNAVAILABLE", false], ["REQUEST_TIMEOUT", false], ["INTERNAL", true], ["UNKNOWN", true]]) {
    const request = createDokodRequest(async () => envelope(code, null, "Cloud Computer unavailable"));
    for (const method of ["GET", "POST"]) {
      await assert.rejects(request("/v1/workspaces", new AbortController().signal, method), (error) => {
        assert.ok(error instanceof DokodServerError);
        assert.equal(error.message, "Cloud Computer unavailable");
        assert.equal(error.status, 200);
        assert.equal(error.reason, code);
        assert.equal("kind" in error, false);
        assert.equal(error.uncertain, method === "POST" && unconfirmed);
        return true;
      });
    }
  }
});

test("network failures do not retry and mark only writes as unconfirmed", async () => {
  let calls = 0;
  const request = createDokodRequest(async () => { calls++; throw new Error("offline"); });
  for (const method of ["GET", "POST"]) {
    await assert.rejects(request("/v1/workspaces", new AbortController().signal, method), (error) => {
      assert.ok(error instanceof DokodClientError);
      assert.equal(error.kind, "NETWORK_UNCONFIRMED");
      assert.equal("reason" in error, false);
      assert.equal(error.status, 0);
      assert.equal(error.uncertain, method === "POST");
      return true;
    });
  }
  assert.equal(calls, 2);
});

test("caller cancellation preserves the caller's reason", async () => {
  const controller = new AbortController();
  const reason = new Error("Scope disposed");
  const request = createDokodRequest(async () => {
    controller.abort(reason);
    throw new Error("Fetch aborted");
  });
  await assert.rejects(request("/v1/workspaces", controller.signal), (error) => error === reason);
});

test("caller cancellation while reading the response body preserves the caller's reason", async () => {
  const controller = new AbortController();
  const reason = new Error("Scope disposed");
  const request = createDokodRequest(async () => new Response(new ReadableStream({
    pull(stream) {
      controller.abort(reason);
      stream.error(reason);
    },
  }, { highWaterMark: 0 })));
  await assert.rejects(request("/v1/workspaces", controller.signal, "POST"), error => error === reason);
});

test("a reply that is not an envelope is unreadable and leaves writes unconfirmed", async () => {
  for (const [status, body] of [[200, "not JSON"], [200, '{"workspaces":[]}'], [502, "Bad Gateway"]]) {
    const request = createDokodRequest(async () => new Response(body, { status }));
    for (const method of ["GET", "POST"]) {
      await assert.rejects(request("/v1/workspaces", new AbortController().signal, method), (error) => {
        assert.ok(error instanceof DokodClientError);
        assert.equal(error.status, status);
        assert.equal(error.kind, "INVALID_RESPONSE");
        assert.equal(error.uncertain, method === "POST");
        return true;
      });
    }
  }
});

test("a handled failure with an empty message keeps its code off the display text", async () => {
  const request = createDokodRequest(async () => envelope("UNAVAILABLE", null, "  "));
  await assert.rejects(request("/v1/workspaces", new AbortController().signal, "POST"), (error) => {
    assert.ok(error instanceof DokodServerError);
    assert.equal(error.message, "Request failed");
    assert.equal(error.reason, "UNAVAILABLE");
    return true;
  });
});

test("non-serializable request body fails with INVALID_INPUT without calling fetch", async () => {
  let called = 0;
  const request = createDokodRequest(async () => {
    called++;
    return envelope("OK", {});
  });
  const circular = {};
  circular.self = circular;
  for (const body of [circular, () => {}]) {
    await assert.rejects(request("/v1/workspaces", new AbortController().signal, "POST", body), (error) => {
      assert.ok(error instanceof DokodClientError);
      assert.equal(error.kind, "INVALID_INPUT");
      assert.equal(error.uncertain, false);
      return true;
    });
  }
  assert.equal(called, 0);
});


test("a disconnected response body preserves the uncertain write outcome", async () => {
  const request = createDokodRequest(async () => new Response(new ReadableStream({
    start(controller) { controller.error(new TypeError("connection closed")); },
  })));
  await assert.rejects(request("/v1/workspaces", new AbortController().signal, "POST"), error =>
    error instanceof DokodClientError && error.kind === "NETWORK_UNCONFIRMED" && error.uncertain);
});

test("bindOperations interpolates encoded path params and rejects missing ones before fetch", async () => {
  const calls = [];
  const bind = bindOperations(createDokodRequest(async (path, init) => {
    calls.push({ path, method: init.method });
    return envelope("OK", { id: "ok" });
  }));
  const getItem = bind("GET", "/v1/items/{itemId}/assets/{assetId}");
  assert.deepEqual(
    await getItem(new AbortController().signal, { path: { itemId: "a/b", assetId: "c?d" } }),
    { id: "ok" },
  );
  assert.deepEqual(calls, [{ path: "/v1/items/a%2Fb/assets/c%3Fd", method: "GET" }]);

  await assert.rejects(
    getItem(new AbortController().signal, { path: { itemId: "a" } }),
    error => error instanceof DokodClientError && error.kind === "INVALID_INPUT" && error.uncertain === false,
  );
  assert.equal(calls.length, 1);
});

test("bindOperations encodes scalar and array query params while omitting undefined", async () => {
  const paths = [];
  const bind = bindOperations(createDokodRequest(async path => {
    paths.push(path);
    return envelope("OK", {});
  }));
  const list = bind("GET", "/v1/items");
  await list(new AbortController().signal, {
    query: { state: "active", omitted: undefined, tag: ["a b", "c"], limit: 10 },
  });
  assert.deepEqual(paths, ["/v1/items?state=active&tag=a+b&tag=c&limit=10"]);
});

test("bindOperations rejects non-object OK data with write-aware uncertainty", async () => {
  for (const data of [null, [], "text", 42]) {
    const bind = bindOperations(createDokodRequest(async () => envelope("OK", data)));
    const read = bind("GET", "/v1/items");
    const postQuery = bind("POST", "/v1/items/query");
    const mutate = bind("POST", "/v1/items");

    await assert.rejects(
      read(new AbortController().signal),
      error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE" && error.uncertain === false,
    );
    await assert.rejects(
      postQuery(new AbortController().signal, { readOnly: true }),
      error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE" && error.uncertain === false,
    );
    await assert.rejects(
      mutate(new AbortController().signal, { body: {} }),
      error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE" && error.uncertain === true,
    );
  }
});

test("bindOperations preserves defaults when input fields are undefined and avoids leaking input keys", async () => {
  const seen = [];
  const bind = bindOperations(
    async (path, _signal, method, body, options) => {
      seen.push({ path, method, body, options });
      return { ok: true };
    },
    { timeoutMs: 5_000, headers: { "X-Default": "1", "X-Override": "old" }, redirect: "error", readOnly: true },
  );
  const op = bind("POST", "/v1/items/{id}");
  await op(new AbortController().signal, {
    path: { id: "1" },
    query: { q: "x" },
    body: { name: "n" },
    timeoutMs: undefined,
    headers: { "X-Override": "new", "X-Extra": "2" },
    redirect: undefined,
    readOnly: undefined,
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].path, "/v1/items/1?q=x");
  assert.deepEqual(seen[0].body, { name: "n" });
  assert.deepEqual(seen[0].options, {
    timeoutMs: 5_000,
    headers: { "X-Default": "1", "X-Override": "new", "X-Extra": "2" },
    redirect: "error",
    readOnly: true,
    keepalive: undefined,
  });
  assert.equal("path" in seen[0].options, false);
  assert.equal("query" in seen[0].options, false);
  assert.equal("body" in seen[0].options, false);
});

test("a server error keeps the envelope's data, and a plan limit reads from it", async () => {
  const { planLimitOf } = await import("@dokod/sdk");
  const limit = { kind: "running", plan: "free", limit: 1, requiredPlan: "lite", requiredLimit: 2 };
  const request = createDokodRequest(async () => envelope("PLAN_LIMIT_REACHED", limit, "limit"));
  const error = await request("/v1/computers", new AbortController().signal, "POST", {}).catch(e => e);
  assert.ok(error instanceof DokodServerError);
  assert.deepEqual(error.data, limit);
  assert.deepEqual(planLimitOf(error), limit);
  assert.equal(planLimitOf(new DokodServerError("x", 200, "PLAN_LIMIT_REACHED")), null);
  assert.equal(planLimitOf(new DokodServerError("x", 200, "PLAN_LIMIT_REACHED", false, { kind: "mars" })), null);
  assert.deepEqual(planLimitOf(new DokodServerError("x", 200, "PLAN_LIMIT_REACHED", false, { kind: "spec", plan: "free", limit: 2, requiredPlan: "plus", requiredLimit: 8 })),
    { kind: "spec", plan: "free", limit: 2, requiredPlan: "plus", requiredLimit: 8 });
  assert.equal(planLimitOf(new DokodServerError("x", 200, "RESOURCE_EXHAUSTED", false, limit)), null);
  const plain = createDokodRequest(async () => envelope("NOT_FOUND"));
  assert.equal((await plain("/v1/x", new AbortController().signal).catch(e => e)).data, null);
});

test("a plan refusal names the upgrade page and the limit that refused it", async () => {
  const {
    DOKOD_ERROR_REASONS,
    PLAN_UPGRADE_REASONS,
    UNCONFIRMED_ERROR_REASONS,
    isDokodErrorReason,
    planRefusalOf,
    planUpgradeUrl,
    unconfirmedCode,
  } = await import("@dokod/sdk");
  assert.equal(planUpgradeUrl, "https://dokod.ai/profile/plan");
  assert.ok(DOKOD_ERROR_REASONS.includes("PLAN_LIMIT_REACHED"));
  assert.equal(isDokodErrorReason("PLAN_LIMIT_REACHED"), true);
  assert.equal(isDokodErrorReason("DEADLINE_EXCEEDED"), false);
  assert.deepEqual([...PLAN_UPGRADE_REASONS], [
    "COMPUTER_QUOTA_EXHAUSTED",
    "PLAN_LIMIT_REACHED",
    "CLOUD_COMPUTER_MEMBERS_ONLY",
  ]);
  assert.deepEqual([...UNCONFIRMED_ERROR_REASONS], ["UNKNOWN", "INTERNAL"]);
  assert.equal(unconfirmedCode("UNKNOWN"), true);
  assert.equal(unconfirmedCode("INTERNAL"), true);
  assert.equal(unconfirmedCode("DEADLINE_EXCEEDED"), false);
  const limit = { kind: "running", plan: "free", limit: 1, requiredPlan: "lite", requiredLimit: 2 };
  const limited = await createDokodRequest(async () => envelope("PLAN_LIMIT_REACHED", limit, "limit"))("/v1/computers", new AbortController().signal, "POST", {}).catch(e => e);
  assert.equal(limited.upgradeUrl, planUpgradeUrl);
  assert.deepEqual(planRefusalOf(limited), { reason: "PLAN_LIMIT_REACHED", upgradeUrl: planUpgradeUrl, planLimit: limit });
  const quota = await createDokodRequest(async () => envelope("COMPUTER_QUOTA_EXHAUSTED"))("/v1/computers", new AbortController().signal, "POST", {}).catch(e => e);
  assert.equal(quota.upgradeUrl, planUpgradeUrl);
  assert.deepEqual(planRefusalOf(quota), { reason: "COMPUTER_QUOTA_EXHAUSTED", upgradeUrl: planUpgradeUrl, planLimit: null });
  const membersOnly = await createDokodRequest(async () => envelope("CLOUD_COMPUTER_MEMBERS_ONLY"))("/v1/computers", new AbortController().signal, "POST", {}).catch(e => e);
  assert.equal(membersOnly.upgradeUrl, planUpgradeUrl);
  assert.deepEqual(planRefusalOf(membersOnly), { reason: "CLOUD_COMPUTER_MEMBERS_ONLY", upgradeUrl: planUpgradeUrl, planLimit: null });
  const other = new DokodServerError("x", 200, "RESOURCE_EXHAUSTED");
  assert.equal(other.upgradeUrl, null);
  assert.equal(planRefusalOf(other), null);
  assert.equal(planRefusalOf(new Error("x")), null);
});

test("bindOperations reports ok, client/server errors, and aborts with raw OpenAPI templates", async () => {
  const seen = [];
  const makeBind = (fetcher, defaults) =>
    bindOperations(createDokodRequest(fetcher), defaults, (obs) => seen.push(obs));

  // 1. OK with interpolated path and query — template must stay un-interpolated.
  const okOp = makeBind(async () => new Response(JSON.stringify({ code: "OK", data: { ok: true }, errmsg: "" }), { status: 201 }))(
    "get",
    "/v1/threads/{id}/conversation",
  );
  await okOp(new AbortController().signal, { path: { id: "thr_secret_123" }, query: { cursor: "tok_abc" } });

  // 2. Server error on write (uncertain when INTERNAL).
  const srvErrOp = makeBind(async () => envelope("INTERNAL", null, "boom"))("POST", "/v1/threads/{id}/messages");
  await assert.rejects(srvErrOp(new AbortController().signal, { path: { id: "thr_1" }, body: { text: "hi" } }));

  // 3. Client error: network failure.
  const netErrOp = makeBind(async () => { throw new Error("socket hang up"); })("GET", "/v1/account");
  await assert.rejects(netErrOp(new AbortController().signal));

  // 4. Client error: timeout.
  const timeoutOp = makeBind(async (_p, init) => new Promise((_res, rej) => {
    init.signal.addEventListener("abort", () => rej(new Error("aborted")));
  }))("POST", "/v1/computers");
  await assert.rejects(timeoutOp(new AbortController().signal, { timeoutMs: 5 }));

  // 5. Client error: invalid non-JSON gateway response.
  const badJsonOp = makeBind(async () => new Response("<html>502</html>", { status: 502 }))("GET", "/v1/assistant/home");
  await assert.rejects(badJsonOp(new AbortController().signal));

  // 6. Caller abort.
  const controller = new AbortController();
  const abortOp = makeBind(async () => {
    controller.abort(new Error("navigated"));
    throw new Error("aborted");
  })("GET", "/v1/automations");
  await assert.rejects(abortOp(controller.signal));

  assert.equal(seen.length, 6);
  for (const obs of seen) {
    assert.equal(typeof obs.durationMs, "number");
    assert.ok(obs.durationMs >= 0);
  }
  assert.deepEqual(
    seen.map(({ method, template, status, outcome, errorSource, errorCode, isWrite, uncertain }) => ({
      method, template, status, outcome, errorSource, errorCode, isWrite, uncertain,
    })),
    [
      { method: "GET", template: "/v1/threads/{id}/conversation", status: 201, outcome: "ok", errorSource: undefined, errorCode: undefined, isWrite: false, uncertain: false },
      { method: "POST", template: "/v1/threads/{id}/messages", status: 200, outcome: "error", errorSource: "server", errorCode: "INTERNAL", isWrite: true, uncertain: true },
      { method: "GET", template: "/v1/account", status: 0, outcome: "error", errorSource: "client", errorCode: "NETWORK_UNCONFIRMED", isWrite: false, uncertain: false },
      { method: "POST", template: "/v1/computers", status: 0, outcome: "error", errorSource: "client", errorCode: "REQUEST_TIMEOUT", isWrite: true, uncertain: true },
      { method: "GET", template: "/v1/assistant/home", status: 502, outcome: "error", errorSource: "client", errorCode: "INVALID_RESPONSE", isWrite: false, uncertain: false },
      { method: "GET", template: "/v1/automations", status: 0, outcome: "aborted", errorSource: undefined, errorCode: undefined, isWrite: false, uncertain: false },
    ],
  );
  // Observer errors must never break SDK calls.
  const throwingOp = bindOperations(
    createDokodRequest(async () => envelope("OK", { ok: true })),
    undefined,
    () => { throw new Error("observer crash"); },
  )("GET", "/v1/account");
  assert.deepEqual(await throwingOp(new AbortController().signal), { ok: true });

  // Host-level AbortError (e.g. session abort / boot batch discard while caller signal is not aborted)
  // must report outcome="aborted" rather than false NETWORK_UNCONFIRMED telemetry, while preserving caller rejection.
  const hostAbortSeen = [];
  const hostAbortOp = bindOperations(
    createDokodRequest(async () => { throw new DOMException("Session aborted", "AbortError"); }),
    undefined,
    (obs) => hostAbortSeen.push(obs),
  )("GET", "/v1/account");
  await assert.rejects(hostAbortOp(new AbortController().signal), (error) => {
    assert.ok(error instanceof DokodClientError);
    assert.equal(error.kind, "NETWORK_UNCONFIRMED");
    return true;
  });
  assert.equal(hostAbortSeen.length, 1);
  assert.equal(hostAbortSeen[0].outcome, "aborted");
});
