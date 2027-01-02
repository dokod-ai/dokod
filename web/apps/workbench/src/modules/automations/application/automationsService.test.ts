import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function getDokodLocale(){return 'en';} export function getDokodRuntime(){return { t(k){return k;}, has(){return false;} };} export const supportedDokodLocales = ['en']; export function formatLocaleDateTime(v){return String(v ?? '');} export function subscribeDokodLocale(){return () => {};}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toast = { error(msg) { toastErrors.push(msg); }, success() {} };";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { DokodServerError } = await import("@dokod/sdk");
const { AutomationService } = await import("./automationsService.ts");
const { deriveGitHubConnectionsSummary } = await import("../domain/github.ts");
const sonnerStub = (await import("@dokod/ui-system/components/sonner" as string)) as {
  toastErrors: string[];
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeAutomation(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    revision: "rev-1",
    title: "Daily digest",
    prompt: "Summarize updates",
    executionMode: "main",
    publishToInbox: false,
    state: "enabled",
    pauseReason: "",
    triggers: [{ id: "tr-1", type: "cron", cron: "0 9 * * *", timezone: "UTC" }],
    attachments: [],
    nextRuns: [],
    createdAt: "2026-12-12T00:00:00Z",
    updatedAt: "2026-12-12T00:00:00Z",
    ...overrides,
  };
}

function makeRun(id: string, automationId: string, state = "running") {
  return {
    id,
    automationId,
    state,
    reason: "",
    routerConversationId: "th-1",
    computerId: "computer-1",
    waitReason: "",
    resultPreview: "",
    origin: { kind: "manual" },
    createdAt: "2026-12-12T10:00:00Z",
    submittedAt: "2026-12-12T10:00:00Z",
  };
}

for (const trigger of ["uncertain", "success", "event", "refresh"]) {
  it(`discards preloaded empty history for a non-selected rule on ${trigger}`, async () => {
    let reads = 0;
    let apply!: (event: { automationId: string; runId: string }) => void;
    const run = { ...makeRun("new", "b", "succeeded"), createdAt: new Date().toISOString() };
    const service = new AutomationService({ definitions: {
      list: async () => ({ automations: [makeAutomation("a"), makeAutomation("b")], nextPageToken: "" }),
      runs: async (id: string) => ({
        runs: id === "b" && ++reads > 1 ? [run] : [], nextPageToken: "",
      }),
      run: async () => {
        if (trigger === "uncertain") throw new DokodServerError("unconfirmed", 500, "INTERNAL", true);
        return run;
      },
    } } as never, {} as never, Date.now, "UTC", undefined, handlers => {
      apply = handlers.apply;
      return () => {};
    });
    try {
      await service.refresh();
      service.preloadHistory("b");
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(reads, 1);
      if (trigger === "event" || trigger === "refresh") {
        if (trigger === "event") apply({ automationId: "b", runId: run.id });
        else await service.refresh();
        await service.select("b");
      } else {
        await service.command("b", "run");
      }
      assert.equal(reads, 2);
      assert.equal(service.store.error, "");
      assert.deepEqual(service.store.runs.map(item => item.id), ["new"]);
    } finally {
      service.dispose();
    }
  });
}

it("keeps an unanswered run unconfirmed until the history shows it", async () => {
  let uncertain = true;
  const runs = [{ ...makeRun("old", "b", "succeeded"), createdAt: new Date(Date.now() - 120_000).toISOString() }];
  const service = new AutomationService({ definitions: {
    list: async () => ({ automations: [makeAutomation("a"), makeAutomation("b")], nextPageToken: "" }),
    runs: async (id: string) => ({ runs: id === "b" ? [...runs] : [], nextPageToken: "" }),
    run: async () => { throw new DokodServerError("unconfirmed", 500, "INTERNAL", uncertain); },
  } } as never, {} as never, Date.now, "UTC");
  try {
    await service.refresh();
    await service.command("b", "run");
    assert.equal(service.store.error, "");
    assert.ok("b" in service.store.unconfirmedRuns);
    uncertain = false;
    await service.command("b", "run");
    assert.ok("b" in service.store.unconfirmedRuns, "a refused second run says nothing about the first");
    runs.unshift({ ...makeRun("new", "b", "succeeded"), createdAt: new Date().toISOString() });
    await service.refreshHistory();
    assert.deepEqual(Object.keys(service.store.unconfirmedRuns), []);
  } finally {
    service.dispose();
  }
});

it("shows preloaded empty history for the second rule synchronously", async () => {
  let reads = 0;
  const service = new AutomationService({ definitions: {
    list: async () => ({ automations: [makeAutomation("a"), makeAutomation("b")], nextPageToken: "" }),
    runs: async (id: string) => {
      if (id === "b") reads++;
      return { runs: [], nextPageToken: "" };
    },
  } } as never, {} as never, Date.now, "UTC");
  await service.refresh();
  service.preloadHistory("b");
  await new Promise(resolve => setImmediate(resolve));
  const selected = service.select("b");
  assert.equal(service.store.historyLoading, false);
  assert.equal(service.store.selectedId, "b");
  assert.equal(reads, 1);
  await selected;
  service.dispose();
});

it("knows a run in progress of a rule that is not open, and when it is over", async () => {
  let state = "running";
  const service = new AutomationService({ definitions: {
    list: async () => ({ automations: [makeAutomation("a"), makeAutomation("b")], nextPageToken: "" }),
    runs: async (id: string) => ({ runs: id === "b" ? [makeRun("r1", "b", state)] : [], nextPageToken: "" }),
  } } as never, {} as never, Date.now, "UTC");
  await service.refresh();
  assert.equal(service.cachedActiveRun("b"), undefined);
  await service.checkRuns("b");
  assert.equal(service.cachedActiveRun("b")?.id, "r1");
  assert.deepEqual(service.store.runningAutomationIds, ["b"]);
  assert.equal(service.store.selectedId, "a");
  state = "succeeded";
  await service.checkRuns("b");
  assert.equal(service.cachedActiveRun("b"), undefined);
  assert.deepEqual(service.store.runningAutomationIds, []);
  service.dispose();
});

