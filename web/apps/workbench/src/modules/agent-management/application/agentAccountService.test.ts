import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import type { AgentLogin, AgentManagement, AgentUsageLimitsRefresh } from "../domain/models.ts";
import type { AgentManagementPort } from "../ports/agentManagementPort.ts";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export const t=key=>key", shortCircuit: true };
    }
    if (specifier.startsWith(".") && context.parentURL) {
      const url = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(url)) return { url: url.href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { AgentAccountService } = await import("./agentAccountService.ts");

function account(accountLabel: string, checkedAt?: string) {
  return {
    officialAccount: {
      state: accountLabel ? "signed_in" : "signed_out",
      accountLabel,
      plan: "pro",
      usageLimits: checkedAt ? { checkedAt, windows: [] } : undefined,
    },
  } as AgentManagement;
}

function reply(agent: AgentManagement, refreshed = true): AgentUsageLimitsRefresh {
  return { agent, refreshed };
}

function createService(
  refreshAgentUsageLimits: AgentManagementPort["refreshAgentUsageLimits"],
  onChanged = async () => {},
) {
  return new AgentAccountService(
    { computerId: "computer", agentKey: "codex" },
    { refreshAgentUsageLimits } as never,
    {} as never,
    { state: { phase: "idle" }, observe: () => () => {} } as never,
    onChanged,
  );
}

const older = "2026-12-10T01:00:00Z", newer = "2026-12-10T03:00:00Z";

it("invalidates in-flight reads, snapshots and cooldown across account changes", async () => {
  const requests = [
    Promise.withResolvers<AgentUsageLimitsRefresh>(),
    Promise.withResolvers<AgentUsageLimitsRefresh>(),
  ];
  const signals: AbortSignal[] = [];
  const service = createService(async (_computerId, _agent, _wake, signal) => {
    signals.push(signal);
    return requests[signals.length - 1]!.promise;
  });
  try {
    service.reconcile(account("A", newer));
    const previous = service.refreshUsageLimits("auto");
    service.reconcile(account("B", older));
    assert.ok(signals[0]!.aborted);
    assert.equal(service.store.usageLimits?.checkedAt, older);
    const current = service.refreshUsageLimits("auto");
    assert.equal(signals.length, 2);
    requests[0]!.resolve(reply(account("A", newer)));
    await previous;
    assert.equal(service.store.usageRefreshing, true);
    assert.equal(service.store.usageLimits?.checkedAt, older);
    requests[1]!.resolve(reply(account("B", newer)));
    await current;
    assert.equal(service.store.usageLimits?.checkedAt, newer);
    service.reconcile(account(""));
    assert.equal(service.store.usageLimits, null);
  } finally {
    service.dispose();
  }
});

it("probes without waking even during auto cooldown, and only confirmed refresh wakes", async () => {
  const wakes: boolean[] = [];
  const service = createService(async (_computerId, _agent, wake) => {
    wakes.push(wake);
    return reply(account("A", wake ? newer : older), wake);
  });
  try {
    service.reconcile(account("A"));
    await service.refreshUsageLimits("auto");
    await service.refreshUsageLimits("auto");
    assert.equal(await service.refreshUsageLimits("manual"), "needs-wake");
    assert.deepEqual(wakes, [false, false]);
    assert.equal(await service.refreshUsageLimits("confirmed"), "refreshed");
    assert.deepEqual(wakes, [false, false, true]);
  } finally {
    service.dispose();
  }
});

it("clears errors on logout and ignores mismatched account responses", async () => {
  const service = createService(async () => {
    if (service.store.accountLabel === "A") throw new Error("failed");
    return reply(account("A", newer));
  });
  try {
    service.reconcile(account("A"));
    await service.refreshUsageLimits("manual");
    assert.ok(service.store.usageError);
    service.reconcile(account(""));
    assert.equal(service.store.usageError, "");
    service.reconcile(account("B"));
    await service.refreshUsageLimits("manual");
    assert.equal(service.store.usageLimits, null);
  } finally {
    service.dispose();
  }
});

it("accepts a fresh non-waking manual result only for the current subscription", async () => {
  const otherPlan = account("A", newer);
  otherPlan.officialAccount!.plan = "enterprise";
  const results = [reply(otherPlan), reply(account("A", newer))];
  const wakes: boolean[] = [];
  const service = createService(async (_computerId, _key, wake) => {
    wakes.push(wake);
    return results.shift()!;
  });
  try {
    service.reconcile(account("A", older));
    await service.refreshUsageLimits("manual");
    assert.equal(service.store.usageLimits?.checkedAt, older);
    assert.equal(await service.refreshUsageLimits("manual"), "refreshed");
    assert.equal(service.store.usageLimits?.checkedAt, newer);
    assert.deepEqual(wakes, [false, false]);
  } finally {
    service.dispose();
  }
});

it("requires confirmation on a non-refreshed sleeping snapshot or COMPUTER_UNAVAILABLE", async () => {
  const { DokodServerError } = await import("@dokod/sdk");
  const wakes: boolean[] = [];
  const service = createService(async (_computerId, _key, wake) => {
    wakes.push(wake);
    if (wakes.length > 1) throw new DokodServerError("sleeping", 200, "COMPUTER_UNAVAILABLE");
    return reply(account("A"), false);
  });
  try {
    service.reconcile(account("A"));
    assert.equal(await service.refreshUsageLimits("manual"), "needs-wake");
    assert.equal(await service.refreshUsageLimits("manual"), "needs-wake");
    assert.deepEqual(wakes, [false, false]);
  } finally {
    service.dispose();
  }
});

it("decides refreshed vs needs-wake directly from the refresh reply in one RTT without calling listAgents", async () => {
  let online = true;
  let changes = 0;
  const wakes: boolean[] = [];
  const service = createService(
    async (_computerId, _key, wake) => {
      wakes.push(wake);
      return reply(account("A", online ? older : newer), online || wake);
    },
    async () => {
      changes++;
    },
  );
  try {
    service.reconcile(account("A", older));
    assert.equal(await service.refreshUsageLimits("manual"), "refreshed");
    assert.equal(changes, 0);
    online = false;
    assert.equal(await service.refreshUsageLimits("manual"), "needs-wake");
    assert.equal(changes, 1);
    assert.deepEqual(wakes, [false, false]);
    assert.equal(await service.refreshUsageLimits("confirmed"), "refreshed");
    assert.equal(changes, 2);
    assert.deepEqual(wakes, [false, false, true]);
  } finally {
    service.dispose();
  }
});

it("syncs the directory after account or plan drift and computer refusal without surfacing sync errors", async () => {
  const { DokodServerError } = await import("@dokod/sdk");
  let changes = 0;
  const plan = account("A", newer);
  plan.officialAccount!.plan = "basic";
  const results = [reply(account("B", newer)), reply(plan)];
  const service = createService(
    async () => {
      if (!results.length) throw new DokodServerError("sleeping", 200, "COMPUTER_UNAVAILABLE");
      return results.shift()!;
    },
    async () => {
      changes++;
      throw new Error("offline");
    },
  );
  try {
    service.reconcile(account("A", older));
    assert.equal(await service.refreshUsageLimits("auto"), undefined);
    assert.equal(await service.refreshUsageLimits("manual"), undefined);
    assert.equal(await service.refreshUsageLimits("manual"), "needs-wake");
    assert.equal(service.store.usageLimits?.checkedAt, older);
    assert.equal(changes, 3);
    assert.equal(service.store.usageError, "");
  } finally {
    service.dispose();
  }
});

it("clears a suspended pending login and releases the operation gate when directory reconciles signed_in", async () => {
  const { transition } = await import("../domain/operation.ts");
  let operation: import("../domain/operation.ts").AgentOperation = { phase: "idle" };
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const gate: import("../domain/operation.ts").OperationGate = {
    get state() {
      return operation;
    },
    observe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    begin(kind) {
      if (operation.phase !== "idle") return false;
      operation = transition(operation, { type: "submit", kind });
      notify();
      return true;
    },
    accepted(kind) {
      operation = transition(operation, { type: "accepted", kind });
      notify();
    },
    resubmit(kind) {
      if (operation.phase !== "running" || operation.kind !== kind) return false;
      operation = transition(operation, { type: "resubmit", kind });
      notify();
      return true;
    },
    settled(kind) {
      operation = transition(operation, { type: "settled", kind });
      notify();
    },
    isInstalled: () => true,
    canObserve: () => true,
  };
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const service = new AgentAccountService(
    { computerId: "computer", agentKey: "codex" },
    {
      startAgentLogin: async () => ({
        id: "login-1",
        state: "pending",
        phase: "waiting_browser",
        methodKind: "browser",
        expiresAt,
      }),
    } as never,
    { detach() {}, settled: async () => {} } as never,
    gate,
    async () => {},
  );
  try {
    service.reconcile(account(""));
    await service.startLogin("oauth");
    assert.equal(service.store.login?.state, "pending");
    assert.deepEqual(operation, { phase: "running", kind: "login" });

    // Closing the login dialog suspends polling without cancelling the login.
    service.suspend();
    assert.deepEqual(operation, { phase: "running", kind: "login" });

    // Once the directory reports signed_in, the stale pending login and gate must settle.
    service.reconcile(account("user@example.com"));
    assert.equal(service.store.status, "signed_in");
    assert.equal(service.store.login, null);
    assert.deepEqual(operation, { phase: "idle" });
  } finally {
    service.dispose();
  }
});

it("expires an abandoned suspended login at its deadline and releases the operation gate", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-17T12:00:00Z") });
  const { transition } = await import("../domain/operation.ts");
  let operation: import("../domain/operation.ts").AgentOperation = { phase: "idle" };
  const gate: import("../domain/operation.ts").OperationGate = {
    get state() {
      return operation;
    },
    observe: () => () => {},
    begin(kind) {
      if (operation.phase !== "idle") return false;
      operation = transition(operation, { type: "submit", kind });
      return true;
    },
    accepted(kind) {
      operation = transition(operation, { type: "accepted", kind });
    },
    resubmit: () => false,
    settled(kind) {
      operation = transition(operation, { type: "settled", kind });
    },
    isInstalled: () => true,
    canObserve: () => true,
  };
  const service = new AgentAccountService(
    { computerId: "computer", agentKey: "codex" },
    {
      startAgentLogin: async () => ({
        id: "login-2",
        state: "pending",
        phase: "waiting_browser",
        methodKind: "browser",
        expiresAt: "2026-12-17T12:01:00Z",
      }),
    } as never,
    { detach() {}, settled: async () => {} } as never,
    gate,
    async () => {},
  );
  try {
    service.reconcile(account(""));
    await service.startLogin("oauth");
    assert.deepEqual(operation, { phase: "running", kind: "login" });

    service.suspend();
    t.mock.timers.tick(60_000);

    assert.equal(service.store.login?.state, "expired");
    assert.deepEqual(operation, { phase: "idle" });
  } finally {
    service.dispose();
  }
});

