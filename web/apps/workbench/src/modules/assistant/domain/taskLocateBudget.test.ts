import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { startTaskLocate, type TaskLocatePage, type TaskLocateResult } from "./taskLocateBudget.ts";

function setup(timeoutMs = 8_000) {
  const results: TaskLocateResult[] = [];
  let pages = 0;
  let rechecks = 0;
  const search = startTaskLocate(result => results.push(result), () => rechecks++, { maxPages: 6, timeoutMs });
  const page: TaskLocatePage = {
    count: 1, loadingOlder: false, olderError: "", hasMore: true,
    older: async () => { pages++; },
    reveal: () => false,
  };
  return { ...search, page, results, pages: () => pages, rechecks: () => rechecks };
}

describe("task conversation locate", () => {
  it("reports an empty cross-project hit immediately and only once after the target becomes ready", async () => {
    const search = setup();
    assert.deepEqual(search.results, []);
    await search.check({ ...search.page, hasMore: false });
    await search.check("failed");
    assert.deepEqual(search.results, ["missing"]);
    assert.equal(search.pages(), 0);
  });

  it("keeps the six-page budget across updates and stops when history makes no progress", async () => {
    const search = setup();
    for (let count = 1; count <= 8; count++) await search.check({ ...search.page, count });
    assert.equal(search.pages(), 6);
    assert.deepEqual(search.results, ["missing"]);
    const stalled = setup();
    await stalled.check(stalled.page);
    await stalled.check(stalled.page);
    assert.equal(stalled.pages(), 1);
    assert.deepEqual(stalled.results, ["missing"]);
  });

  it("joins an in-flight archive page without starting a duplicate or reporting an early miss", async () => {
    const search = setup();
    await search.check({ ...search.page, loadingOlder: true });
    assert.deepEqual(search.results, []);
    assert.equal(search.pages(), 0);
    await search.check({ ...search.page, count: 2, reveal: () => true });
    assert.deepEqual(search.results, ["found"]);
  });

  it("reports a stored olderError, a thrown read, and a failed target as load errors", async () => {
    for (const failure of ["stored", "thrown", "unavailable"]) {
      const search = setup();
      if (failure === "stored") {
        await search.check(search.page);
        await search.check({ ...search.page, olderError: "offline", hasMore: false });
      } else if (failure === "thrown") {
        await search.check({ ...search.page, older: async () => { throw Error("network"); } });
      } else await search.check("failed");
      assert.deepEqual(search.results, ["failed"]);
    }
  });

  it("retries history when olderError came from a previous click", async () => {
    const search = setup();
    await search.check({ ...search.page, olderError: "previous failure" });
    assert.equal(search.pages(), 1);
    await search.check({ ...search.page, count: 3, reveal: () => true });
    assert.deepEqual(search.results, ["found"]);
  });

  it("waits for the exact published reply before considering the latest result or a miss", async () => {
    const search = setup();
    const pending = Promise.withResolvers<void>();
    let attempts = 0;
    const page = {
      ...search.page, hasMore: false,
      prepareReply: () => pending.promise,
      reveal: () => { attempts++; return true; },
    };
    const read = search.check(page);
    await search.check(page);
    assert.equal(attempts, 0);
    pending.resolve();
    await read;
    assert.equal(search.rechecks(), 1);
    await search.check(page);
    assert.equal(attempts, 1);
    assert.deepEqual(search.results, ["found"]);

    const failed = setup();
    await failed.check({ ...page, prepareReply: async () => { throw new Error("offline"); } });
    assert.deepEqual(failed.results, ["failed"]);
    assert.equal(attempts, 1);
  });

  it("checks the ready transcript before loading reply metadata or starting a spinner", async () => {
    const search = setup();
    const calls: string[] = [];
    await search.check({
      ...search.page,
      authoritative: true,
      revealCached: () => { calls.push("local"); return true; },
      prepareReply: async () => { calls.push("replies"); },
      onAsyncStart: () => calls.push("spinner"),
    });
    assert.deepEqual(calls, ["local"]);
    assert.deepEqual(search.results, ["found"]);
    assert.equal(search.pages(), 0);
  });

  it("reveals an in-memory hit immediately on a non-authoritative cached tab without spinner or paging", async () => {
    let asyncStarts = 0;
    let prepared = 0;
    const search = setup();
    await search.check({
      ...search.page,
      authoritative: false,
      prepareReply: async () => { prepared++; },
      onAsyncStart: () => { asyncStarts++; },
      revealCached: () => true,
      reveal: () => assert.fail("cached reveal must not use the authoritative path"),
    });
    assert.deepEqual(search.results, ["found"]);
    assert.equal(asyncStarts, 0);
    assert.equal(prepared, 0);
    assert.equal(search.pages(), 0);
  });

  it("waits for authoritative snapshot on a cached-tab miss instead of paging or failing early", async () => {
    let asyncStarts = 0;
    const search = setup();
    await search.check({
      ...search.page,
      authoritative: false,
      hasMore: false,
      onAsyncStart: () => { asyncStarts++; },
      revealCached: () => false,
      reveal: () => assert.fail("cached miss must wait for authority"),
    });
    assert.deepEqual(search.results, []);
    assert.equal(asyncStarts, 0);
    assert.equal(search.pages(), 0);

    await search.check({
      ...search.page,
      authoritative: true,
      hasMore: false,
      onAsyncStart: () => { asyncStarts++; },
      reveal: () => true,
    });
    assert.deepEqual(search.results, ["found"]);
    assert.equal(asyncStarts, 0);
  });

  it("only signals async spinner start when paging older or fetching replies/context", async () => {
    let asyncStarts = 0;
    const search = setup();
    await search.check({
      ...search.page,
      onAsyncStart: () => { asyncStarts++; },
      reveal: () => false,
    });
    assert.equal(asyncStarts, 1);
    assert.equal(search.pages(), 1);
    search.cancel();
  });

  it("cancels re-entry and ignores late pages after a new click, tab change or deadline", async () => {
    for (const cancel of [true, false]) {
      const search = setup(10);
      const pending = Promise.withResolvers<void>();
      const page = { ...search.page, older: () => pending.promise };
      const read = search.check(page);
      await search.check(search.page);
      assert.equal(search.pages(), 0);
      if (cancel) search.cancel();
      await new Promise(resolve => setTimeout(resolve, 25));
      pending.resolve();
      await read;
      assert.equal(search.rechecks(), 0);
      assert.deepEqual(search.results, cancel ? [] : ["failed"]);
    }
  });

  it("refreshes the latest tail once on a local miss before paging older or declaring missing", async () => {
    const search = setup();
    let refreshed = 0;
    let asyncStarts = 0;
    await search.check({
      ...search.page,
      hasMore: false,
      onAsyncStart: () => { asyncStarts++; },
      refreshLatest: async () => { refreshed++; },
      revealCached: () => false,
      reveal: () => false,
    });
    // First pass catches up latest tail instead of declaring missing immediately.
    assert.equal(refreshed, 1);
    assert.equal(asyncStarts, 1);
    assert.equal(search.rechecks(), 1);
    assert.deepEqual(search.results, []);

    // Recheck after refreshLatest finds the newly arrived report without paging older.
    await search.check({
      ...search.page,
      hasMore: false,
      onAsyncStart: () => { asyncStarts++; },
      refreshLatest: async () => { refreshed++; },
      revealCached: () => true,
      reveal: () => true,
    });
    assert.equal(refreshed, 1);
    assert.equal(search.pages(), 0);
    assert.deepEqual(search.results, ["found"]);
  });

  it("skips refreshLatest when the target is already present locally", async () => {
    const search = setup();
    let refreshed = 0;
    await search.check({
      ...search.page,
      hasMore: false,
      refreshLatest: async () => { refreshed++; },
      revealCached: () => true,
      reveal: () => true,
    });
    assert.equal(refreshed, 0);
    assert.deepEqual(search.results, ["found"]);
  });
});
