import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, DokodRequestError, DokodClientError, DokodServerError, agentChangeRefusal } from "@dokod/sdk";

const signal = () => new AbortController().signal;
const ok = (data) => Response.json({ code: "OK", data, errmsg: "" });
const receipt = (status, extra = {}) => ({ id: "upload/1", status, ...extra });
const grant = {
  method: "PUT",
  url: "https://objects.example/object?signed=1",
  headers: { "x-upload": "part" },
};

test("a live-demand release outlives the page that sends it", async () => {
  const calls = [];
  const client = createDokodClient({
    fetch: async (url, init) => {
      calls.push([url, init]);
      return Response.json({ code: "OK", data: { expiresAt: "2026-12-28T00:10:00Z" }, errmsg: "" });
    },
  });
  await client.realtime.demand("thread", "client", "lease", signal());
  await client.realtime.releaseDemand("thread", "client", "lease", signal());
  assert.deepEqual(calls.map(([url, init]) => [init.method, url, init.keepalive]), [
    ["POST", "/v1/realtime/threads/thread/live-demand", undefined],
    ["DELETE", "/v1/realtime/threads/thread/live-demand/lease?clientId=client", true],
  ]);
});

test("installation action reads retain Cloud Computer deadlines and never compensate for an unavailable Cloud Computer", async () => {
  const action = { id: "action", agentKey: "codex", kind: "install", state: "pending", phase: "downloading", expiresAt: "2026-11-15T00:00:00Z", errorCode: "" };
  const replies = [
    { code: "OK", data: { actions: [action] }, errmsg: "" },
    { code: "UNIMPLEMENTED", data: null, errmsg: "" },
    { code: "COMPUTER_UNAVAILABLE", data: null, errmsg: "" },
    { code: "INTERNAL", data: null, errmsg: "" },
  ];
  const calls = [];
  const client = createDokodClient({ fetch: async (url, init) => { calls.push([url, init.method]); return Response.json(replies.shift()); } });
  assert.deepEqual(await client.agentManage.installationActions("w/1", signal()), [action]);
  assert.deepEqual(await client.agentManage.installationActions("w/1", signal()), []);
  await assert.rejects(client.agentManage.installationActions("w/1", signal()), { reason: "COMPUTER_UNAVAILABLE", uncertain: false });
  await assert.rejects(client.agentManage.installationActions("w/1", signal()), { reason: "INTERNAL" });
  assert.deepEqual(calls, Array.from({ length: 4 }, () => ["/v1/agent-manage/installation-actions?computerId=w%2F1", "GET"]));
});

test("catalogs reject malformed collections while preserving valid empty observations", async () => {
  const client = createDokodClient({
    fetch: async () => ok({ modelSources: {} }),
  });
  await assert.rejects(client.agentManage.agentSources("w", "codex", signal()), {
    kind: "INVALID_RESPONSE",
  });
  const empty = createDokodClient({ fetch: async () => ok({}) });
  assert.deepEqual(
    await empty.agentManage.sourceModels("w", "codex", "source", false, signal()),
    { models: [], cached: false, observedAt: "", defaultModelId: "" },
  );
});

test("computer list returns each inline metrics result in a single read", async () => {
  const calls = [];
  const client = createDokodClient({
    fetch: async (url, init) => {
      calls.push([url, init.method]);
      return ok({
        computers: [
          {
            computerId: "paused",
            kind: "cloud",
            metrics: {
              computerId: "paused",
              available: true,
              observationOrigin: "snapshot",
              stale: true,
              observation: {
                sampledAtUnixMs: "1000",
                cpuCount: 2,
                cpuUsedPct: 12.5,
                memUsedBytes: "100",
                memTotalBytes: "200",
                memCacheBytes: "10",
                diskUsedBytes: "500",
                diskTotalBytes: "1000",
              },
            },
          },
          {
            computerId: "ready",
            kind: "cloud",
            metrics: { computerId: "ready", available: false, unavailableReason: "no_observation" },
          },
          { computerId: "unattached", kind: "local" },
        ],
        hasMore: true,
      });
    },
  });
  const page = await client.computer.list(0, signal());
  assert.equal(page.hasMore, true);
  assert.deepEqual(page.computers.map(({ computerId, metrics }) => [computerId, metrics]), [
    ["paused", {
      available: true,
      observationOrigin: "snapshot",
      stale: true,
      observation: {
        sampledAt: 1000,
        cpuCount: 2,
        cpuUsedPct: 12.5,
        memoryUsed: 100,
        memoryTotal: 200,
        memoryCache: 10,
        diskUsed: 500,
        diskTotal: 1000,
      },
    }],
    ["ready", { available: false, reason: "no_observation" }],
    ["unattached", undefined],
  ]);
  assert.deepEqual(calls, [["/v1/computer?limit=100&offset=0", "GET"]]);
});