it("starts login on an online Mac even when the stopped VM cannot answer current login", async () => {
  const { DokodServerError } = await import("@dokod/sdk");
  const calls: string[] = [];
  const service = new AgentAccountService(
    { computerId: "mac", agentKey: "codex" },
    {
      async currentAgentLogin() {
        calls.push("read");
        throw new DokodServerError("stopped", 200, "COMPUTER_UNAVAILABLE");
      },
      async startAgentLogin(computer: string, agent: string, method: string) {
        calls.push([computer, agent, method].join("/"));
        return {
          id: "existing", state: "pending", methodKind: "browser",
          verificationUri: "https://auth.example.test/start",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        };
      },
    } as never,
    { detach() {} } as never,
    {
      state: { phase: "idle" },
      observe: () => () => {},
      isInstalled: () => true,
      canObserve: () => true,
      begin: () => true,
      accepted() {},
      settled() {},
    } as never,
    async () => {},
    { adapterDigest: () => "" },
  );
  try {
    service.reconcile({ ...account(""), loginMethods: [{ id: "oauth", kind: "browser" }] });
    await service.refresh();
    assert.deepEqual(calls, ["read"]);
    await service.startDefaultLogin();
    await service.startDefaultLogin();
    assert.deepEqual(calls, ["read", "mac/codex/oauth"]);
    assert.equal(service.store.login?.id, "existing");
    assert.equal(service.store.mutationError, null);
  } finally {
    service.dispose();
  }
});

