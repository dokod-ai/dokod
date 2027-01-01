import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DokodServerError } from "@dokod/sdk";
import type { DokodPort } from "../ports/dokodPort";
import type { AgentWorkbenchService } from "../contract";
import { RunOutputsService, SharedDeliveredRunOutputs } from "./runOutputsService.ts";

type RunOutputsResponse = Awaited<ReturnType<DokodPort["runOutputs"]>>;

function makePublishedResponse(
  workspacePath: string,
  attachmentId: string,
  delivered = true,
): RunOutputsResponse {
  return {
    delivered,
    files: [
      {
        workspacePath,
        attachment: {
          id: attachmentId,
          name: workspacePath.slice(workspacePath.lastIndexOf("/") + 1),
          mimeType: "text/html",
          sizeBytes: "1024",
          createdAt: "2026-12-13T00:00:00Z",
          expiresAt: "2026-12-14T00:00:00Z",
        },
      },
    ],
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

describe("RunOutputsService", () => {

  it("answers for a Run once its files were read, even when there are none yet or the read failed", async () => {
    let settle!: (outputs: RunOutputsResponse) => void;
    const service = new RunOutputsService({
      runOutputs: (threadId) => {
        if (threadId === "refused") return Promise.reject(new DokodServerError("no", 200, "PERMISSION_DENIED"));
        return new Promise((resolve) => { settle = resolve; });
      },
    });
    service.watch("worker", "turn");
    await flushMicrotasks();
    assert.equal(service.status("worker", "turn", "/chart.png"), "pending");
    assert.equal(service.answered("worker", "turn"), false);

    settle({ delivered: false, files: [] });
    await flushMicrotasks();
    assert.equal(service.status("worker", "turn", "/chart.png"), "pending");
    assert.equal(service.answered("worker", "turn"), true);

    service.watch("refused", "turn");
    await flushMicrotasks();
    assert.equal(service.answered("refused", "turn"), true);
    service.dispose();
  });

  it("auto-switches from pending to published via backoff fallback poll when realtime hints are missed", async () => {
    let calls = 0;
    const port: Pick<DokodPort, "runOutputs"> = {
      async runOutputs(threadId, runId) {
        assert.equal(threadId, "worker-thread-1");
        assert.equal(runId, "worker-turn-1");
        calls += 1;
        if (calls < 3) {
          return { files: [], delivered: false };
        }
        return makePublishedResponse("/tmp/diagram.html", "att-inline-1", true);
      },
    };

    const service = new RunOutputsService(port, undefined, undefined, undefined, {
      backoffMs: [15, 20],
      timeoutMs: 500,
    });

    const notifications: string[] = [];
    const unsubscribe = service.subscribe(() => {
      notifications.push(service.status("worker-thread-1", "worker-turn-1", "/tmp/diagram.html"));
    });

    const unwatch = service.watch("worker-thread-1", "worker-turn-1");
    assert.equal(service.status("worker-thread-1", "worker-turn-1", "/tmp/diagram.html"), "pending");
    assert.equal(service.file("worker-thread-1", "worker-turn-1", "/tmp/diagram.html"), null);

    await wait(90);

    assert.equal(calls, 3);
    assert.equal(service.status("worker-thread-1", "worker-turn-1", "/tmp/diagram.html"), "published");
    assert.equal(
      service.file("worker-thread-1", "worker-turn-1", "/tmp/diagram.html")?.attachmentId,
      "att-inline-1",
    );
    assert.ok(notifications.includes("published"));

    // Once delivered, no further fallback polls occur.
    await wait(50);
    assert.equal(calls, 3);

    unwatch();
    unsubscribe();
    service.dispose();
  });

  it("refreshes immediately on dokod.thread.run.outputs.changed realtime hint without waiting for backoff", async () => {
    let calls = 0;
    let hintHandler:
      | {
          apply(payload: { threadId: string; runId: string }): void;
          reread(): void;
        }
      | undefined;

    const onRealtimeHint = ((name: string, sub: unknown) => {
      if (name === "dokod.thread.run.outputs.changed") {
        hintHandler = sub as typeof hintHandler;
      }
      return () => {
        hintHandler = undefined;
      };
    }) as unknown as AgentWorkbenchService["onRealtimeHint"];

    const port: Pick<DokodPort, "runOutputs"> = {
      async runOutputs() {
        calls += 1;
        if (calls === 1) return { files: [], delivered: false };
        return makePublishedResponse("/tmp/chart.html", "att-hint-1", true);
      },
    };

    const service = new RunOutputsService(port, undefined, undefined, onRealtimeHint, {
      backoffMs: [5000],
      timeoutMs: 10_000,
    });

    const unwatch = service.watch("worker-s2", "turn-2");
    await flushMicrotasks();
    assert.equal(calls, 1);
    assert.equal(service.status("worker-s2", "turn-2", "/tmp/chart.html"), "pending");

    assert.ok(hintHandler);
    hintHandler.apply({ threadId: "worker-s2", runId: "turn-2" });
    await flushMicrotasks();

    assert.equal(calls, 2);
    assert.equal(service.status("worker-s2", "turn-2", "/tmp/chart.html"), "published");
    assert.equal(service.file("worker-s2", "turn-2", "/tmp/chart.html")?.attachmentId, "att-hint-1");

    unwatch();
    service.dispose();
    assert.equal(hintHandler, undefined);
  });

  it("stops polling on timeout, surfaces timed_out, and recovers via manual retry or late hint", async () => {
    let now = 1000;
    let calls = 0;
    let ready = false;
    let hintHandler:
      | { apply(payload: { threadId: string; runId: string }): void; reread(): void }
      | undefined;

    const onRealtimeHint = ((name: string, sub: unknown) => {
      if (name === "dokod.thread.run.outputs.changed") {
        hintHandler = sub as typeof hintHandler;
      }
      return () => {
        hintHandler = undefined;
      };
    }) as unknown as AgentWorkbenchService["onRealtimeHint"];

    const port: Pick<DokodPort, "runOutputs"> = {
      async runOutputs() {
        calls += 1;
        if (!ready) return { files: [], delivered: false };
        return makePublishedResponse("/tmp/report.html", "att-after-retry", true);
      },
    };

    const service = new RunOutputsService(port, undefined, undefined, onRealtimeHint, {
      backoffMs: [15],
      timeoutMs: 40,
      now: () => now,
    });

    const unwatch = service.watch("worker-timeout", "turn-timeout");
    await flushMicrotasks();
    assert.equal(calls, 1);

    // Advance virtual clock beyond timeoutMs and wait for the scheduled poll to settle.
    now += 50;
    await wait(35);

    assert.equal(service.status("worker-timeout", "turn-timeout", "/tmp/report.html"), "timed_out");
    const callsAtTimeout = calls;

    // Must not keep polling after timing out.
    await wait(40);
    assert.equal(calls, callsAtTimeout);

    // Manual retry resets timeout window and resolves immediately when now published.
    ready = true;
    service.retry("worker-timeout", "turn-timeout");
    assert.equal(service.status("worker-timeout", "turn-timeout", "/tmp/report.html"), "pending");
    await flushMicrotasks();

    assert.equal(service.status("worker-timeout", "turn-timeout", "/tmp/report.html"), "published");
    assert.equal(
      service.file("worker-timeout", "turn-timeout", "/tmp/report.html")?.attachmentId,
      "att-after-retry",
    );

    unwatch();

    // Verify a late realtime hint also heals a timed-out watch without manual click.
    ready = false;
    const unwatch2 = service.watch("worker-late", "turn-late");
    await flushMicrotasks();
    now += 50;
    await wait(35);
    assert.equal(service.status("worker-late", "turn-late", "/tmp/report.html"), "timed_out");

    ready = true;
    hintHandler?.apply({ threadId: "worker-late", runId: "turn-late" });
    await flushMicrotasks();
    assert.equal(service.status("worker-late", "turn-late", "/tmp/report.html"), "published");

    unwatch2();
    service.dispose();
  });

  it("retries transient read errors, transitions to failed on persistent or non-retryable errors, and recovers on retry", async () => {
    let calls = 0;
    let shouldFail = true;

    const port: Pick<DokodPort, "runOutputs"> = {
      async runOutputs(threadId) {
        calls += 1;
        if (threadId === "non-retryable") {
          throw new DokodServerError("not found", 200, "NOT_FOUND");
        }
        if (threadId === "permission-denied") {
          throw new DokodServerError("denied", 200, "PERMISSION_DENIED");
        }
        if (threadId === "transient-server-error" && shouldFail) {
          throw new DokodServerError("temporarily unavailable", 200, "UNAVAILABLE");
        }
        if (shouldFail) {
          throw new Error("temporary network failure");
        }
        return makePublishedResponse("/tmp/ok.html", "att-recovered", true);
      },
    };

    const service = new RunOutputsService(port, undefined, undefined, undefined, {
      backoffMs: [10],
      timeoutMs: 500,
      maxConsecutiveErrors: 2,
    });

    // Non-retryable DokodServerError fails fast on the first attempt without scheduling backoff polls.
    for (const threadId of ["non-retryable", "permission-denied"]) {
      calls = 0;
      const unwatchFast = service.watch(threadId, "turn-1");
      await flushMicrotasks();
      assert.equal(calls, 1);
      assert.equal(service.status(threadId, "turn-1", "/tmp/ok.html"), "failed");
      await wait(30);
      assert.equal(calls, 1);
      unwatchFast();
    }

    // Retryable DokodServerError (e.g. UNAVAILABLE) still retries up to maxConsecutiveErrors.
    calls = 0;
    const unwatchUnavailable = service.watch("transient-server-error", "turn-u");
    await wait(45);
    assert.equal(calls, 2);
    assert.equal(service.status("transient-server-error", "turn-u", "/tmp/ok.html"), "failed");
    unwatchUnavailable();

    // Persistent transient errors stop after maxConsecutiveErrors and transition to failed.
    calls = 0;
    const unwatchRetry = service.watch("transient-thread", "turn-2");
    await wait(45);
    assert.equal(calls, 2);
    assert.equal(service.status("transient-thread", "turn-2", "/tmp/ok.html"), "failed");

    // No further background polling after failed state.
    await wait(30);
    assert.equal(calls, 2);

    // Clicking retry clears failure and fetches the published artifact.
    shouldFail = false;
    service.retry("transient-thread", "turn-2");
    await flushMicrotasks();
    assert.equal(service.status("transient-thread", "turn-2", "/tmp/ok.html"), "published");
    assert.equal(
      service.file("transient-thread", "turn-2", "/tmp/ok.html")?.attachmentId,
      "att-recovered",
    );

    unwatchRetry();
    service.dispose();
  });

  it("reads a transiently failed run again on remount, resume, or retry while paused, but not a permanent failure", async () => {
    let calls = 0;
    let failure: Error | null = new Error("temporary network failure");
    const service = new RunOutputsService(
      {
        async runOutputs() {
          calls += 1;
          if (failure) throw failure;
          return makePublishedResponse("/tmp/ok.html", "att-ok", true);
        },
      },
      undefined,
      undefined,
      undefined,
      { backoffMs: [5], timeoutMs: 500, maxConsecutiveErrors: 2 },
    );
    const status = (runId: string) => service.status("t", runId, "/tmp/ok.html");

    const unwatchFailed = service.watch("t", "remount");
    await wait(30);
    assert.equal(status("remount"), "failed");
    unwatchFailed();
    failure = null;
    service.watch("t", "remount");
    await flushMicrotasks();
    assert.equal(status("remount"), "published");

    failure = new Error("temporary network failure");
    service.watch("t", "resume");
    service.watch("t", "paused-retry");
    await wait(30);
    assert.equal(status("resume"), "failed");
    service.pause();
    failure = null;
    service.retry("t", "paused-retry");
    await flushMicrotasks();
    assert.equal(status("paused-retry"), "published");
    service.resume();
    await flushMicrotasks();
    assert.equal(status("resume"), "published");

    failure = new DokodServerError("not found", 200, "NOT_FOUND");
    const unwatchPermanent = service.watch("t", "permanent");
    await flushMicrotasks();
    assert.equal(status("permanent"), "failed");
    unwatchPermanent();
    calls = 0;
    service.watch("t", "permanent");
    await flushMicrotasks();
    service.pause();
    service.resume();
    await flushMicrotasks();
    assert.equal(calls, 0);
    assert.equal(status("permanent"), "failed");
    service.dispose();
  });

  it("handles unavailable delivered runs and evicts shared cache on manual retry", async () => {
    let calls = 0;
    const shared = new SharedDeliveredRunOutputs();
    const port: Pick<DokodPort, "runOutputs"> = {
      async runOutputs() {
        calls += 1;
        if (calls === 1) {
          return { files: [], delivered: true };
        }
        return makePublishedResponse("/tmp/late.html", "att-late", true);
      },
    };

    const service = new RunOutputsService(port, shared, undefined, undefined, {
      backoffMs: [15],
      timeoutMs: 500,
    });

    const unwatch = service.watch("worker-unavail", "turn-1");
    await flushMicrotasks();
    assert.equal(calls, 1);
    assert.equal(service.status("worker-unavail", "turn-1", "/tmp/late.html"), "unavailable");

    // Manual retry bypasses the cached delivered state and checks the server again.
    service.retry("worker-unavail", "turn-1");
    await flushMicrotasks();
    assert.equal(calls, 2);
    assert.equal(service.status("worker-unavail", "turn-1", "/tmp/late.html"), "published");

    unwatch();
    service.dispose();
  });

  it("ref-counts watchers and cleans up timers on unmount, pause, and dispose", async () => {
    let calls = 0;
    const port: Pick<DokodPort, "runOutputs"> = {
      async runOutputs() {
        calls += 1;
        return { files: [], delivered: false };
      },
    };

    const service = new RunOutputsService(port, undefined, undefined, undefined, {
      backoffMs: [20],
      timeoutMs: 1000,
    });

    const unwatchA = service.watch("thread-clean", "run-clean");
    const unwatchB = service.watch("thread-clean", "run-clean");
    await flushMicrotasks();
    assert.equal(calls, 1);

    // Releasing only one of two watchers keeps polling active.
    unwatchA();
    // Idempotent second release of A does not decrement B's ref.
    unwatchA();
    await wait(35);
    assert.ok(calls >= 2);

    // Releasing the last watcher cancels pending timers immediately.
    unwatchB();
    const callsAfterUnmount = calls;
    await wait(50);
    assert.equal(calls, callsAfterUnmount);

    // Pausing cancels polling; resuming triggers a fresh check; dispose stops everything.
    const unwatchC = service.watch("thread-pause", "run-pause");
    await flushMicrotasks();
    const callsBeforePause = calls;
    service.pause();
    await wait(45);
    assert.equal(calls, callsBeforePause);

    service.resume();
    await flushMicrotasks();
    assert.equal(calls, callsBeforePause + 1);

    service.dispose();
    const callsAfterDispose = calls;
    await wait(45);
    assert.equal(calls, callsAfterDispose);
    unwatchC();
  });

  it("reads a delivered Run with a missing file again after a missed hint", async () => {
    let hint: { apply(payload: { threadId: string; runId: string }): void; reread(): void } | undefined;
    const onRealtimeHint = ((_name: string, sub: typeof hint) => {
      hint = sub;
      return () => {};
    }) as unknown as AgentWorkbenchService["onRealtimeHint"];
    let reads = 0;
    let response: RunOutputsResponse;
    const missing = (retrying = true) => ({
      delivered: true,
      files: [],
      unpublished: { "/tmp/report.html": { reason: "workspace_not_running", retrying } },
    }) as RunOutputsResponse;
    const service = new RunOutputsService(
      { async runOutputs() { reads += 1; return response; } },
      new SharedDeliveredRunOutputs(),
      undefined,
      onRealtimeHint,
    );
    const settle = () => wait(5);
    const triggers: Record<string, () => void> = {
      reconnect: () => hint?.reread(),
      hint: () => hint?.apply({ threadId: "t", runId: "hint" }),
      resume: () => { service.pause(); service.resume(); },
    };
    for (const [runId, trigger] of Object.entries(triggers)) {
      response = missing();
      service.watch("t", runId);
      await settle();
      assert.equal(service.status("t", runId, "/tmp/report.html"), "retrying");
      response = makePublishedResponse("/tmp/report.html", "att");
      trigger();
      await settle();
      assert.equal(service.status("t", runId, "/tmp/report.html"), "published", runId);
    }

    response = missing();
    const leave = service.watch("t", "left");
    await settle();
    leave();
    response = makePublishedResponse("/tmp/report.html", "att");
    service.watch("t", "left");
    await settle();
    assert.equal(service.status("t", "left", "/tmp/report.html"), "published");

    // Whether Server still retries is as of that read, so it decides nothing here.
    response = missing(false);
    service.watch("t", "hint-2");
    await settle();
    assert.equal(service.status("t", "hint-2", "/tmp/report.html"), "workspace_not_running");
    response = makePublishedResponse("/tmp/report.html", "att");
    hint?.apply({ threadId: "t", runId: "hint-2" });
    await settle();
    assert.equal(service.status("t", "hint-2", "/tmp/report.html"), "published");

    // Nothing is missing any more, so nothing is read again.
    const before = reads;
    triggers.reconnect!();
    triggers.resume!();
    await settle();
    assert.equal(reads, before);
    service.dispose();
  });

  it("subscribes to dokod.thread.run.outputs.changed only while actively watching and unsubscribes on pause/unwatch/dispose", async () => {
    let activeSubscriptions = 0;
    const onRealtimeHint = ((name: string) => {
      assert.equal(name, "dokod.thread.run.outputs.changed");
      activeSubscriptions += 1;
      return () => {
        activeSubscriptions -= 1;
      };
    }) as unknown as AgentWorkbenchService["onRealtimeHint"];

    const port: Pick<DokodPort, "runOutputs"> = {
      async runOutputs() {
        return { files: [], delivered: false };
      },
    };

    const service = new RunOutputsService(port, undefined, undefined, onRealtimeHint, {
      backoffMs: [5000],
      timeoutMs: 10_000,
    });
    assert.equal(activeSubscriptions, 0);

    const unwatch = service.watch("t-1", "r-1");
    assert.equal(activeSubscriptions, 1);

    service.pause();
    assert.equal(activeSubscriptions, 0);

    service.resume();
    assert.equal(activeSubscriptions, 1);

    unwatch();
    assert.equal(activeSubscriptions, 0);

    const unwatch2 = service.watch("t-1", "r-2");
    assert.equal(activeSubscriptions, 1);
    service.dispose();
    assert.equal(activeSubscriptions, 0);
    unwatch2();
  });

});