test("thread upload batches part grants, transfers parts without dokod identity, and registers only the verified resource", async () => {
  const order = [],
    received = new Map(),
    multipartProgress = [],
    progress = [];
  const controller = new AbortController();
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      assert.equal(new URL(url).origin, "https://dokod.example");
      assert.equal(init.signal.aborted, controller.signal.aborted);
      const path = new URL(url).pathname;
      order.push(path);
      if (path === "/v1/uploads") {
        assert.deepEqual(JSON.parse(init.body), {
          consumer: "files",
          sizeBytes: "6",
          contentType: "text/plain",
          sha256:
            "bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721",
        });
        return ok(
          receipt("pending", {
            transfer: { mode: "multipart", partSizeBytes: "3", partCount: 2 },
          }),
        );
      }
      if (path.endsWith("/grants")) {
        const parts = JSON.parse(init.body).parts;
        assert.deepEqual(parts.map((p) => p.partNumber), [1, 2]);
        for (const part of parts) assert.match(part.sha256, /^[a-f0-9]{64}$/);
        return ok({
          grants: parts.map((part) => ({
            ...grant,
            partNumber: part.partNumber,
            url: grant.url + "&part=" + part.partNumber,
          })),
        });
      }
      if (path.endsWith("/complete")) {
        assert.deepEqual(JSON.parse(init.body), { sha256: "bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721" });
        return ok(receipt("completed", { resource: { id: "verified" } }));
      }
      assert.fail(`unexpected path: ${path}`);
    },
    transferFetch: async (url, init) => {
      order.push("transfer");
      const parsed = new URL(url);
      assert.equal(parsed.origin, "https://objects.example");
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.equal(init.signal.aborted, controller.signal.aborted);
      assert.deepEqual(init.headers, grant.headers);
      received.set(parsed.searchParams.get("part"), await init.body.text());
      return new Response(null, { status: 200 });
    },
  });
  const file = new Blob(["abcdef"], { type: "text/plain" });
  assert.equal(
    await client.upload.file(file, controller.signal, (percent) =>
      multipartProgress.push(percent),
    ),
    "verified",
  );
  assert.deepEqual([received.get("1"), received.get("2")], ["abc", "def"]);
  assert.deepEqual(order, [
    "/v1/uploads",
    "/v1/uploads/upload%2F1/grants",
    "transfer",
    "transfer",
    "/v1/uploads/upload%2F1/complete",
  ]);
  assert.deepEqual(multipartProgress, [50, 100]);
  // Single-part uploads report progress and resolve to the verified resource ID.
  const resources = createDokodClient({
    fetch: async (url) =>
      ok(
        url.endsWith("/complete")
          ? receipt("completed", { resource: { id: "resource" } })
          : receipt("pending", {
              transfer: { mode: "single", partCount: 1 },
              grant,
            }),
      ),
    transferFetch: async () => new Response(null),
  });
  assert.equal(
    await resources.upload.file(file, signal(), (percent) =>
      progress.push(percent),
    ),
    "resource",
  );
  assert.deepEqual(progress, [100]);
});