it("keeps a failed login's code across a directory refresh and clears it when signed in", async () => {
  const { DokodServerError } = await import("@dokod/sdk");
  const service = new AgentAccountService(
    { computerId: "host", agentKey: "antigravity" },
    {
      startAgentLogin: async () => { throw new DokodServerError("internal detail", 200, "UNAVAILABLE"); },
    } as never,
    {} as never,
    {
      state: { phase: "idle" },
      observe: () => () => {},
      isInstalled: () => true,
      canObserve: () => true,
      begin: () => true,
      settled() {},
    } as never,
    async () => {},
  );
  const management: AgentManagement = {
    ...account(""),
    officialAccount: { state: "unknown", accountLabel: "", plan: "" },
    loginMethods: [{ id: "google_authorization_code", kind: "authorization_code" }],
  };
  try {
    service.reconcile(management);
    await service.startDefaultLogin();
    service.reconcile(management);
    assert.deepEqual(service.store.mutationError, {
      kind: "login", code: "UNAVAILABLE", message: "common.requestErrors.unavailable",
    });
    service.reconcile(account("example"));
    assert.equal(service.store.mutationError, null);
  } finally {
    service.dispose();
  }
});

const now = Date.parse("2026-12-17T12:00:00Z");
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const attempt = (patch: Partial<AgentLogin>): AgentLogin => ({
  id: "login-1", methodId: "oauth", methodKind: "authorization_url", state: "pending", phase: "waiting_authorization",
  verificationUri: "", userCode: "", expiresAt: "2026-12-17T12:10:00Z", ...patch,
});
/** The sign-in succeeded after its authorization expired; its account is not recorded. */
const reporting = attempt({ phase: "reporting", expiresAt: "2026-12-17T11:59:00Z" });

