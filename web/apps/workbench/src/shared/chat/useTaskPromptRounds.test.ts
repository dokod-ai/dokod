import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createTaskReportHistoryLookup, type TaskOriginalPromptQuery } from "./taskPromptHistory.ts";

const reactStub = `data:text/javascript,${encodeURIComponent(`
  export const createContext = () => ({});
  export const useCallback = (callback) => callback;
  export const useEffect = () => {};
  export const useMemo = (factory) => factory();
  export const useState = () => {};
  export let store;
  export function useSyncExternalStore(subscribe, getSnapshot) {
    store = { subscribe, getSnapshot };
    return getSnapshot();
  }
`)}`;
const hookUrl = new URL("./useTaskPromptRounds.ts", import.meta.url);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react" && context.parentURL === hookUrl.href) {
      return { url: reactStub, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { useTaskReportHistoryQuery } = await import("./useTaskPromptRounds.ts").finally(() => hooks.deregister());
const react = (await import(reactStub)) as {
  readonly store: {
    subscribe(notify: () => void): () => void;
    getSnapshot(): TaskOriginalPromptQuery | undefined;
  };
};

test("task report query keeps its first snapshot through subscription until the task changes", () => {
  const threadId = "task";
  const lookup = createTaskReportHistoryLookup<
    { id: string; runId: string },
    { taskThreadId: string }
  >((id, thread) => ({ threadId: id, runId: thread?.runId }));
  const updateRun = (runId: string) => {
    lookup.update({
      threads: new Map([[threadId, { id: threadId, runId }]]),
      handoffs: [],
    });
    lookup.notify();
  };
  updateRun("first");

  const first = useTaskReportHistoryQuery({
    reader: { peek: () => undefined, observe: () => () => {} },
    queryFor: lookup.queryFor,
    subscribe: lookup.subscribe,
  }, threadId);
  const { getSnapshot, subscribe } = react.store;
  assert.equal(first?.runId, "first");
  assert.strictEqual(getSnapshot(), first, "reads before subscribing share a snapshot");

  let notifications = 0;
  const unsubscribe = subscribe(() => { notifications += 1; });
  try {
    assert.strictEqual(getSnapshot(), first, "the initial subscription preserves the snapshot");
    updateRun("first");
    assert.equal(notifications, 0);
    assert.strictEqual(getSnapshot(), first);

    updateRun("second");
    assert.equal(notifications, 1);
    const changed = getSnapshot();
    assert.equal(changed?.runId, "second");
    assert.notStrictEqual(changed, first);
    assert.strictEqual(getSnapshot(), changed);
  } finally {
    unsubscribe();
  }
});