test("upload short-circuits when server completes deduplicated upload on create", async () => {
  const calls = [];
  const progress = [];
  let createdId = "";
  let transferCalls = 0;
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url) => {
      const path = new URL(url).pathname;
      calls.push(path);
      assert.equal(path, "/v1/uploads");
      return ok(
        receipt("completed", {
          id: "dedup-upload",
          transfer: { mode: "single", partSizeBytes: "0", partCount: 1 },
          resource: { id: "dedup-upload" },
        }),
      );
    },
    transferFetch: async () => {
      transferCalls++;
      return new Response(null, { status: 200 });
    },
  });
  const file = new Blob(["abcdef"], { type: "text/plain" });
  const resourceId = await client.upload.file(
    file,
    signal(),
    (percent) => progress.push(percent),
    "files",
    undefined,
    (id) => {
      createdId = id;
    },
  );
  assert.equal(resourceId, "dedup-upload");
  assert.equal(createdId, "dedup-upload");
  assert.equal(transferCalls, 0);
  assert.deepEqual(calls, ["/v1/uploads"]);
  assert.deepEqual(progress, [100]);

  // Malformed completed create response without resource.id fails fast without calling /grants.
  const badCalls = [];
  const badClient = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url) => {
      badCalls.push(new URL(url).pathname);
      return ok(receipt("completed", { id: "dedup-bad", resource: undefined }));
    },
    transferFetch: async () => {
      throw new Error("transferFetch must not be called");
    },
  });
  await assert.rejects(
    () => badClient.upload.file(file, signal()),
    (err) => err?.kind === "INVALID_RESPONSE" && err?.uncertain === true,
  );
  assert.deepEqual(badCalls, ["/v1/uploads"]);

  // Aborting inside onCreated stops before reporting 100% progress or resolving.
  const abortController = new AbortController();
  const abortedProgress = [];
  await assert.rejects(
    () =>
      client.upload.file(
        file,
        abortController.signal,
        (percent) => abortedProgress.push(percent),
        "files",
        undefined,
        () => abortController.abort(new DOMException("Aborted", "AbortError")),
      ),
    (err) => err?.name === "AbortError",
  );
  assert.deepEqual(abortedProgress, []);
});

test("failed transfers and canceled verification never report an attachment or retry a write", async () => {
  for (const cancelVerification of [false, true]) {
    const controller = new AbortController(),
      paths = [];
    const reason = new Error("host disposed");
    const client = createDokodClient({
      fetch: async (url) => {
        paths.push(url);
        if (url.endsWith("/complete")) {
          queueMicrotask(() => controller.abort(reason));
          return ok(receipt("completing"));
        }
        return ok(
          receipt("pending", {
            transfer: { mode: "single", partCount: 1 },
            grant,
          }),
        );
      },
      transferFetch: async () =>
        new Response(null, { status: cancelVerification ? 200 : 503 }),
    });
    await assert.rejects(
      client.upload.file(new Blob(["x"]), controller.signal),
      (error) => {
        if (cancelVerification) assert.equal(error, reason);
        else assert.equal(error.kind, "UPLOAD_TRANSFER_FAILED");
        return true;
      },
    );
    assert.deepEqual(
      paths,
      cancelVerification
        ? ["/v1/uploads", "/v1/uploads/upload%2F1/complete"]
        : ["/v1/uploads"],
    );
  }
});

test("canceling an upload before completion aborts the pending upload record on the server", async () => {
  const controller = new AbortController();
  const paths = [];
  const abortSettled = Promise.withResolvers();
  const reason = new Error("attachment removed");
  const client = createDokodClient({
    fetch: async (url) => {
      paths.push(url);
      if (url.endsWith("/abort")) {
        abortSettled.resolve();
        return ok(receipt("canceled"));
      }
      return ok(
        receipt("pending", {
          transfer: { mode: "single", partCount: 1 },
          grant,
        }),
      );
    },
    transferFetch: async (_url, init) => {
      return await new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
        queueMicrotask(() => controller.abort(reason));
      });
    },
  });
  await assert.rejects(
    client.upload.file(new Blob(["x"]), controller.signal),
    (error) => error === reason,
  );
  await abortSettled.promise;
  assert.deepEqual(paths, ["/v1/uploads", "/v1/uploads/upload%2F1/abort"]);
});