/** A signed-out account following logins through the real admission rules. */
async function followed(port: Partial<AgentManagementPort>, directory: () => Promise<AgentManagement | void> = async () => {}) {
  const { transition } = await import("../domain/operation.ts");
  let state: import("../domain/operation.ts").AgentOperation = { phase: "idle" };
  const gate: import("../domain/operation.ts").OperationGate = {
    get state() { return state; },
    observe: () => () => {},
    begin(kind) {
      if (state.phase !== "idle") return false;
      state = transition(state, { type: "submit", kind });
      return true;
    },
    accepted(kind) { state = transition(state, { type: "accepted", kind }); },
    resubmit(kind) {
      if (state.phase !== "running") return false;
      state = transition(state, { type: "resubmit", kind });
      return true;
    },
    settled(kind) {
      assert.notEqual(state.phase, "idle", "an operation completes once");
      state = transition(state, { type: "settled", kind });
    },
    isInstalled: () => true,
    canObserve: () => true,
  };
  const service = new AgentAccountService(
    { computerId: "computer", agentKey: "codex" },
    port as never,
    {} as never,
    gate,
    async () => {
      const management = await directory();
      if (management) service.reconcile(management);
    },
  );
  service.reconcile(account(""));
  return { service, gate };
}

it("waits 45 seconds for a reported account, only polling the login, whatever its authorization deadline, polls and refreshes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  let polls = 0, reads = 0;
  const { service, gate } = await followed({
    startAgentLogin: async () => attempt({ methodKind: "authorization_code", phase: "waiting_code" }),
    submitAgentLoginCode: async () => reporting,
    agentLogin: async () => { polls += 1; return reporting; },
    currentAgentLogin: async () => null,
  }, async () => { reads += 1; });
  try {
    await service.startLogin("oauth");
    reads = 0;
    await service.submitCode("code");
    for (let second = 0; second < 44; second += 1) {
      assert.equal(service.store.login?.phase, "reporting", `ended after ${second}s`);
      if (second === 20) {
        service.suspend();
        await service.refresh();
      }
      assert.equal(service.store.login?.expiresAt, reporting.expiresAt, `authorization deadline rewritten at ${second}s`);
      t.mock.timers.tick(1_000);
      await flush();
    }
    assert.equal(service.store.login?.phase, "reporting");
    assert.equal(service.store.login?.expiresAt, reporting.expiresAt);
    assert.ok(polls > 5);
    assert.equal(reads, 0);
    t.mock.timers.tick(1_000);
    await flush();
    assert.equal(service.store.login, null);
    assert.equal(service.store.error, "computers.management.errors.loginNotRecorded");
    assert.deepEqual(gate.state, { phase: "idle" });
    assert.equal(reads, 1);
    await service.refresh();
    assert.equal(service.store.login, null);

    // Signing in again is the user's own new request.
    await service.startLogin("oauth");
    assert.equal(service.store.login?.phase, "waiting_code");
    assert.equal(service.store.error, "");
  } finally {
    service.dispose();
  }
});

