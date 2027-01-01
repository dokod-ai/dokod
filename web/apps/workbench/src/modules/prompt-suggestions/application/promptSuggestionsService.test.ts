import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PromptSuggestionsSettings } from "../ports/promptSuggestionsPort";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(key){return key;}", shortCircuit: true };
    }
    if (
      /^\.\.?\//.test(specifier) &&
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

const { PromptSuggestionsService } = await import("./promptSuggestionsService.ts");
const { promptSuggestionKey } = await import("../contract.ts");
const settings = (enabled: boolean): PromptSuggestionsSettings => ({
  promptSuggestionsEnabled: enabled,
});

test("defaults enabled before load, but waits for load before issuing suggestPrompt", async () => {
  let suggestCalls = 0;
  const readDeferred = Promise.withResolvers<PromptSuggestionsSettings>();
  const service = new PromptSuggestionsService({
    read: () => readDeferred.promise,
    save: async (enabled) => settings(enabled),
    suggestPrompt: async () => {
      suggestCalls += 1;
      return { text: "Should not run before load" };
    },
  });

  assert.equal(service.store.loaded, false);
  assert.equal(service.store.enabled, true);

  // Calling requestForRun before loaded triggers load without contacting suggestPrompt.
  service.requestForRun("t-1", "run-1");
  assert.equal(suggestCalls, 0);

  readDeferred.resolve(settings(false));
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(service.store.loaded, true);
  assert.equal(service.store.enabled, false);
  service.requestForRun("t-1", "run-1");
  assert.equal(suggestCalls, 0);
});

test("requests once per (threadId, runId), survives thread switches, and caches the result", async () => {
  const calls: Array<[string, string]> = [];
  const pendingA = Promise.withResolvers<{ text: string }>();
  const service = new PromptSuggestionsService({
    read: async () => settings(true),
    save: async (enabled) => settings(enabled),
    suggestPrompt: (threadId, runId) => {
      calls.push([threadId, runId]);
      if (threadId === "t-a") return pendingA.promise;
      return Promise.resolve({ text: "Check logs" });
    },
  });
  await service.load();

  service.requestForRun("t-a", "run-1");
  // Rapidly switching to t-b and back to t-a does not abort or duplicate t-a's request.
  service.requestForRun("t-b", "run-2");
  service.requestForRun("t-a", "run-1");
  assert.deepEqual(calls, [
    ["t-a", "run-1"],
    ["t-b", "run-2"],
  ]);

  pendingA.resolve({ text: "  Run the tests  " });
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(service.store.entries[promptSuggestionKey("t-a", "run-1")], {
    status: "resolved",
    text: "Run the tests",
  });
  assert.deepEqual(service.store.entries[promptSuggestionKey("t-b", "run-2")], {
    status: "resolved",
    text: "Check logs",
  });
});

test("dismissing on typing stays permanently dismissed even if text is deleted and late response arrives", async () => {
  let requests = 0;
  const pending = Promise.withResolvers<{ text: string }>();
  const service = new PromptSuggestionsService({
    read: async () => settings(true),
    save: async (enabled) => settings(enabled),
    suggestPrompt: () => {
      requests += 1;
      return pending.promise;
    },
  });
  await service.load();

  service.requestForRun("t-1", "run-1");
  assert.equal(requests, 1);

  // User starts typing -> permanently dismissed.
  service.dismiss("t-1", "run-1");
  // Late server response must be ignored.
  pending.resolve({ text: "Too late" });
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(service.store.entries[promptSuggestionKey("t-1", "run-1")], {
    status: "dismissed",
    text: "",
  });

  // User deletes all typed text back to empty -> must NOT re-request.
  service.requestForRun("t-1", "run-1");
  assert.equal(requests, 1);
});

test("disabling the account setting clears visible suggestions and stops new requests", async () => {
  let requests = 0;
  const service = new PromptSuggestionsService({
    read: async () => settings(true),
    save: async (enabled) => settings(enabled),
    suggestPrompt: async () => {
      requests += 1;
      return { text: "Next step" };
    },
  });
  await service.load();
  service.requestForRun("t-1", "run-1");
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(service.store.entries[promptSuggestionKey("t-1", "run-1")]?.text, "Next step");

  await service.save(false);
  assert.equal(service.store.enabled, false);
  assert.equal(service.store.entries[promptSuggestionKey("t-1", "run-1")], undefined);

  service.requestForRun("t-1", "run-2");
  assert.equal(requests, 1);
});

test("evicts oldest entries beyond the 30-entry LRU bound", async () => {
  const service = new PromptSuggestionsService({
    read: async () => settings(true),
    save: async (enabled) => settings(enabled),
    suggestPrompt: async (_t, r) => ({ text: `step ${r}` }),
  });
  await service.load();
  for (let i = 0; i < 35; i += 1) {
    service.requestForRun("t-1", `run-${i}`);
  }
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(Object.keys(service.store.entries).length, 30);
  assert.equal(service.store.entries[promptSuggestionKey("t-1", "run-0")], undefined);
  assert.equal(service.store.entries[promptSuggestionKey("t-1", "run-34")]?.text, "step run-34");
});

test("toggling setting off then on ignores stale failure from the earlier request", async () => {
  let requests = 0;
  const reqA = Promise.withResolvers<{ text: string }>();
  const reqB = Promise.withResolvers<{ text: string }>();
  const service = new PromptSuggestionsService({
    read: async () => settings(true),
    save: async (enabled) => settings(enabled),
    suggestPrompt: () => {
      requests += 1;
      return requests === 1 ? reqA.promise : reqB.promise;
    },
  });
  await service.load();

  // Start request A, disable (clears cache), re-enable, start request B.
  service.requestForRun("t-1", "run-1");
  await service.save(false);
  await service.save(true);
  service.requestForRun("t-1", "run-1");
  assert.equal(requests, 2);

  // Stale request A fails; must NOT overwrite request B's pending entry.
  reqA.reject(new Error("aborted"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(service.store.entries[promptSuggestionKey("t-1", "run-1")]?.status, "pending");

  // Request B succeeds and populates the suggestion.
  reqB.resolve({ text: "Run lint checks" });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(service.store.entries[promptSuggestionKey("t-1", "run-1")], {
    status: "resolved",
    text: "Run lint checks",
  });
});

test("request failures settle silently to empty without re-requesting the same run", async () => {
  let requests = 0;
  const service = new PromptSuggestionsService({
    read: async () => settings(true),
    save: async (enabled) => settings(enabled),
    suggestPrompt: async () => {
      requests += 1;
      throw new Error("network error");
    },
  });
  await service.load();

  service.requestForRun("t-1", "run-1");
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(service.store.entries[promptSuggestionKey("t-1", "run-1")], {
    status: "empty",
    text: "",
  });
  service.requestForRun("t-1", "run-1");
  assert.equal(requests, 1);
});