test("native fetch callbacks are called without a foreign receiver on both authenticated and transfer channels", async () => {
  let transfers = 0;
  const client = createDokodClient({
    fetch: async function (url) {
      assert.equal(this, undefined);
      return ok(
        url.endsWith("/complete")
          ? receipt("completed", { resource: { id: "resource" } })
          : receipt("pending", {
              transfer: { mode: "single", partCount: 1 },
              grant,
            }),
      );
    },
    transferFetch: async function () {
      assert.equal(this, undefined);
      transfers++;
      return new Response(null);
    },
  });
  assert.equal(
    await client.upload.file(new Blob(["x"]), signal()),
    "resource",
  );
  assert.equal(transfers, 1);
});

test("Computer metadata errors, unknown kinds and mismatched targets stay explicit", async () => {
  for (const response of [
    () => ok({ computerId: 'different', kind: 'cloud', name: 'wrong' }),
    () => ok({ computerId: 'bound', kind: 'workspace' }),
    () => Response.json({ code: 'UNAVAILABLE', data: null, errmsg: '' }),
  ]) {
    const client = createDokodClient({ fetch: async () => response() });
    await assert.rejects(client.computer.get('bound', signal()), DokodRequestError);
  }
});

test("Agent changes send interrupt explicitly and expose the Server's refusal codes", async () => {
  const calls = [];
  const refusals = [
    { code: "AGENT_BUSY", data: null, errmsg: "busy" },
  ];
  const client = createDokodClient({
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, body: init.body === undefined ? undefined : JSON.parse(init.body) });
      const refusal = refusals.shift();
      if (refusal) return Response.json(refusal);
      return ok({ agentKey: "codex" });
    },
  });
  const busy = await client.agentManage.install("w/1", "codex", signal()).catch((error) => error);
  assert.deepEqual(agentChangeRefusal(busy), { code: "AGENT_BUSY" });
  assert.equal(busy.uncertain, false);
  await client.agentManage.install("w/1", "codex", signal(), { interrupt: true });
  await client.agentManage.uninstall("w/1", "codex", signal());
  await client.agentManage.uninstall("w/1", "codex", signal(), { interrupt: true });
  await client.agentManage.logoutAgentAccount("w/1", "codex", signal(), { interrupt: true });
  await client.agentManage.startAgentLogin("w/1", "codex", "device", signal());
  assert.deepEqual(calls, [
    { url: "/v1/agent-manage/installation", method: "PUT", body: { computerId: "w/1", agentKey: "codex", interrupt: false } },
    { url: "/v1/agent-manage/installation", method: "PUT", body: { computerId: "w/1", agentKey: "codex", interrupt: true } },
    { url: "/v1/agent-manage/installation?computerId=w%2F1&agentKey=codex", method: "DELETE", body: undefined },
    { url: "/v1/agent-manage/installation?computerId=w%2F1&agentKey=codex&interrupt=true", method: "DELETE", body: undefined },
    { url: "/v1/agent-manage/official-account/logout", method: "POST", body: { computerId: "w/1", agentKey: "codex", interrupt: true } },
    { url: "/v1/agent-manage/official-account/logins", method: "POST", body: { computerId: "w/1", agentKey: "codex", methodId: "device", interrupt: false } },
  ]);
  assert.deepEqual(agentChangeRefusal(new DokodServerError("busy", 409, "AGENT_BUSY")), { code: "AGENT_BUSY" });
  assert.equal(agentChangeRefusal(new DokodServerError("other", 409, "ABORTED")), null);
  assert.equal(agentChangeRefusal(new Error("plain")), null);
});