it("reads the directory once for a login its computer no longer runs", async (t) => {
  const { DokodServerError } = await import("@dokod/sdk");
  for (const recorded of [true, false]) {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
    let polls = 0, reads = 0;
    const { service, gate } = await followed({
      startAgentLogin: async () => reporting,
      agentLogin: async () => { polls += 1; throw new DokodServerError("stopped", 200, "COMPUTER_UNAVAILABLE"); },
    }, async () => { reads += 1; return account(recorded && polls ? "user@example.com" : ""); });
    try {
      await service.startLogin("oauth");
      reads = 0;
      for (let second = 0; second < 60; second += 1) {
        t.mock.timers.tick(1_000);
        await flush();
      }
      assert.deepEqual([polls, reads], [1, 1]);
      assert.equal(service.store.login, null);
      assert.equal(service.store.status, recorded ? "signed_in" : "signed_out");
      // The user did sign in: a missing account is said, not dropped.
      assert.equal(service.store.error, recorded ? "" : "computers.management.errors.loginNotRecorded");
      assert.deepEqual(gate.state, { phase: "idle" });
    } finally {
      service.dispose();
      t.mock.timers.reset();
    }
  }
});

it("keeps the Server's final answer while the directory is read, past any deadline and a closed or reopened panel", async (t) => {
  // Authorization ends half a second after the poll; the account wait 43.5 seconds after it.
  const authorizing = attempt({ expiresAt: "2026-12-17T12:00:02Z" });
  for (const started of [authorizing, reporting]) {
    for (const answer of ["succeeded", "failed"] as const) {
      for (const panel of ["open", "closed", "reopened"]) {
        t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
        const label = `${started.phase}, ${answer}, ${panel}`;
        const read = Promise.withResolvers<void>();
        let polls = 0, reads = 0;
        const { service, gate } = await followed({
          startAgentLogin: async () => started,
          agentLogin: async () => { polls += 1; return attempt({ state: answer, phase: "" }); },
        }, async () => { if (polls) { reads += 1; await read.promise; } });
        try {
          await service.startLogin("oauth");
          t.mock.timers.tick(1_500);
          await flush();
          if (panel !== "open") service.suspend();
          t.mock.timers.tick(60_000);
          if (panel === "reopened") void service.refresh();
          await flush();
          assert.equal(service.store.login?.state, "pending", label);
          read.reject(new Error("offline"));
          await flush();
          assert.deepEqual([polls, reads], [1, 1], label);
          assert.equal(service.store.login?.state, answer, label);
          assert.equal(service.store.error, answer === "succeeded" ? "offline" : "", label);
          assert.deepEqual(gate.state, { phase: "idle" }, label);
        } finally {
          service.dispose();
          t.mock.timers.reset();
        }
      }
    }
  }
});

