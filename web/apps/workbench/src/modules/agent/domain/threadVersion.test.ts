import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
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

const {
  compareThreadVersion,
  mergeThreadPreview,
  mergeThreadProgress,
  newestThreadVersion,
  normalizeThreadVersion,
  withMergedThreadFields,
} = await import("./threadVersion.ts");

describe("threadVersion", () => {
  it("keeps the start and settlement times of the same Run when the newer progress omits them, and never of an earlier Run", () => {
    const working = {
      section: "working",
      state: "working",
      runId: "run-1",
      runStartedAt: "2026-12-22T16:49:21Z",
      workStartedAt: "2026-12-22T16:30:00Z",
      runSettledAt: "2026-12-22T16:55:00Z",
    } as const;
    const { runStartedAt, workStartedAt, runSettledAt, ...withoutTiming } = working;
    const mergedSame = mergeThreadProgress(withoutTiming, working);
    assert.equal(mergedSame?.runStartedAt, runStartedAt);
    assert.equal(mergedSame?.workStartedAt, workStartedAt);
    assert.equal(mergedSame?.runSettledAt, runSettledAt);
    const mergedNext = mergeThreadProgress({ ...withoutTiming, runId: "run-2" }, working);
    assert.equal(mergedNext?.runStartedAt, undefined);
    assert.equal(mergedNext?.workStartedAt, undefined);
    assert.equal(mergedNext?.runSettledAt, undefined);
  });

  it("preserves waitingSummary on the same waiting Run and drops it once the Run leaves waiting", () => {
    const waiting = {
      section: "needs_me",
      state: "waiting",
      runId: "run-1",
      waitingSummary: "Choose CSV or TXT",
    } as const;
    const stillWaiting = mergeThreadProgress(
      { section: "needs_me", state: "waiting", runId: "run-1" },
      waiting,
    );
    assert.equal(stillWaiting?.waitingSummary, "Choose CSV or TXT");

    const finished = mergeThreadProgress(
      { section: "needs_me", state: "finished", runId: "run-1" },
      waiting,
    );
    assert.equal(finished?.waitingSummary, undefined);

    const nextRunWaiting = mergeThreadProgress(
      { section: "needs_me", state: "waiting", runId: "run-2" },
      waiting,
    );
    assert.equal(nextRunWaiting?.waitingSummary, undefined);
  });

  it("normalizes positive decimal uint64 versions and rejects absent, zero, or malformed values", () => {
    assert.equal(normalizeThreadVersion("1"), "1");
    assert.equal(normalizeThreadVersion("42"), "42");
    assert.equal(normalizeThreadVersion("18446744073709551615"), "18446744073709551615");

    assert.equal(normalizeThreadVersion(undefined), null);
    assert.equal(normalizeThreadVersion(""), null);
    assert.equal(normalizeThreadVersion("0"), null);
    assert.equal(normalizeThreadVersion("00"), null);
    assert.equal(normalizeThreadVersion("01"), null);
    assert.equal(normalizeThreadVersion("-1"), null);
    assert.equal(normalizeThreadVersion("12.3"), null);
    assert.equal(normalizeThreadVersion("abc"), null);
    assert.equal(normalizeThreadVersion("18446744073709551616"), null);
  });

  it("returns null when either side lacks a positive version so callers fall back cleanly", () => {
    assert.equal(compareThreadVersion(undefined, undefined), null);
    assert.equal(compareThreadVersion("5", undefined), null);
    assert.equal(compareThreadVersion(undefined, "5"), null);
    assert.equal(compareThreadVersion("0", "5"), null);
    assert.equal(compareThreadVersion("5", "0"), null);
    assert.equal(compareThreadVersion("", "5"), null);
    assert.equal(compareThreadVersion("bad", "5"), null);
  });

  it("compares positive decimal versions numerically, including uint64 values above Number.MAX_SAFE_INTEGER", () => {
    assert.equal(compareThreadVersion("9", "10"), -1);
    assert.equal(compareThreadVersion("10", "9"), 1);
    assert.equal(compareThreadVersion("10", "10"), 0);

    // Number.MAX_SAFE_INTEGER = 9007199254740991; 9007199254740992 and 9007199254740993
    // collide as JS IEEE-754 floats, so accurate ordering requires BigInt.
    assert.equal(compareThreadVersion("9007199254740993", "9007199254740992"), 1);
    assert.equal(compareThreadVersion("9007199254740992", "9007199254740993"), -1);
    assert.equal(compareThreadVersion("9007199254740993", "9007199254740993"), 0);

    // Near uint64 max (2^64 - 1 = 18446744073709551615).
    assert.equal(
      compareThreadVersion("18446744073709551615", "18446744073709551614"),
      1,
    );
    assert.equal(
      compareThreadVersion("18446744073709551614", "18446744073709551615"),
      -1,
    );
  });

  it("picks the newest positive version without losing version when one side is unversioned", () => {
    assert.equal(newestThreadVersion(undefined, undefined), undefined);
    assert.equal(newestThreadVersion("0", ""), undefined);
    assert.equal(newestThreadVersion("5", undefined), "5");
    assert.equal(newestThreadVersion(undefined, "5"), "5");
    assert.equal(newestThreadVersion("9", "10"), "10");
    assert.equal(newestThreadVersion("10", "9"), "10");
    assert.equal(
      newestThreadVersion("9007199254740993", "9007199254740992"),
      "9007199254740993",
    );
  });

  it("strips mismatched currentRun on both candidate and target preview fallback", () => {
    const target = {
      id: "t-1",
      progress: { section: "working", state: "working", runId: "run-2", lastActivityAt: "" },
      preview: { userRunCount: 2, firstRunInput: { excerpt: "first" }, currentRun: { runId: "run-1" } },
    } as never;
    assert.deepEqual(mergeThreadPreview(target, undefined), {
      userRunCount: 2,
      firstRunInput: { excerpt: "first" },
    });
    assert.deepEqual(
      mergeThreadPreview(
        target,
        { userRunCount: 2, firstRunInput: { excerpt: "first" }, currentRun: { runId: "run-0" } },
        true,
      ),
      { userRunCount: 2, firstRunInput: { excerpt: "first" } },
    );

    const files = [{ attachmentId: "att-1", name: "shot.png", runId: "run-1" }];
    const webPreviews = [{ url: "https://t-p-1.aneway.ai/", title: "Demo", runId: "run-1" }];
    const targetWithDeliverables = {
      id: "t-1",
      progress: { section: "working", state: "working", runId: "run-2", lastActivityAt: "" },
      preview: {
        userRunCount: 2,
        firstRunInput: { excerpt: "first" },
        currentRun: { runId: "run-1" },
        files,
        webPreviews,
      },
    } as never;
    assert.deepEqual(mergeThreadPreview(targetWithDeliverables, undefined), {
      userRunCount: 2,
      firstRunInput: { excerpt: "first" },
      files,
      webPreviews,
    });
  });

  it("keeps base reference unchanged in withMergedThreadFields when values match", () => {
    const base = {
      id: "t-1",
      version: "5",
      gitSummary: { branch: "main" },
      preview: { userRunCount: 1 },
    } as never;
    assert.equal(
      withMergedThreadFields(base, {
        version: "5",
        gitSummary: (base as { gitSummary: unknown }).gitSummary as never,
        preview: (base as { preview: unknown }).preview as never,
      }),
      base,
    );
    const updated = withMergedThreadFields(base, { version: "6" });
    assert.notEqual(updated, base);
    assert.equal(updated.version, "6");
  });
});