test("resource upload reports upload id via onCreated and separates terminal failure from invalid response", async () => {
  for (const [status, failureCode, wantReason, wantUncertain] of [
    ["failed", "UPLOAD_CHECKSUM_MISMATCH", "UPLOAD_CHECKSUM_MISMATCH", false],
    ["expired", "", "", false],
    ["completed", "", "INVALID_RESPONSE", true],
  ]) {
    let createdId = "";
    const client = createDokodClient({
      fetch: async (url) => {
        if (url === "/v1/uploads") {
          return ok({
            id: "upl-1",
            status: "pending",
            transfer: { mode: "single", partSizeBytes: "1024", partCount: 1 },
            grant: { method: "PUT", url: "https://storage.example/put", headers: {} },
          });
        }
        return ok({ id: "upl-1", status, failureCode });
      },
      transferFetch: async () => new Response(null),
    });
    await assert.rejects(
      client.upload.file(new Blob(["abc"]), signal(), undefined, "files", undefined, (id) => { createdId = id; }),
      (error) => {
        assert.ok(error instanceof DokodRequestError);
        assert.equal(status === "completed" ? error.kind : error.failureCode, wantReason);
        assert.equal(error.uncertain, wantUncertain);
        return true;
      },
    );
    assert.equal(createdId, "upl-1");
  }
});

test("account credits and avatar validation raise typed DokodClientError", async () => {
  const client = createDokodClient({
    fetch: async () => ok({ accountId: "acc", availableCredits: "not-a-number", observedAt: "2026-12-03T00:00:00Z" }),
  });
  await assert.rejects(
    client.account.credits(signal()),
    error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE" && error.uncertain === false,
  );
  await assert.rejects(
    client.account.saveAvatar(new Blob(["x"], { type: "image/jpeg" }), signal()),
    error => error instanceof DokodClientError && error.kind === "INVALID_INPUT" && error.uncertain === false,
  );
});

test("Assistant refuses an input receipt for another Router conversation or missing queuedInput", async () => {
  for (const payload of [
    { routerConversationId: "other", queuedInput: { threadId: "other", inputId: "i", state: "queued", version: "1" } },
    { routerConversationId: "router" },
    { routerConversationId: "router", queuedInput: { threadId: "other", inputId: "i", state: "queued", version: "1" } },
  ]) {
    const client = createDokodClient({ fetch: async () => ok(payload) });
    await assert.rejects(
      client.assistant.sendInput("router", "i", [{ type: "text", text: "hi" }], signal()),
      error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE" && error.uncertain === true,
    );
  }
});

test("Router recovery binds the receipt to the requested Thread", async () => {
  const target = { routerConversationId: "router", failedRunId: "failed" };
  const inputId = "retry";
  const content = [{ type: "text", text: "original" }];
  let threadId = "router";
  const client = createDokodClient({
    fetch: async (_, init) => {
      assert.deepEqual(JSON.parse(init.body), { ...target, inputId, content });
      return ok({
        routerConversationId: "router",
        queuedInput: { threadId, inputId, state: "admitted", version: "2", acceptedOrder: "3", acceptedAtUnixMs: "2000" },
      });
    },
  });
  assert.equal((await client.assistant.sendInput(target, inputId, content, signal())).queuedInput.threadId, threadId);
  threadId = "other";
  await assert.rejects(
    client.assistant.sendInput(target, inputId, content, signal()),
    error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE",
  );
});

test("an unread recap keeps only items this client can show", async () => {
  const calls = [];
  let reply = {};
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      const { pathname, search } = new URL(url);
      calls.push([pathname + search, init.method, init.body ? JSON.parse(init.body) : undefined]);
      return ok(reply);
    },
  });
  assert.equal(await client.assistant.unreadRecap("router", signal()), null);
  const item = { kind: "done", text: "Report sent", messageId: "m1" };
  const recap = { routerConversationId: "router", fromOrdinal: "3", throughOrdinal: "10", createdAt: "2026-12-28T09:00:00Z" };
  reply = { unreadRecap: { ...recap, items: [item, { kind: "later", text: "Unknown", messageId: "m2" }, { kind: "failed", text: "" }] } };
  assert.deepEqual(await client.assistant.unreadRecap("router", signal()), { ...recap, items: [item], fromOrdinal: 3, throughOrdinal: 10, dismissed: false });
  reply = { unreadRecap: { ...recap, items: [item], dismissed: true } };
  assert.equal((await client.assistant.unreadRecap("router", signal())).dismissed, true);
  reply = { unreadRecap: { ...recap, items: [] } };
  assert.equal(await client.assistant.unreadRecap("router", signal()), null);
  reply = {};
  await client.assistant.dismissUnreadRecap("router", 10, signal());
  assert.deepEqual([calls[0], calls.at(-1)], [
    ["/v1/assistant/unread-recap?routerConversationId=router", "GET", undefined],
    ["/v1/assistant/unread-recap/dismiss", "POST", { routerConversationId: "router", throughOrdinal: "10" }],
  ]);
});