it("still ends a login whose failed cancel replaced its confirming read, with the panel closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const read = Promise.withResolvers<void>();
  let polls = 0;
  const { service, gate } = await followed({
    startAgentLogin: async () => attempt({ expiresAt: "2026-12-17T12:01:00Z" }),
    agentLogin: async () => { polls += 1; return attempt({ state: "succeeded", phase: "" }); },
    cancelAgentLogin: async () => { throw new Error("offline"); },
  }, async () => { if (polls) await read.promise; });
  try {
    await service.startLogin("oauth");
    t.mock.timers.tick(1_500);
    await flush();
    await service.cancelLogin();
    service.suspend();
    read.resolve();
    await flush();
    assert.equal(service.store.login?.state, "pending");
    t.mock.timers.tick(60_000);
    await flush();
    assert.equal(service.store.login, null);
    assert.deepEqual(gate.state, { phase: "idle" });
  } finally {
    service.dispose();
  }
});

it("starts the account wait when the login succeeds, not while the native Agent verifies a code", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  let current = attempt({ phase: "verifying", expiresAt: "2026-12-17T12:01:00Z" });
  const { service } = await followed({ startAgentLogin: async () => current, agentLogin: async () => current });
  try {
    await service.startLogin("oauth");
    for (let second = 0; second < 55; second += 1) {
      t.mock.timers.tick(1_000);
      await flush();
    }
    assert.equal(service.store.login?.phase, "verifying");
    current = attempt({ phase: "reporting", expiresAt: "2026-12-17T12:01:00Z" });
    for (let second = 0; second < 10; second += 1) {
      t.mock.timers.tick(1_000);
      await flush();
    }
    assert.equal(service.store.login?.phase, "reporting");
    assert.equal(service.store.error, "");
  } finally {
    service.dispose();
  }
});

it("settles a sign-in the Server confirmed with one directory read, whichever reply confirms it", async (t) => {
  for (const reply of ["start", "start without an ID", "poll", "code", "cancel"]) {
    for (const directory of ["read", "unreadable"]) {
      t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
      const label = `${reply}, ${directory}`;
      let confirmed = false, requests = 0, reads = 0;
      const confirm = async () => {
        confirmed = true;
        requests += 1;
        return attempt({ id: reply === "start without an ID" ? "" : "login-1", state: "succeeded", phase: "" });
      };
      const { service, gate } = await followed({
        startAgentLogin: reply.startsWith("start") ? confirm : async () => attempt({ methodKind: "authorization_code", phase: "waiting_code" }),
        agentLogin: confirm,
        submitAgentLoginCode: confirm,
        cancelAgentLogin: confirm,
      }, async () => {
        if (!confirmed) return account("");
        reads += 1;
        if (!reply.startsWith("start")) assert.equal(service.store.login?.state, "pending", `${label}: ended before the read`);
        if (directory === "unreadable") throw new Error("offline");
        return account("user@example.com");
      });
      try {
        await service.startLogin("oauth");
        if (reply === "code") await service.submitCode("code");
        if (reply === "cancel") await service.cancelLogin();
        for (let second = 0; second < 60; second += 1) {
          t.mock.timers.tick(1_000);
          await flush();
        }
        assert.deepEqual([requests, reads], [1, 1], label);
        // First install keeps its draft on this result when the read did not show the account.
        assert.equal(service.store.login?.state, "succeeded", label);
        assert.equal(service.store.status, directory === "read" ? "signed_in" : "signed_out", label);
        assert.equal(service.store.error, directory === "read" ? "" : "offline", label);
        assert.equal(service.store.mutationError, null, label);
        assert.deepEqual(gate.state, { phase: "idle" }, label);
      } finally {
        service.dispose();
        t.mock.timers.reset();
      }
    }
  }
});