it("opens a result at the Run that produced it", async () => {
  const opened: string[][] = [];
  const navigation = {
    openThread: () => undefined,
    openRouterThread: async (conversationId: string, runId: string) => { opened.push([conversationId, runId]); },
    login: () => undefined,
  };
  const service = new AutomationService({ definitions: {} } as never, navigation, Date.now, "UTC");
  await service.openResult({ routerConversationId: "rc-1", threadRunId: "run-7" });
  assert.deepEqual(opened, [["rc-1", "run-7"]]);
  service.dispose();
});

describe("AutomationService edit save & manual run", () => {
  it("keeps editor open in saving state until edit update resolves and preserves draft on failure", async () => {
    sonnerStub.toastErrors.length = 0;
    const item = makeAutomation("auto-1");
    const updateGate = deferred<typeof item>();
    const port = {
      definitions: {
        list: async () => ({ automations: [item], nextPageToken: "" }),
        runs: async () => ({ runs: [], nextPageToken: "" }),
        preview: async () => ({ nextRuns: [], nextRunsError: "" }),
        update: () => updateGate.promise,
        get: async () => item,
      },
      upload: async () => "res-1",
    };
    const navigation = {
      openThread: () => undefined,
      openRouterThread: async () => undefined,
      login: () => undefined,
    };

    const service = new AutomationService(port as never, navigation, () => 1_700_000_000_000, "UTC");
    await service.refresh();
    service.edit("auto-1");
    service.changeDraft({ title: "Updated digest", prompt: "Summarize PRs and issues" });

    const savePromise = service.save();
    // Stays in editor with saving state until server confirms.
    assert.equal(service.store.saving, true);
    assert.equal(service.store.draft?.id, "auto-1");
    assert.equal(service.store.saveBlocked, "automations.service.validation.saving");
    assert.equal(service.store.items[0]?.title, "Daily digest");
    assert.equal(service.store.items[0]?.prompt, "Summarize updates");

    // On failure, editor remains open with user's draft intact and error displayed.
    updateGate.reject(new Error("server error"));
    await savePromise;

    assert.equal(service.store.saving, false);
    assert.equal(service.store.items[0]?.title, "Daily digest");
    assert.equal(service.store.items[0]?.prompt, "Summarize updates");
    assert.equal(service.store.draft?.title, "Updated digest");
    assert.ok(service.store.draftError);
    service.dispose();
  });

  it("removes GitHub contains filter and keeps editor open in saving state until update resolves", async () => {
    const item = makeAutomation("auto-gh-contains", {
      triggers: [
        {
          id: "tr-issue",
          type: "github",
          event: "issue_opened",
          repositoryConnectionId: "conn-1",
          repository: "acme/repo",
          contains: "QA",
        },
      ],
    });
    const updateGate = deferred<typeof item>();
    let capturedUpdate: { id: string; revision: string; input: Record<string, unknown> } | null = null;
    const port = {
      definitions: {
        list: async () => ({ automations: [item], nextPageToken: "" }),
        runs: async () => ({ runs: [], nextPageToken: "" }),
        preview: async () => ({ nextRuns: [], nextRunsError: "" }),
        update: (id: string, revision: string, input: Record<string, unknown>) => {
          capturedUpdate = { id, revision, input };
          return updateGate.promise;
        },
        get: async () => item,
      },
      github: {
        catalog: async () => ({
          available: true,
          triggers: [{ event: "issue_opened", fields: ["users", "contains", "regex"] }],
        }),
        repositories: async () => [
          {
            id: "conn-1",
            repositoryId: "r1",
            name: "acme/repo",
            status: "active",
            revision: "1",
            hookId: "h1",
            private: true,
          },
        ],
      },
      upload: async () => "res-1",
    };
    const navigation = {
      openThread: () => undefined,
      openRouterThread: async () => undefined,
      login: () => undefined,
    };

    const service = new AutomationService(port as never, navigation, () => 1_700_000_000_000, "UTC");
    await service.activate();
    service.edit("auto-gh-contains");
    const trigger = service.store.draft!.triggers[0]!;
    assert.equal(trigger.type, "github");
    assert.equal(trigger.trigger.contains, "QA");

    service.changeGitHubFilter(trigger.key, "contains", undefined);
    assert.equal("contains" in trigger.trigger, false);
    assert.equal(service.isDraftDirty(), true);
    assert.equal(service.store.saveBlocked, "");

    const savePromise = service.save();
    assert.equal(service.store.saving, true);
    assert.equal(service.store.draft?.id, "auto-gh-contains");
    assert.equal(service.store.saveBlocked, "automations.service.validation.saving");
    assert.equal(service.store.items[0]?.triggers[0]?.type, "github");
    assert.equal(
      (service.store.items[0]?.triggers[0] as { contains?: string } | undefined)?.contains,
      "QA",
    );

    assert.ok(capturedUpdate);
    assert.equal(capturedUpdate!.id, "auto-gh-contains");
    assert.equal(capturedUpdate!.revision, "rev-1");
    const sentTrigger = (capturedUpdate!.input.triggers as Array<Record<string, unknown>>)[0]!;
    assert.equal("contains" in sentTrigger, false);

    updateGate.resolve(
      makeAutomation("auto-gh-contains", {
        revision: "rev-2",
        triggers: [
          {
            id: "tr-issue",
            type: "github",
            event: "issue_opened",
            repositoryConnectionId: "conn-1",
            repository: "acme/repo",
          },
        ],
      }),
    );
    await savePromise;

    assert.equal(service.store.saving, false);
    assert.equal(service.store.draft, null);
    assert.equal(service.store.items[0]?.revision, "rev-2");
    assert.equal("contains" in (service.store.items[0]?.triggers[0] ?? {}), false);
    assert.equal(service.store.notice, "automations.service.savedNotice");
    service.dispose();
  });

  it("optimistically prepends manual run and replaces with server run on success or removes on failure", async () => {
    sonnerStub.toastErrors.length = 0;
    const item = makeAutomation("auto-1");
    let runGate = deferred<ReturnType<typeof makeRun>>();
    let serverRuns: ReturnType<typeof makeRun>[] = [];
    const port = {
      definitions: {
        list: async () => ({ automations: [item], nextPageToken: "" }),
        runs: async () => ({ runs: serverRuns, nextPageToken: "" }),
        run: () => runGate.promise,
      },
      upload: async () => "res-1",
    };
    const navigation = {
      openThread: () => undefined,
      openRouterThread: async () => undefined,
      login: () => undefined,
    };

    const service = new AutomationService(port as never, navigation, () => 1_700_000_000_000, "UTC");
    await service.refresh();

    // Case 1: manual run succeeds
    const runPromise1 = service.command("auto-1", "run");
    assert.equal(service.store.runs.length, 1);
    assert.equal(service.store.runs[0]?.state, "starting");
    assert.match(service.store.runs[0]!.id, /^__optimistic_run__:/);

    const confirmedRun = makeRun("run-real-1", "auto-1", "running");
    serverRuns = [confirmedRun];
    runGate.resolve(confirmedRun);
    await runPromise1;
    assert.equal(service.store.runs.length, 1);
    assert.equal(service.store.runs[0]?.id, "run-real-1");

    // Case 2: manual run fails -> optimistic run is rolled back and error toast shown.
    runGate = deferred();
    const runPromise2 = service.command("auto-1", "run");
    assert.equal(service.store.runs.length, 2);
    assert.match(service.store.runs[0]!.id, /^__optimistic_run__:/);

    runGate.reject(new Error("rate limited"));
    await runPromise2;
    assert.equal(service.store.runs.length, 1);
    assert.equal(service.store.runs[0]?.id, "run-real-1");
    assert.equal(sonnerStub.toastErrors.length, 1);
    service.dispose();
  });
});