test("account plans read the published tiers signed out and refuse an unreadable reply", async () => {
  const calls = [];
  let reply = {
    unitMemoryGib: 4,
    overageUsdPerUnitHour: "0.075",
    tiers: [
      { plan: "free", monthlyMinutes: "0", signupMinutes: "600", trialDays: 7, idleDeletionDays: 3, maxRunning: 1, maxRetained: 1, diskCapGib: 20, maxWeight: "2", defaultSizeHours: 5 },
      { plan: "plus", monthlyMinutes: "60000", maxRunning: 8, maxRetained: 4, diskCapGib: 100, diskTotalGib: 400, paidTrialDiskTotalGib: 40, maxWeight: "8", macos: true, defaultSizeHours: 512.5 },
    ],
    computerSizes: [
      { cpuCount: 2, memoryMib: 4096, weight: "1", overageUsdPerHour: "0.075", minPlan: "free" },
      { cpuCount: 4, memoryMib: 8192, weight: "2", default: true, overageUsdPerHour: "0.15", minPlan: "plus" },
    ],
  };
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push([new URL(url).pathname, init.method]);
      return ok(reply);
    },
  });
  assert.deepEqual(await client.account.plans(signal()), {
    unitMemoryGib: 4,
    overageUsdPerUnitHour: 0.075,
    tiers: [
      { plan: "free", monthlyMinutes: 0, signupMinutes: 600, trialDays: 7, idleDeletionDays: 3, maxRunning: 1, maxRetained: 1, diskCapGib: 20, diskTotalGib: 0, paidTrialDiskTotalGib: 0, maxWeight: 2, macos: false, defaultSizeHours: 5 },
      { plan: "plus", monthlyMinutes: 60000, signupMinutes: 0, trialDays: 0, idleDeletionDays: 0, maxRunning: 8, maxRetained: 4, diskCapGib: 100, diskTotalGib: 400, paidTrialDiskTotalGib: 40, maxWeight: 8, macos: true, defaultSizeHours: 512.5 },
    ],
    computerSizes: [
      { cpuCount: 2, memoryMib: 4096, weight: 1, default: false, overageUsdPerHour: 0.075, minPlan: "free" },
      { cpuCount: 4, memoryMib: 8192, weight: 2, default: true, overageUsdPerHour: 0.15, minPlan: "plus" },
    ],
  });
  assert.deepEqual(calls, [["/v1/account/plans", "GET"]]);
  const size = reply.computerSizes[0];
  // A size no plan allows still has its price.
  const { minPlan: _, ...unsold } = size;
  const readable = reply;
  reply = { ...readable, computerSizes: [unsold] };
  assert.equal((await client.account.plans(signal())).computerSizes[0].minPlan, "");
  const { overageUsdPerHour: __, ...unpriced } = size;
  const sizes = [{ cpuCount: 2 }, unpriced, { ...size, overageUsdPerHour: "x" }, { ...size, overageUsdPerHour: "-1" }];
  for (reply of [{}, { unitMemoryGib: 4, overageUsdPerUnitHour: "x", tiers: [{ plan: "free" }] }, { unitMemoryGib: 4, overageUsdPerUnitHour: "0.1", tiers: [{ plan: "" }] }, ...sizes.map(s => ({ ...readable, computerSizes: [s] }))]) {
    await assert.rejects(client.account.plans(signal()), error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE");
  }
});