it("reads the directory when an unobserved account wait ends, never for an expired authorization", async (t) => {
  for (const [login, wait] of [[reporting, 45_000], [attempt({}), 600_000]] as const) {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
    let reads = 0;
    const { service, gate } = await followed(
      { startAgentLogin: async () => login },
      async () => { reads += 1; return account(reads > 1 ? "user@example.com" : ""); },
    );
    try {
      await service.startLogin("oauth");
      service.suspend();
      t.mock.timers.tick(wait);
      await flush();
      assert.deepEqual(gate.state, { phase: "idle" });
      if (login === reporting) {
        assert.equal(service.store.status, "signed_in");
        assert.equal(service.store.error, "");
      } else {
        assert.equal(reads, 1);
        assert.equal(service.store.login?.state, "expired");
        assert.equal(service.store.error, "computers.management.errors.loginExpired");
      }
    } finally {
      service.dispose();
      t.mock.timers.reset();
    }
  }
});

it("drops a late login error once the directory confirmed the sign-in, before or after the reply", async () => {
  const { DokodServerError } = await import("@dokod/sdk");
  for (const reason of ["UNAVAILABLE", "AGENT_BUSY"]) {
    for (const confirmed of ["before", "after"]) {
      let signedIn = false;
      const { service, gate } = await followed({
        startAgentLogin: async () => {
          signedIn = true;
          // Another directory read shows the account while the reply is still pending.
          if (confirmed === "before") service.reconcile(account("user@example.com"));
          throw new DokodServerError("late", 200, reason);
        },
      }, async () => account(signedIn ? "user@example.com" : ""));
      try {
        await service.startLogin("oauth");
        const label = `${reason} ${confirmed}`;
        assert.equal(service.store.status, "signed_in", label);
        assert.equal(service.store.mutationError, null, label);
        assert.equal(service.store.agentBusy, null, label);
        assert.equal(service.store.error, "", label);
        assert.deepEqual(gate.state, { phase: "idle" });
      } finally {
        service.dispose();
      }
    }
  }
});

it("drops a late code or cancel error of a login the directory already confirmed", async () => {
  const { DokodServerError } = await import("@dokod/sdk");
  for (const change of ["code", "cancel"] as const) {
    const late = async (): Promise<never> => {
      service.reconcile(account("user@example.com"));
      throw new DokodServerError("late", 200, "UNAVAILABLE");
    };
    const { service, gate } = await followed({
      startAgentLogin: async () => attempt({ methodKind: "authorization_code", phase: "waiting_code", expiresAt: new Date(Date.now() + 60_000).toISOString() }),
      submitAgentLoginCode: late,
      cancelAgentLogin: late,
    });
    try {
      await service.startLogin("oauth");
      await (change === "code" ? service.submitCode("code") : service.cancelLogin());
      assert.equal(service.store.error, "", change);
      assert.equal(service.store.login, null, change);
      assert.deepEqual(gate.state, { phase: "idle" });
    } finally {
      service.dispose();
    }
  }
});

it("keeps login failures while signed out and every logout refusal while signed in", async () => {
  const { DokodServerError } = await import("@dokod/sdk");
  const fail = (reason: string) => async (): Promise<never> => { throw new DokodServerError("refused", 200, reason); };
  for (const reason of ["UNAVAILABLE", "AGENT_BUSY"]) {
    const login = await followed({ startAgentLogin: fail(reason) }, async () => account(""));
    const logout = await followed({ logoutAgentAccount: fail(reason) }, async () => account("user@example.com"));
    logout.service.reconcile(account("user@example.com"));
    try {
      await login.service.startLogin("oauth");
      await logout.service.logout();
      for (const [kind, { store }] of [["login", login.service], ["logout", logout.service]] as const) {
        if (reason === "AGENT_BUSY") assert.deepEqual(store.agentBusy, { change: kind });
        else assert.equal(store.mutationError?.kind, kind);
      }
      assert.equal(logout.service.store.status, "signed_in");
    } finally {
      login.service.dispose();
      logout.service.dispose();
    }
  }
});