const { estimateNextRuns, encodeSchedule } = await import("../domain/schedule.ts");
const { automationRunReasonLabel } = await import("../domain/runReasons.ts");

describe("Calendar preview", () => {
  it("skips DST gaps and never repeats a folded hour", () => {
    const timezone = "America/New_York";
    const spring = estimateNextRuns(
      [{ timezone, spec: { kind: "daily", hour: 2, minute: 30 } }],
      Date.parse("2026-03-08T05:00Z"),
    );
    assert.equal(spring[0], "2026-03-09T06:30:00.000Z");
    const fall = estimateNextRuns(
      [{ timezone, spec: { kind: "hourly", minute: 30 } }],
      Date.parse("2026-11-01T05:00Z"),
    );
    assert.deepEqual(fall, ["2026-11-01T05:30:00.000Z", "2026-11-01T07:30:00.000Z", "2026-11-01T08:30:00.000Z"]);
  });

  it("skips short months, orders mixed triggers and waits for server-owned anchors", () => {
    const now = Date.parse("2026-02-01T00:00Z");
    assert.deepEqual(estimateNextRuns([
      { timezone: "UTC", spec: { kind: "monthly", monthDays: [31], hour: 9 } },
      { timezone: "UTC", spec: { kind: "once", at: "2026-02-15T04:30Z" } },
    ], now), ["2026-02-15T04:30:00.000Z", "2026-03-31T09:00:00.000Z", "2026-05-31T09:00:00.000Z"]);
    assert.deepEqual(estimateNextRuns([
      { timezone: "UTC", spec: { kind: "interval", intervalUnit: "hours", interval: 1 } },
    ], now), []);
  });

  it("shows local times before the request, ignores stale responses and accepts calibration", async (ctx) => {
    const first = deferred<{ nextRuns: string[] }>();
    const second = deferred<{ nextRuns: string[] }>();
    const requests = [first, second];
    const service = new AutomationService({
      definitions: { preview: () => requests.shift()!.promise },
    } as never, navigation, () => Date.parse("2026-12-11T01:00Z"), "Asia/Shanghai");
    ctx.after(() => service.dispose());
    service.create("technology-brief");
    assert.equal(service.store.preview.loading, false);
    assert.equal(service.store.preview.times[0], "2026-12-14T01:00:00.000Z");
    const stale = service.preview();
    const key = service.store.draft!.triggers[0]!.key;
    service.changeSchedule(key, { timezone: "Asia/Shanghai", spec: { kind: "weekly", hour: 16, weekdays: [5] } });
    const current = service.preview();
    first.resolve({ nextRuns: [] });
    await stale;
    assert.equal(service.store.preview.times[0], "2026-12-11T08:00:00.000Z");
    assert.equal(service.store.preview.loading, false);
    second.resolve({ nextRuns: ["2026-12-18T08:00Z"] });
    await current;
    assert.deepEqual(service.store.preview.times, ["2026-12-18T08:00Z"]);
  });
});

const navigation = {
  openThread: () => undefined,
  openRouterThread: async () => undefined,
  login: () => undefined,
};