test("account machine minutes usage lists each Cloud Computer's minutes and refuses an unreadable reply", async () => {
  const calls = [];
  let reply = {
    windowStart: "2026-12-01T00:00:00Z",
    allowanceMinutes: 12000,
    usedMinutes: 340,
    overageCredits: "",
    days: [{ date: "2026-12-20", minutes: 340 }],
    computers: [{ computerId: "c-1", name: "Main", spec: "4C8G", minutes: 340, weight: "2", runtimeMillis: "10199000", periods: [
      { startedAt: "2026-12-20T02:00:00Z", endedAt: "2026-12-20T04:50:00Z", minutes: 340, ongoing: true },
      { startedAt: "2026-12-19T02:00:00Z", endedAt: "2026-12-19T02:00:20Z" },
    ] }],
  };
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      const { pathname, searchParams } = new URL(url);
      calls.push([pathname, searchParams.get("timeZone"), init.method]);
      return ok(reply);
    },
  });
  assert.deepEqual(await client.account.machineMinutesUsage(signal(), "Asia/Shanghai"), {
    windowStart: "2026-12-01T00:00:00Z",
    windowEnd: null,
    allowanceMinutes: 12000,
    usedMinutes: 340,
    overageMinutes: 0,
    overageCredits: "0",
    days: [{ date: "2026-12-20", minutes: 340 }],
    computers: [{ computerId: "c-1", name: "Main", spec: "4C8G", minutes: 340, weight: 2, runtimeMillis: 10199000, periods: [
      { startedAt: "2026-12-20T02:00:00Z", endedAt: "2026-12-20T04:50:00Z", minutes: 340, ongoing: true },
      { startedAt: "2026-12-19T02:00:00Z", endedAt: "2026-12-19T02:00:20Z", minutes: 0, ongoing: false },
    ] }],
  });
  assert.deepEqual(calls, [["/v1/account/machine-minutes/usage", "Asia/Shanghai", "GET"]]);
  // A Cloud Computer that no longer exists has neither id nor name; its minutes still count.
  reply = { windowStart: "2026-12-01T00:00:00Z", computers: [{ spec: "2C4G", minutes: 1 }] };
  assert.deepEqual((await client.account.machineMinutesUsage(signal(), "Asia/Shanghai")).computers, [{ computerId: "", name: "", spec: "2C4G", minutes: 1, weight: 0, runtimeMillis: 0, periods: [] }]);
  for (reply of [{}, { windowStart: "2026-12-01T00:00:00Z", computers: [{ computerId: "c-1", minutes: -1 }] }, { windowStart: "2026-12-01T00:00:00Z", usedMinutes: -1 },
    { windowStart: "2026-12-01T00:00:00Z", computers: [{ minutes: 1, periods: [{ startedAt: "2026-12-01T00:00:00Z", minutes: 1 }] }] },
    { windowStart: "2026-12-01T00:00:00Z", computers: [{ minutes: 1, weight: "x" }] }]) {
    await assert.rejects(client.account.machineMinutesUsage(signal(), "Asia/Shanghai"), error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE");
  }
});