it("cancels an in-flight login start as soon as startAgentLogin resolves", async () => {
  let resolveStart!: (login: AgentLogin) => void;
  const cancelledIds: string[] = [];
  const service = new AgentAccountService(
    { computerId: "computer-1", agentKey: "antigravity" },
    {
      async startAgentLogin() {
        return new Promise<AgentLogin>((resolve) => {
          resolveStart = resolve;
        });
      },
      async cancelAgentLogin(_computerId: string, _agentKey: string, loginId: string) {
        cancelledIds.push(loginId);
        return {
          id: loginId,
          methodId: "google_authorization_code",
          methodKind: "authorization_code",
          state: "cancelled",
          phase: "",
          verificationUri: "",
          userCode: "",
          expiresAt: "",
        };
      },
    } as never,
    { detach() {} } as never,
    {
      state: { phase: "idle" },
      observe: () => () => {},
      isInstalled: () => true,
      canObserve: () => true,
      begin: () => true,
      settled() {},
    } as never,
    async () => {},
  );
  service.reconcile({
    ...account(""),
    officialAccount: { state: "signed_out", accountLabel: "", plan: "" },
    loginMethods: [{ id: "google_authorization_code", kind: "authorization_code" }],
  });
  try {
    const startPromise = service.startDefaultLogin();
    await Promise.resolve();
    assert.equal(service.store.busy, "login");
    assert.equal(service.store.cancelPendingStart, false);
    const revBefore = service.store.loginCancellationRevision ?? 0;
    await service.cancelLogin();
    assert.equal(service.store.cancelPendingStart, true);
    assert.equal(service.store.loginCancellationRevision, revBefore + 1);
    // Repeated clicks while cancellation is queued are idempotent.
    await service.cancelLogin();
    assert.equal(service.store.loginCancellationRevision, revBefore + 1);
    resolveStart({
      id: "login-in-flight",
      methodId: "google_authorization_code",
      methodKind: "authorization_code",
      state: "pending",
      phase: "waiting_code",
      verificationUri: "https://auth.example.test/start",
      userCode: "",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    await startPromise;
    assert.deepEqual(cancelledIds, ["login-in-flight"]);
    assert.equal(service.store.login, null);
    assert.equal(service.store.cancelPendingStart, false);
  } finally {
    service.dispose();
  }
});

it("keeps a started login visible when deferred cancellation fails so the user can retry", async () => {
  let resolveStart!: (login: AgentLogin) => void;
  const { service, gate } = await followed({
    startAgentLogin: () => new Promise<AgentLogin>((resolve) => { resolveStart = resolve; }),
    cancelAgentLogin: async () => { throw new Error("network down"); },
  });
  try {
    const startPromise = service.startLogin("oauth");
    await Promise.resolve();
    await service.cancelLogin();
    resolveStart(attempt({
      id: "login-cancel-fail",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    await startPromise;
    assert.equal(service.store.login?.id, "login-cancel-fail");
    assert.equal(service.store.login?.state, "pending");
    assert.equal(service.store.cancelPendingStart, false);
    assert.equal(service.store.mutationError?.kind, "login");
    assert.deepEqual(gate.state, { phase: "running", kind: "login" });
  } finally {
    service.dispose();
  }
});

it("ignores cancelLogin once the login is already in reporting phase", async () => {
  let cancelCalls = 0;
  const { service } = await followed({
    startAgentLogin: async () => reporting,
    cancelAgentLogin: async () => {
      cancelCalls += 1;
      return reporting;
    },
  });
  try {
    await service.startLogin("oauth");
    assert.equal(service.store.login?.phase, "reporting");
    const revBefore = service.store.loginCancellationRevision ?? 0;
    await service.cancelLogin();
    assert.equal(cancelCalls, 0);
    assert.equal(service.store.loginCancellationRevision, revBefore);
  } finally {
    service.dispose();
  }
});