describe("Automation controls", () => {
  it("saves an 8,000-code-point prompt and blocks a longer prompt", async (ctx) => {
    const prompts: string[] = [];
    const service = new AutomationService({
      definitions: {
        create: async ({ prompt }: { prompt: string }) => {
          prompts.push(prompt);
          return makeAutomation("auto-new", { prompt });
        },
      },
    } as never, navigation, Date.now, "UTC");
    ctx.after(() => service.dispose());

    const prompt = "测😀".repeat(4000);
    service.create();
    service.changeDraft({ title: "Daily digest", prompt: prompt + "a" });
    await service.save();
    assert.equal(prompts.length, 0);
    assert.equal(service.store.saveBlocked, "automations.service.validation.promptTooLong");

    service.changeDraft({ prompt });
    assert.equal(service.store.saveBlocked, "");
    await service.save();
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0] === prompt, "the full prompt reaches create");
  });

  it("creates a single GitHub trigger, keeping both drafts when switching", async (ctx) => {
    const service = new AutomationService({
      definitions: { list: async () => ({ automations: [], nextPageToken: "" }) },
      github: {
        catalog: async () => ({ available: true, triggers: [{ event: "pr_updated", fields: [] }] }),
        repositories: async () => [{ id: "repo", status: "active" }],
      },
    } as never, navigation);
    ctx.after(() => service.dispose());
    await service.activate();
    service.setFilter("event");
    service.create();
    const draft = service.store.draft!;
    const key = draft.triggers[0]!.key;
    assert.equal(draft.triggers.length, 1);
    assert.equal(draft.triggers[0]!.type, "github");
    service.switchTrigger(key, "schedule");
    service.changeSchedule(key, { timezone: "UTC", spec: { kind: "daily", hour: 10, excludedWeekdays: [0, 2, 4, 6] } });
    service.switchTrigger(key, "github");
    assert.equal(service.isDraftDirty(), false);
    service.switchTrigger(key, "schedule");
    const trigger = draft.triggers[0]!;
    assert.ok(trigger.type === "schedule");
    assert.equal(encodeSchedule(trigger.schedule)[0]?.cron, "0 10 * * 1,3,5");
  });

  it("does not prompt to discard after restoring a daily schedule", async (ctx) => {
    const service = new AutomationService({
      definitions: {
        list: async () => ({ automations: [makeAutomation("a")], nextPageToken: "" }),
        runs: async () => ({ runs: [], nextPageToken: "" }),
      },
    } as never, navigation);
    ctx.after(() => service.dispose());
    await service.refresh();
    service.edit("a");
    const trigger = service.store.draft!.triggers[0]!;
    assert.ok(trigger.type === "schedule");
    const { timezone, spec } = trigger.schedule;
    service.changeSchedule(trigger.key, { timezone, spec: { ...spec, excludedWeekdays: [0, 6] } });
    assert.equal(service.isDraftDirty(), true);
    service.changeSchedule(trigger.key, { timezone, spec: { ...spec, excludedWeekdays: [] } });
    assert.equal(service.isDraftDirty(), false);
  });

  it("retries the saved revision once and waits for cancellation acknowledgement", async (ctx) => {
    const item = makeAutomation("a", { syncState: "failed" });
    const run = makeRun("r", "a");
    const update = deferred<typeof item>();
    const cancel = deferred<typeof run>();
    const writes: string[] = [];
    const service = new AutomationService({
      definitions: {
        list: async () => ({ automations: [item], nextPageToken: "" }),
        runs: async () => ({ runs: [run], nextPageToken: "" }),
        update: (id: string, revision: string) => {
          writes.push(id, revision);
          return update.promise;
        },
        cancelRun: () => cancel.promise,
      },
    } as never, navigation);
    ctx.after(() => service.dispose());
    await service.refresh();
    const retry = service.resync("a");
    await service.resync("a");
    assert.deepEqual(writes, ["a", "rev-1"]);
    update.resolve({ ...item, revision: "rev-2", syncState: "synced" });
    await retry;
    assert.equal(service.store.items[0]?.syncState, "synced");
    const pending = service.cancelRun("r");
    assert.equal(service.store.runs[0]?.state, "running");
    assert.equal(service.canCancelRun("r"), false);
    assert.deepEqual(service.store.cancellingRunIds, ["r"]);
    cancel.resolve({ ...run, state: "cancelled" });
    await pending;
    assert.equal(service.store.runs[0]?.state, "cancelled");
    assert.deepEqual(service.store.cancellingRunIds, []);
  });

  it("labels quota skips without a generic failure", () => {
    assert.equal(automationRunReasonLabel((key) => key, "usage_limited"), "common.automationRun.reasons.usage_limited");
  });

  it("edits compact GitHub filters and handles realistic revoked disconnect without spurious alerts", async (ctx) => {
    let repos = [
      { id: "conn-1", repositoryId: "r1", name: "acme/repo", status: "active", revision: "1", hookId: "h1", private: true },
      { id: "conn-2", repositoryId: "r2", name: "acme/sdk", status: "active", revision: "1", hookId: "h2", private: false },
    ];
    let repairedId = "";
    const service = new AutomationService({
      definitions: { list: async () => ({ automations: [], nextPageToken: "" }) },
      github: {
        catalog: async () => ({
          available: true,
          triggers: [{ event: "pr_ready", fields: ["branches", "excludeDrafts", "regex"] }],
        }),
        repositories: async () => repos.map((repo) => ({ ...repo })),
        repair: async (id: string) => {
          repairedId = id;
          return repos[0]!;
        },
        disconnect: async (id: string) => {
          repos = repos.map((repo) =>
            repo.id === id ? { ...repo, status: "revoked", hookId: "" } : repo,
          );
          return { webhookDeleted: true };
        },
      },
    } as never, navigation);
    ctx.after(() => service.dispose());

    await service.activate();
    service.setFilter("event");
    service.create();
    const trigger = service.store.draft!.triggers[0]!;
    assert.equal(trigger.type, "github");
    assert.equal(trigger.trigger.repositoryConnectionId, "conn-1");

    service.changeGitHubFilter(trigger.key, "branches", "main, release/*");
    service.changeGitHubFilter(trigger.key, "regex", "^/review ");
    service.changeGitHubFilter(trigger.key, "excludeDrafts", true);
    assert.deepEqual(trigger.trigger.branches, ["main", "release/*"]);
    assert.equal(trigger.trigger.regex, "^/review ");
    assert.equal(trigger.trigger.excludeDrafts, true);

    service.changeGitHubFilter(trigger.key, "branches", undefined);
    assert.equal("branches" in trigger.trigger, false);

    await service.repairGitHubRepository("conn-1");
    assert.equal(repairedId, "conn-1");
    assert.equal(service.store.github.notice, "automations.service.webhookRepaired");

    // Disconnect an unused repo: backend keeps it as status="revoked" in list responses.
    await service.disconnectGitHubRepository("conn-2");
    await service.refreshGitHub(true);
    assert.equal(service.store.github.repositories.length, 2);
    assert.equal(
      service.store.github.repositories.find((r) => r.id === "conn-2")?.status,
      "revoked",
    );

    const summary = deriveGitHubConnectionsSummary(service.store.github, [trigger.trigger]);
    assert.equal(summary.activeCount, 1);
    assert.equal(summary.revokedCount, 1);
    assert.equal(summary.unhealthyCount, 0);
    assert.deepEqual(summary.statusPill, {
      tone: "green",
      kind: "connected",
      activeCount: 1,
    });
  });

  const makeConnectedGitHubUserPort = () => ({
    connection: async () => ({
      userId: "u1",
      status: "connected" as const,
      login: "octocat",
      enabled: true,
      manageUrl: "https://github.com/settings/connections",
      scopes: ["repo"],
    }),
    repositories: async () => ({
      repositories: [
        {
          repositoryId: "r1",
          name: "cloud",
          fullName: "acme/repo",
          htmlUrl: "https://github.com/acme/repo",
          defaultBranch: "main",
          private: true,
          admin: true,
        },
      ],
      nextPage: "",
    }),
  });

  function repositoryLifecycle(
    disconnectOutcome: "success" | "not-found" | "uncertain" | "uncertain-revoked" = "success",
    initiallyPaused = false,
  ) {
    const pauseReason = "github_repository_disconnected";
    let repository = {
      id: "conn-1",
      repositoryId: "r1",
      name: "acme/repo",
      status: initiallyPaused ? "revoked" : "active",
      revision: "1",
      hookId: initiallyPaused ? "" : "h1",
      private: true,
    };
    let saved = makeAutomation("auto-github", {
      state: initiallyPaused ? "paused" : "enabled",
      pauseReason: initiallyPaused ? pauseReason : "",
      triggers: [
        { id: "tr-github", type: "github", event: "pr_ready", repositoryConnectionId: repository.id },
      ],
    });
    const scheduled = makeAutomation("auto-scheduled");
    const service = new AutomationService({
      definitions: {
        list: async () => ({ automations: [{ ...saved }, scheduled], nextPageToken: "" }),
        runs: async () => ({ runs: [], nextPageToken: "" }),
        update: async (_id: string, revision: string) => {
          if (revision !== saved.revision) {
            throw new DokodServerError("revision conflict", 200, "AUTOMATION_REVISION_CONFLICT");
          }
          return saved;
        },
      },
      github: {
        catalog: async () => ({ available: true, triggers: [{ event: "pr_ready", fields: [] }] }),
        repositories: async () =>
          repository.status === "revoked" && disconnectOutcome === "uncertain" ? [] : [repository],
        disconnect: async () => {
          repository = { ...repository, status: "revoked", revision: "2", hookId: "" };
          saved = { ...saved, revision: "rev-2", state: "paused", pauseReason };
          if (disconnectOutcome === "not-found") {
            throw new DokodServerError("binding not found", 200, "NOT_FOUND");
          }
          if (disconnectOutcome === "uncertain" || disconnectOutcome === "uncertain-revoked") {
            throw new DokodServerError("unconfirmed", 200, "INTERNAL", true);
          }
          return { webhookDeleted: false };
        },
        connect: async () => {
          repository = { ...repository, status: "active", revision: "3", hookId: "h3" };
          saved = { ...saved, revision: "rev-3", state: "enabled", pauseReason: "" };
          return repository;
        },
      },
      githubUser: makeConnectedGitHubUserPort(),
    } as never, navigation);
    return {
      service,
      updateOnServer: (patch: Partial<typeof saved>) => { saved = { ...saved, ...patch }; },
    };
  }

  for (const outcome of ["success", "not-found", "uncertain", "uncertain-revoked"] as const) {
    it(`refreshes saved automations when repository disconnect is confirmed (${outcome})`, async (ctx) => {
      const { service } = repositoryLifecycle(outcome);
      ctx.after(() => service.dispose());
      await service.activate();
      service.edit("auto-github");

      await service.disconnectGitHubRepository("conn-1");

      assert.deepEqual(
        service.store.items.map(({ id, state, pauseReason }) => ({ id, state, pauseReason })),
        [
          { id: "auto-github", state: "paused", pauseReason: "github_repository_disconnected" },
          { id: "auto-scheduled", state: "enabled", pauseReason: "" },
        ],
      );
      assert.equal(service.store.draft?.revision, "rev-2");
      assert.equal(service.store.github.error, "");
      if (outcome === "success") {
        assert.equal(service.store.github.notice, "automations.service.webhookCleanupManual");
      }
    });
  }

  it("refreshes the saved automation and open draft when the same binding is reconnected", async (ctx) => {
    const { service } = repositoryLifecycle("success", true);
    ctx.after(() => service.dispose());
    await service.activate();
    await service.refreshGitHubUser();
    service.edit("auto-github");
    service.changeDraft({ prompt: "Review the selected changes" });

    await service.connectUserGitHubRepository("r1");

    assert.equal(service.store.github.repositories[0]?.id, "conn-1");
    const savedItem = service.store.items.find(({ id }) => id === "auto-github");
    assert.equal(savedItem?.state, "enabled");
    assert.equal(savedItem?.pauseReason, "");
    assert.equal(service.store.draft?.revision, "rev-3");
    assert.equal(service.store.draft?.prompt, "Review the selected changes");
  });

  it("keeps the open draft revision when refreshed server content changed concurrently", async (ctx) => {
    const { service, updateOnServer } = repositoryLifecycle();
    ctx.after(() => service.dispose());
    await service.activate();
    service.edit("auto-github");
    service.changeDraft({ prompt: "Review the selected changes" });

    updateOnServer({ revision: "rev-2", updatedAt: "2026-12-13T00:00:00Z", state: "paused" });
    await service.refresh();
    assert.equal(service.store.draft?.revision, "rev-2");

    updateOnServer({ revision: "rev-3", state: "enabled", title: "Renamed on the server" });
    await service.refresh();
    assert.equal(service.store.draft?.revision, "rev-2");
    assert.equal(service.store.draft?.title, "Daily digest");
    assert.equal(service.store.draft?.prompt, "Review the selected changes");

    await service.save();
    assert.equal(service.store.draftError, "automations.service.errors.AUTOMATION_REVISION_CONFLICT");
  });

  it("clears a disconnected repo from a new draft and auto-selects the new binding ID on reconnect", async (ctx) => {
    let repos = [
      { id: "conn-1", repositoryId: "r1", name: "acme/repo", status: "active", revision: "1", hookId: "h1", private: true },
    ];
    let createdPayload: unknown = null;
    const service = new AutomationService({
      definitions: {
        list: async () => ({ automations: [], nextPageToken: "" }),
        create: async (input: unknown) => {
          createdPayload = input;
          return makeAutomation("auto-new", {
            triggers: [
              { id: "tr-new", type: "github", event: "pr_ready", repositoryConnectionId: "conn-2", repository: "acme/repo" },
            ],
          });
        },
      },
      github: {
        catalog: async () => ({
          available: true,
          triggers: [{ event: "pr_ready", fields: [] }],
        }),
        repositories: async () => repos.map((repo) => ({ ...repo })),
        disconnect: async (id: string) => {
          repos = repos.map((repo) =>
            repo.id === id ? { ...repo, status: "revoked", hookId: "" } : repo,
          );
          return { webhookDeleted: true };
        },
        connect: async (repositoryId: string) => {
          const next = { id: "conn-2", repositoryId, name: "acme/repo", status: "active", revision: "2", hookId: "h2", private: true };
          repos = [next];
          return next;
        },
      },
      githubUser: makeConnectedGitHubUserPort(),
    } as never, navigation);
    ctx.after(() => service.dispose());

    await service.activate();
    await service.refreshGitHubUser();
    service.setFilter("event");
    service.create();
    service.changeDraft({ title: "PR review", prompt: "Review PRs" });

    const trigger = service.store.draft!.triggers[0]!;
    assert.equal(trigger.type, "github");
    assert.equal(trigger.trigger.repositoryConnectionId, "conn-1");
    assert.equal(service.store.saveBlocked, "");

    await service.disconnectGitHubRepository("conn-1");
    assert.equal(trigger.trigger.repositoryConnectionId, "");
    assert.equal(service.store.saveBlocked, "automations.service.validation.githubInvalidRepo");

    await service.connectUserGitHubRepository("r1");
    assert.equal(trigger.trigger.repositoryConnectionId, "conn-2");
    assert.equal(service.store.saveBlocked, "");

    await service.save();
    assert.equal(
      (createdPayload as { triggers: Array<{ repositoryConnectionId: string }> }).triggers[0]?.repositoryConnectionId,
      "conn-2",
    );
  });

  it("restores cleared new-draft repo selection when disconnect fails and rolls back", async (ctx) => {
    sonnerStub.toastErrors.length = 0;
    const disconnectGate = deferred<{ webhookDeleted: boolean }>();
    const service = new AutomationService({
      definitions: { list: async () => ({ automations: [], nextPageToken: "" }) },
      github: {
        catalog: async () => ({
          available: true,
          triggers: [{ event: "pr_ready", fields: [] }],
        }),
        repositories: async () => [
          { id: "conn-1", repositoryId: "r1", name: "acme/repo", status: "active", revision: "1", hookId: "h1", private: true },
        ],
        disconnect: () => disconnectGate.promise,
      },
    } as never, navigation);
    ctx.after(() => service.dispose());

    await service.activate();
    service.setFilter("event");
    service.create();
    service.changeDraft({ title: "PR review", prompt: "Review PRs" });
    const trigger = service.store.draft!.triggers[0]!;
    assert.equal(trigger.type, "github");

    const pending = service.disconnectGitHubRepository("conn-1");
    assert.equal(trigger.trigger.repositoryConnectionId, "");

    disconnectGate.reject(new Error("network failed"));
    await pending;
    assert.equal(trigger.trigger.repositoryConnectionId, "conn-1");
    assert.equal(service.store.saveBlocked, "");
  });

  it("keeps disconnected binding on saved draft until reconnect, and only backfills empty or stale triggers across multiple triggers", async (ctx) => {
    let repos = [
      { id: "conn-keep", repositoryId: "r-keep", name: "acme/sdk", status: "active", revision: "1", hookId: "h-keep", private: false },
      { id: "conn-1", repositoryId: "r1", name: "acme/repo", status: "active", revision: "1", hookId: "h1", private: true },
    ];
    const savedItem = makeAutomation("auto-gh-multi", {
      triggers: [
        { id: "tr-keep", type: "github", event: "pr_ready", repositoryConnectionId: "conn-keep", repository: "acme/sdk" },
        { id: "tr-stale", type: "github", event: "pr_updated", repositoryConnectionId: "conn-1", repository: "acme/repo" },
      ],
    });
    const service = new AutomationService({
      definitions: {
        list: async () => ({ automations: [savedItem], nextPageToken: "" }),
        runs: async () => ({ runs: [], nextPageToken: "" }),
      },
      github: {
        catalog: async () => ({
          available: true,
          triggers: [
            { event: "pr_ready", fields: [] },
            { event: "pr_updated", fields: [] },
          ],
        }),
        repositories: async () => repos.map((repo) => ({ ...repo })),
        disconnect: async (id: string) => {
          repos = repos.map((repo) =>
            repo.id === id ? { ...repo, status: "revoked", hookId: "" } : repo,
          );
          return { webhookDeleted: true };
        },
        connect: async (repositoryId: string) => {
          const next = { id: "conn-2", repositoryId, name: "acme/repo", status: "active", revision: "2", hookId: "h2", private: true };
          repos = [repos[0]!, next];
          return next;
        },
      },
      githubUser: makeConnectedGitHubUserPort(),
    } as never, navigation);
    ctx.after(() => service.dispose());

    await service.activate();
    await service.refreshGitHubUser();
    service.edit("auto-gh-multi");

    service.addTrigger("github");
    const emptyTrigger = service.store.draft!.triggers[2]!;
    assert.equal(emptyTrigger.type, "github");
    service.changeGitHubTrigger(emptyTrigger.key, { repositoryConnectionId: "" });

    await service.disconnectGitHubRepository("conn-1");
    const keepTrigger = service.store.draft!.triggers[0]!;
    const staleTrigger = service.store.draft!.triggers[1]!;
    assert.equal(keepTrigger.type, "github");
    assert.equal(staleTrigger.type, "github");
    assert.equal(keepTrigger.trigger.repositoryConnectionId, "conn-keep");
    assert.equal(staleTrigger.trigger.repositoryConnectionId, "conn-1");
    assert.equal(emptyTrigger.trigger.repositoryConnectionId, "");
    assert.equal(service.store.saveBlocked, "automations.service.validation.githubInvalidRepo");

    await service.connectUserGitHubRepository("r1");
    assert.equal(keepTrigger.trigger.repositoryConnectionId, "conn-keep");
    assert.equal(staleTrigger.trigger.repositoryConnectionId, "conn-2");
    assert.equal(emptyTrigger.trigger.repositoryConnectionId, "conn-2");
    assert.equal(service.store.saveBlocked, "");
    assert.equal(service.isDraftDirty(), true);
  });

  it("surfaces OAuth popup-block failure in userAccess.error and flips connection status on GITHUB_REAUTH_REQUIRED", async (ctx) => {
    let failReposWithReauth = false;
    const service = new AutomationService({
      definitions: { list: async () => ({ automations: [], nextPageToken: "" }) },
      github: {
        catalog: async () => ({
          available: true,
          triggers: [{ event: "pr_ready", fields: [] }],
        }),
        repositories: async () => [
          { id: "conn-1", repositoryId: "r1", name: "acme/repo", status: "active", revision: "1", hookId: "h1", private: true },
        ],
      },
      githubUser: {
        connection: async () => ({
          userId: "u1",
          status: "connected",
          login: "octocat",
          enabled: true,
          manageUrl: "https://github.com/settings/connections",
          scopes: ["repo"],
        }),
        authorize: async () => ({ authorizeUrl: "https://github.com/login/oauth/authorize" }),
        repositories: async () => {
          if (failReposWithReauth) {
            throw new DokodServerError(
              "token revoked",
              401,
              "GITHUB_REAUTH_REQUIRED",
            );
          }
          return {
            repositories: [
              {
                repositoryId: "r1",
                name: "cloud",
                fullName: "acme/repo",
                htmlUrl: "https://github.com/acme/repo",
                defaultBranch: "main",
                private: true,
                admin: true,
              },
            ],
            nextPage: "page-2",
          };
        },
        readRepositoryFile: async () => ({ path: "README.md", sha: "1", content: "" }),
      },
    } as never, navigation);
    ctx.after(() => service.dispose());

    await service.activate();
    await service.refreshGitHubUser();
    assert.equal(service.store.github.userAccess.connection?.status, "connected");
    assert.equal(service.store.github.userAccess.repositories.length, 1);

    // Simulate OAuth authorization popup blocked (no window.open in Node -> connectGitHub rejects).
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        open: () => null,
        location: { origin: "https://example.test" },
      },
    });
    try {
      await service.authorizeGitHub();
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: prevWindow,
      });
    }
    assert.ok(service.store.github.userAccess.error.length > 0);

    // Simulate external token revocation when loading more repos.
    failReposWithReauth = true;
    await service.loadUserGitHubRepositories(true);
    assert.equal(service.store.github.userAccess.connection?.status, "reauth_required");
    assert.deepEqual(service.store.github.userAccess.repositories, []);
    assert.equal(service.store.github.userAccess.nextPage, "");

    const summary = deriveGitHubConnectionsSummary(service.store.github, [
      { repositoryConnectionId: "conn-1" },
    ]);
    assert.deepEqual(summary.statusPill, {
      tone: "amber",
      kind: "reauth_required",
      activeCount: 1,
    });
    assert.deepEqual(summary.inlineBanner, {
      tone: "danger",
      kind: "reauth_required",
    });
  });

  it("marks GitHub reauth_required when creating an automation fails with GITHUB_REAUTH_REQUIRED", async (ctx) => {
    const service = new AutomationService({
      definitions: {
        list: async () => ({ automations: [], nextPageToken: "" }),
        create: async () => {
          throw new DokodServerError("token revoked", 401, "GITHUB_REAUTH_REQUIRED");
        },
      },
      github: {
        catalog: async () => ({
          available: true,
          triggers: [{ event: "pr_ready", fields: [] }],
        }),
        repositories: async () => [
          { id: "conn-1", repositoryId: "r1", name: "acme/repo", status: "active", revision: "1", hookId: "h1", private: true },
        ],
      },
      githubUser: {
        connection: async () => ({
          userId: "u1",
          status: "connected",
          login: "octocat",
          enabled: true,
          manageUrl: "https://github.com/settings/connections",
          scopes: ["repo"],
        }),
        authorize: async () => ({ authorizeUrl: "https://github.com/login/oauth/authorize" }),
        repositories: async () => ({
          repositories: [
            {
              repositoryId: "r1",
              name: "cloud",
              fullName: "acme/repo",
              htmlUrl: "https://github.com/acme/repo",
              defaultBranch: "main",
              private: true,
              admin: true,
            },
          ],
          nextPage: "page-2",
        }),
        readRepositoryFile: async () => ({ path: "README.md", sha: "1", content: "" }),
      },
    } as never, navigation);
    ctx.after(() => service.dispose());

    await service.activate();
    await service.refreshGitHubUser();
    service.setFilter("event");
    service.create();
    service.changeDraft({ title: "PR review", prompt: "Review ready PRs" });

    assert.equal(service.store.github.userAccess.connection?.status, "connected");
    assert.equal(service.store.github.userAccess.repositories.length, 1);

    await service.save();

    assert.equal(
      service.store.draftError,
      "automations.service.errors.GITHUB_REAUTH_REQUIRED",
    );
    assert.equal(service.store.github.userAccess.connection?.status, "reauth_required");
    assert.deepEqual(service.store.github.userAccess.repositories, []);
    assert.equal(service.store.github.userAccess.nextPage, "");

    const trigger = service.store.draft!.triggers[0]!;
    assert.equal(trigger.type, "github");
    const summary = deriveGitHubConnectionsSummary(service.store.github, [trigger.trigger]);
    assert.deepEqual(summary.statusPill, {
      tone: "amber",
      kind: "reauth_required",
      activeCount: 1,
    });
    assert.deepEqual(summary.inlineBanner, {
      tone: "danger",
      kind: "reauth_required",
    });
  });

  it("marks GitHub reauth_required when edit save fails with GITHUB_REAUTH_REQUIRED", async (ctx) => {
    sonnerStub.toastErrors.length = 0;
    const item = makeAutomation("auto-gh-1", {
      triggers: [
        {
          id: "tr-gh-1",
          type: "github",
          event: "pr_ready",
          repositoryConnectionId: "conn-1",
          repository: "acme/repo",
        },
      ],
    });
    const updateGate = deferred<typeof item>();
    const service = new AutomationService({
      definitions: {
        list: async () => ({ automations: [item], nextPageToken: "" }),
        runs: async () => ({ runs: [], nextPageToken: "" }),
        preview: async () => ({ nextRuns: [], nextRunsError: "" }),
        update: () => updateGate.promise,
        get: async () => item,
      },
      github: {
        catalog: async () => ({
          available: true,
          triggers: [{ event: "pr_ready", fields: [] }],
        }),
        repositories: async () => [
          { id: "conn-1", repositoryId: "r1", name: "acme/repo", status: "active", revision: "1", hookId: "h1", private: true },
        ],
      },
      githubUser: {
        connection: async () => ({
          userId: "u1",
          status: "connected",
          login: "octocat",
          enabled: true,
          manageUrl: "https://github.com/settings/connections",
          scopes: ["repo"],
        }),
        authorize: async () => ({ authorizeUrl: "https://github.com/login/oauth/authorize" }),
        repositories: async () => ({
          repositories: [
            {
              repositoryId: "r1",
              name: "cloud",
              fullName: "acme/repo",
              htmlUrl: "https://github.com/acme/repo",
              defaultBranch: "main",
              private: true,
              admin: true,
            },
          ],
          nextPage: "page-2",
        }),
        readRepositoryFile: async () => ({ path: "README.md", sha: "1", content: "" }),
      },
    } as never, navigation);
    ctx.after(() => service.dispose());

    await service.activate();
    await service.refreshGitHubUser();
    service.edit("auto-gh-1");
    service.changeDraft({ title: "Updated PR review" });

    assert.equal(service.store.github.userAccess.connection?.status, "connected");
    assert.equal(service.store.github.userAccess.repositories.length, 1);

    const savePromise = service.save();
    assert.equal(service.store.saving, true);
    assert.equal(service.store.draft?.id, "auto-gh-1");

    updateGate.reject(
      new DokodServerError("token revoked", 401, "GITHUB_REAUTH_REQUIRED"),
    );
    await savePromise;

    // Draft stays open with error message, item stays unchanged, AND GitHub auth status flips immediately.
    assert.equal(service.store.saving, false);
    assert.equal(service.store.items[0]?.title, "Daily digest");
    assert.equal(service.store.draft?.title, "Updated PR review");
    assert.equal(
      service.store.draftError,
      "automations.service.errors.GITHUB_REAUTH_REQUIRED",
    );
    assert.equal(service.store.github.userAccess.connection?.status, "reauth_required");
    assert.deepEqual(service.store.github.userAccess.repositories, []);
    assert.equal(service.store.github.userAccess.nextPage, "");

    const trigger = service.store.draft!.triggers[0]!;
    assert.equal(trigger.type, "github");
    const summary = deriveGitHubConnectionsSummary(service.store.github, [trigger.trigger]);
    assert.deepEqual(summary.statusPill, {
      tone: "amber",
      kind: "reauth_required",
      activeCount: 1,
    });
    assert.deepEqual(summary.inlineBanner, {
      tone: "danger",
      kind: "reauth_required",
    });
  });

  it("tracks localAttachmentFile for non-image draft previews across upload, failed save, removal, and close", async (ctx) => {
    const item = makeAutomation("auto-files");
    const updateGate = deferred<typeof item>();
    const port = {
      definitions: {
        list: async () => ({ automations: [item], nextPageToken: "" }),
        runs: async () => ({ runs: [], nextPageToken: "" }),
        preview: async () => ({ nextRuns: [], nextRunsError: "" }),
        update: () => updateGate.promise,
        get: async () => item,
      },
      upload: async () => "res-pdf-1",
    };
    const navigation = {
      openThread: () => undefined,
      openRouterThread: async () => undefined,
      login: () => undefined,
    };

    const service = new AutomationService(port as never, navigation, () => 1_700_000_000_000, "UTC");
    ctx.after(() => service.dispose());

    await service.refresh();
    service.edit("auto-files");
    const pdfFile = new File([new Uint8Array(2048)], "weekly-kpi.pdf", {
      type: "application/pdf",
    });
    await service.addFiles([pdfFile]);

    assert.equal(service.store.attachments.length, 1);
    const attached = service.store.attachments[0]!;
    assert.equal(attached.status, "ready");
    assert.equal(attached.mimeType, "application/pdf");
    assert.equal(attached.sizeBytes, 2048);
    assert.equal(service.localAttachmentFile(attached.id), pdfFile);

    // Editor stays open while saving and after a failed save, keeping the local File lookup intact.
    const savePromise = service.save();
    assert.equal(service.store.saving, true);
    assert.equal(service.localAttachmentFile(attached.id), pdfFile);
    updateGate.reject(new Error("network failed"));
    await savePromise;

    assert.equal(service.store.saving, false);
    assert.equal(service.store.draft?.id, "auto-files");
    assert.equal(service.localAttachmentFile(attached.id), pdfFile);

    // Removing the attachment drops the local File entry; closing clears any remaining ones.
    service.removeAttachment(attached.id);
    assert.equal(service.localAttachmentFile(attached.id), undefined);

    const csvFile = new File([new Uint8Array(512)], "metrics.csv", { type: "text/csv" });
    await service.addFiles([csvFile]);
    const csvId = service.store.attachments[0]!.id;
    assert.equal(service.localAttachmentFile(csvId), csvFile);
    service.closeEditor();
    assert.equal(service.localAttachmentFile(csvId), undefined);
  });
});