test("account token usage asks for the caller's local days, reads the int64 counters and refuses an unreadable reply", async () => {
  const calls = [];
  let reply = {
    firstDate: "2026-12-17",
    lastDate: "2026-12-23",
    entries: [
      { date: "2026-12-23", agentKey: "claude-code", model: "claude-opus", modelSourceKind: "api", tokens: { input: "300", cacheWrite: "2900000", cacheRead: "33000000", output: "600000" } },
      { date: "2026-12-23", agentKey: "codex" },
    ],
    conversations: [{ threadId: "t-1", origin: "task", title: "Checkout", subtaskCount: 3, tokens: { input: "5", output: "2" } }],
  };
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push([new URL(url).pathname + new URL(url).search, init.method]);
      return ok(reply);
    },
  });
  const none = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
  assert.deepEqual(await client.account.tokenUsage({ days: 7, timeZone: "Asia/Shanghai" }, signal()), {
    firstDate: "2026-12-17",
    lastDate: "2026-12-23",
    entries: [
      { date: "2026-12-23", agentKey: "claude-code", model: "claude-opus", modelSourceKind: "api", tokens: { input: 300, cacheWrite: 2_900_000, cacheRead: 33_000_000, output: 600_000 } },
      { date: "2026-12-23", agentKey: "codex", model: "", modelSourceKind: "", tokens: none },
    ],
    conversations: [{ threadId: "t-1", origin: "task", title: "Checkout", subtaskCount: 3, tokens: { ...none, input: 5, output: 2 } }],
  });
  assert.deepEqual(calls, [["/v1/account/token-usage?days=7&timeZone=Asia%2FShanghai", "GET"]]);
  // A deleted conversation has neither title nor origin; a period without usage has no entry.
  reply = { firstDate: "2026-11-24", lastDate: "2026-12-23", conversations: [{ threadId: "t-2" }] };
  assert.deepEqual(await client.account.tokenUsage({ days: 30, timeZone: "UTC" }, signal()), {
    firstDate: "2026-11-24",
    lastDate: "2026-12-23",
    entries: [],
    conversations: [{ threadId: "t-2", origin: "", title: "", subtaskCount: 0, tokens: none }],
  });
  const dates = { firstDate: "2026-12-17", lastDate: "2026-12-23" };
  for (reply of [
    {},
    { ...dates, entries: [{ date: "2026-12-23", tokens: { output: "-1" } }] },
    { ...dates, conversations: [{ tokens: { cacheRead: "many" } }] },
  ]) {
    await assert.rejects(client.account.tokenUsage({ days: 7, timeZone: "UTC" }, signal()), error => error instanceof DokodClientError && error.kind === "INVALID_RESPONSE");
  }
});

test("disk terms at the plan cap name the plan limit and the tier allowing more", async () => {
  const read = (data) => createDokodClient({ fetch: async () => ok(data) }).workspace.disk("w", signal());
  const free = { diskMib: 20480, resizable: true, stepMib: 10240, maxDiskMib: 20480, nextDiskMib: 0 };
  assert.deepEqual((await read({ ...free, plan: "free", requiredPlan: "lite", requiredMaxDiskMib: 51200 })).planLimit, {
    kind: "disk", plan: "free", limit: 20, requiredPlan: "lite", requiredLimit: 50,
  });
  assert.deepEqual((await read({ ...free, maxDiskMib: 102400, diskMib: 102400, plan: "plus" })).planLimit, {
    kind: "disk", plan: "plus", limit: 100, requiredPlan: "", requiredLimit: 0,
  });
  assert.equal((await read(free)).planLimit, null);
  const total = await read({ ...free, plan: "lite", planLimit: "disk_total", requiredPlan: "plus", requiredMaxDiskMib: 409600, accountUsedMib: 102400, accountTotalMib: 102400 });
  assert.deepEqual(total.planLimit, { kind: "disk_total", plan: "lite", limit: 100, requiredPlan: "plus", requiredLimit: 400 });
  assert.deepEqual([total.accountUsedMib, total.accountTotalMib], [102400, 102400]);
  assert.deepEqual([(await read(free)).accountUsedMib, (await read(free)).accountTotalMib], [0, 0]);
  assert.equal((await read({ ...free, maxDiskMib: 51200, nextDiskMib: 30720, plan: "lite" })).planLimit, null);
});

test("the read position is reported to /v1/threads/{id}/read-position and may outlive the page", async () => {
  const calls = [];
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body), keepalive: init.keepalive });
      return ok({});
    },
  });
  await client.thread.reportReadPosition("thread/1", "42", signal(), { keepalive: true });
  assert.deepEqual(calls, [{
    url: "https://dokod.example/v1/threads/thread%2F1/read-position", method: "POST", body: { readOrdinal: "42" }, keepalive: true,
  }]);
});
