import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const REACT_STUB_URL =
  "data:text/javascript,export function useSyncExternalStore(_sub, getSnap) { return getSnap(); }";
const I18N_STUB_URL =
  "data:text/javascript,let activeTranslator = (key) => key; let locale = 'en'; export function getDokodLocale() { return locale; } export function __setTestTranslator(fn, nextLocale = 'en') { activeTranslator = fn; locale = nextLocale; } export function t(key) { return activeTranslator(key); } export function useDokodI18n() { return { t, locale: 'en' }; }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react") {
      return { url: REACT_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../i18n" || specifier.endsWith("/i18n")) {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  QUICK_PROMPT_STORAGE_KEY,
  createLocalQuickPromptRepository,
  filterQuickPrompts,
  localQuickPromptRepository,
  readOnlyEmptyQuickPromptRepository,
  reorderQuickPrompts,
  useQuickPrompts,
  validateQuickPromptDraft,
} = await import("./quickPromptsStore.ts");
const {
  DEFAULT_QUICK_PROMPT_TEMPLATE_IDS,
  QUICK_PROMPT_TEMPLATE_IDS,
  getDefaultQuickPrompts,
  getQuickPromptTemplates,
} = await import("./quickPromptTemplates.ts");
const { __setTestTranslator } = (await import("../../i18n")) as unknown as {
  __setTestTranslator: (fn: (key: string) => string, locale?: string) => void;
};
const { deCommon } = await import("../../i18n/locales/de.common.ts");
const { enCommon } = await import("../../i18n/locales/en.common.ts");
const { esCommon } = await import("../../i18n/locales/es.common.ts");
const { frCommon } = await import("../../i18n/locales/fr.common.ts");
const { itCommon } = await import("../../i18n/locales/it.common.ts");
const { jaCommon } = await import("../../i18n/locales/ja.common.ts");
const { koCommon } = await import("../../i18n/locales/ko.common.ts");
const { ptBRCommon } = await import("../../i18n/locales/pt-BR.common.ts");
const { ruCommon } = await import("../../i18n/locales/ru.common.ts");
const { trCommon } = await import("../../i18n/locales/tr.common.ts");
const { zhCNCommon } = await import("../../i18n/locales/zh-CN.common.ts");
const { zhTWCommon } = await import("../../i18n/locales/zh-TW.common.ts");

function installMockWindowStorage() {
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  let getItemCalls = 0;
  let setItemCalls = 0;

  const localStorage = {
    getItem(key: string) {
      getItemCalls++;
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      setItemCalls += 1;
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };

  const mockWindow = {
    localStorage,
    addEventListener(type: string, handler: (event: unknown) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(handler);
    },
    removeEventListener(type: string, handler: (event: unknown) => void) {
      listeners.get(type)?.delete(handler);
    },
    dispatchStorage(key: string | null) {
      for (const handler of listeners.get("storage") ?? []) {
        handler({ key });
      }
    },
  };

  const previousWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = mockWindow;

  return {
    store,
    get getItemCalls() { return getItemCalls; },
    get setItemCalls() {
      return setItemCalls;
    },
    resetSetItemCalls() {
      setItemCalls = 0;
    },
    dispatchStorage: mockWindow.dispatchStorage,
    restore() {
      if (previousWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = previousWindow;
      }
    },
  };
}

describe("reorderQuickPrompts", () => {
  const sample = [
    { id: "a", title: "Alpha", content: "First prompt" },
    { id: "b", title: "Beta", content: "Second prompt" },
    { id: "c", title: "Gamma", content: "Third prompt" },
  ] as const;

  it("ignores unknown and duplicate IDs and preserves omitted items in relative order", () => {
    const next = reorderQuickPrompts(sample, ["unknown", "c", "c", "a"]);
    assert.deepEqual(
      next.map((item) => item.id),
      ["c", "a", "b"],
    );
  });

});

describe("createLocalQuickPromptRepository.reorder", () => {
  it("persists reordered prompts, notifies subscribers, and stays 1:1 with filterQuickPrompts", () => {
    const env = installMockWindowStorage();
    try {
      const repo = createLocalQuickPromptRepository();
      repo.addTemplate({ id: "p1", title: "One", content: "shared body 1" });
      repo.addTemplate({ id: "p2", title: "Two", content: "shared body 2" });
      repo.addTemplate({ id: "p3", title: "Three", content: "shared body 3" });
      // addTemplate prepends: [p3, p2, p1]
      assert.deepEqual(
        repo.getSnapshot().map((item) => item.id),
        ["p3", "p2", "p1"],
      );

      let notifications = 0;
      const unsubscribe = repo.subscribe(() => {
        notifications += 1;
      });
      env.resetSetItemCalls();

      repo.reorder(["p1", "p3", "p2"]);
      assert.equal(notifications, 1);
      assert.equal(env.setItemCalls, 1);
      assert.deepEqual(
        repo.getSnapshot().map((item) => item.id),
        ["p1", "p3", "p2"],
      );

      // Same order is a no-op (no extra localStorage writes or listener notifications)
      repo.reorder(["p1", "p3", "p2"]);
      assert.equal(notifications, 1);
      assert.equal(env.setItemCalls, 1);

      // Slash palette consumes filterQuickPrompts(quickPrompts, query): order stays 1:1
      assert.deepEqual(
        filterQuickPrompts(repo.getSnapshot(), "").map((item) => item.id),
        ["p1", "p3", "p2"],
      );
      assert.deepEqual(
        filterQuickPrompts(repo.getSnapshot(), "shared").map((item) => item.id),
        ["p1", "p3", "p2"],
      );

      // Fresh repository (page reload) reads exact persisted order from localStorage
      const reloadedRepo = createLocalQuickPromptRepository();
      assert.deepEqual(
        reloadedRepo.getSnapshot().map((item) => item.id),
        ["p1", "p3", "p2"],
      );

      // Update keeps the prompt in its reordered slot
      const updated = repo.update("p3", {
        title: "Three Updated",
        content: "shared body 3 updated",
      });
      assert.equal(updated.ok, true);
      assert.deepEqual(
        repo.getSnapshot().map((item) => item.id),
        ["p1", "p3", "p2"],
      );

      // Storage event from another tab refreshes snapshot order
      env.store.set(
        QUICK_PROMPT_STORAGE_KEY,
        JSON.stringify([
          { id: "p2", title: "Two", content: "shared body 2" },
          { id: "p1", title: "One", content: "shared body 1" },
          { id: "p3", title: "Three Updated", content: "shared body 3 updated" },
        ]),
      );
      env.dispatchStorage(QUICK_PROMPT_STORAGE_KEY);
      assert.deepEqual(
        repo.getSnapshot().map((item) => item.id),
        ["p2", "p1", "p3"],
      );

      unsubscribe();
    } finally {
      env.restore();
    }
  });
});

describe("readOnlyEmptyQuickPromptRepository", () => {
});

function createCommonTranslator(commonDict: Record<string, unknown>) {
  return (key: string): string => {
    assert.ok(key.startsWith("common."), `Unexpected translation namespace: ${key}`);
    let current: unknown = commonDict;
    for (const part of key.slice("common.".length).split(".")) {
      assert.ok(
        current && typeof current === "object" && part in (current as Record<string, unknown>),
        `Missing translation key: ${key}`,
      );
      current = (current as Record<string, unknown>)[part];
    }
    assert.equal(typeof current, "string", `Expected string for key: ${key}`);
    return current as string;
  };
}

describe("getQuickPromptTemplates", () => {
  const localePacks = [
    ["de", deCommon],
    ["en", enCommon],
    ["es", esCommon],
    ["fr", frCommon],
    ["it", itCommon],
    ["ja", jaCommon],
    ["ko", koCommon],
    ["pt-BR", ptBRCommon],
    ["ru", ruCommon],
    ["tr", trCommon],
    ["zh-CN", zhCNCommon],
    ["zh-TW", zhTWCommon],
  ] as const;

});

describe("default quick prompts for new users", () => {
  const EXPECTED_DEFAULT_IDS = [
    "tpl-heading-out",
    "tpl-back-home",
    "tpl-merge-and-pull-latest",
    "tpl-check-disk-usage",
    "tpl-parallel-execute-all",
    "tpl-cheap-fast-model",
    "tpl-cross-model-peer-review",
  ] as const;

  const localePacks = [
    ["de", deCommon],
    ["en", enCommon],
    ["es", esCommon],
    ["fr", frCommon],
    ["it", itCommon],
    ["ja", jaCommon],
    ["ko", koCommon],
    ["pt-BR", ptBRCommon],
    ["ru", ruCommon],
    ["tr", trCommon],
    ["zh-CN", zhCNCommon],
    ["zh-TW", zhTWCommon],
  ] as const;

  it("provides the 7 defaults for new users without writing on read, stabilizes snapshot references, and tracks locale switches", () => {
    const env = installMockWindowStorage();
    const zhCN = createCommonTranslator(
      zhCNCommon as unknown as Record<string, unknown>,
    );
    const en = createCommonTranslator(
      enCommon as unknown as Record<string, unknown>,
    );
    try {
      let translations = 0;
      __setTestTranslator((key: string) => {
        translations++;
        return zhCN(key);
      }, "zh-CN");
      const snap1 = localQuickPromptRepository.getSnapshot();
      const snap2 = localQuickPromptRepository.getSnapshot();
      for (let i = 0; i < 100; i++) assert.strictEqual(localQuickPromptRepository.getSnapshot(), snap1);
      assert.equal(env.getItemCalls, 1);
      assert.equal(translations, 14, "only seven titles and bodies are translated");
      assert.strictEqual(snap1, snap2, "Repeated reads must keep stable reference for useSyncExternalStore");
      assert.equal(env.setItemCalls, 0, "Reading defaults must not write to localStorage");
      assert.equal(env.store.has(QUICK_PROMPT_STORAGE_KEY), false);
      assert.deepEqual(
        snap1.map((item) => item.id),
        EXPECTED_DEFAULT_IDS,
      );
      assert.equal(snap1[0]?.title, "我出门了");

      // Switching locale before any user mutation updates the default prompts in place.
      __setTestTranslator(en);
      const { prompts: enPrompts } = useQuickPrompts(localQuickPromptRepository);
      assert.deepEqual(
        enPrompts.map((item) => item.id),
        EXPECTED_DEFAULT_IDS,
      );
      assert.equal(enPrompts[0]?.title, "Heading Out");
      assert.equal(env.setItemCalls, 0);
    } finally {
      __setTestTranslator((key) => key);
      env.restore();
    }
  });

  it("never alters or duplicates prompts for existing users (saved list, empty list, or malformed JSON)", () => {
    const env = installMockWindowStorage();
    const zhCN = createCommonTranslator(
      zhCNCommon as unknown as Record<string, unknown>,
    );
    try {
      const existing = [
        {
          id: "tpl-merge-and-pull-latest",
          title: "合并并拉取代码",
          content: "将所有电脑的改动合并到远程主干，随后拉取最新代码",
        },
        {
          id: "custom-1",
          title: "My custom",
          content: "Do something custom",
        },
      ];
      env.store.set(QUICK_PROMPT_STORAGE_KEY, JSON.stringify(existing));
      env.resetSetItemCalls();

      const repo = createLocalQuickPromptRepository({
        getDefaultPrompts: () => getDefaultQuickPrompts(zhCN),
      });
      assert.deepEqual(repo.getSnapshot(), existing);
      assert.equal(env.setItemCalls, 0);

      // Existing user who intentionally emptied their list ("[]") stays empty.
      env.store.set(QUICK_PROMPT_STORAGE_KEY, "[]");
      const emptyRepo = createLocalQuickPromptRepository({
        getDefaultPrompts: () => getDefaultQuickPrompts(zhCN),
      });
      assert.deepEqual(emptyRepo.getSnapshot(), []);
      assert.equal(env.setItemCalls, 0);

      // Malformed stored JSON does not trigger re-seeding.
      env.store.set(QUICK_PROMPT_STORAGE_KEY, "{not-valid-json");
      const corruptRepo = createLocalQuickPromptRepository({
        getDefaultPrompts: () => getDefaultQuickPrompts(zhCN),
      });
      assert.deepEqual(corruptRepo.getSnapshot(), []);
      assert.equal(env.setItemCalls, 0);
    } finally {
      env.restore();
    }
  });

  it("materializes defaults on first mutation and never re-seeds deleted prompts after reload", () => {
    const env = installMockWindowStorage();
    const zhCN = createCommonTranslator(
      zhCNCommon as unknown as Record<string, unknown>,
    );
    try {
      const makeRepo = () =>
        createLocalQuickPromptRepository({
          getDefaultPrompts: () => getDefaultQuickPrompts(zhCN),
        });
      const repo = makeRepo();

      // Reordering to identical order is a no-op (no write).
      repo.reorder([...EXPECTED_DEFAULT_IDS]);
      assert.equal(env.setItemCalls, 0);

      // Adding an already-default template is idempotent (no duplicate, no write).
      const headingOut = getDefaultQuickPrompts(zhCN)[0]!;
      const addedExisting = repo.addTemplate(headingOut);
      assert.equal(addedExisting.id, "tpl-heading-out");
      assert.equal(env.setItemCalls, 0);
      assert.equal(repo.getSnapshot().length, 7);

      // Removing one default persists the remaining 6 across page reload.
      repo.remove("tpl-check-disk-usage");
      assert.equal(env.setItemCalls, 1);
      assert.deepEqual(
        makeRepo().getSnapshot().map((item) => item.id),
        [
          "tpl-heading-out",
          "tpl-back-home",
          "tpl-merge-and-pull-latest",
          "tpl-parallel-execute-all",
          "tpl-cheap-fast-model",
          "tpl-cross-model-peer-review",
        ],
      );

      // Editing a default keeps its slot.
      const updated = repo.update("tpl-heading-out", {
        title: "出门切云端",
        content: "把任务切到云端执行",
      });
      assert.equal(updated.ok, true);
      assert.equal(makeRepo().getSnapshot()[0]?.title, "出门切云端");

      // Creating a custom prompt prepends before existing defaults.
      const created = repo.create({
        title: "自定义",
        content: "自定义内容",
      });
      assert.equal(created.ok, true);
      assert.equal(makeRepo().getSnapshot().length, 7);
      assert.equal(makeRepo().getSnapshot()[0]?.title, "自定义");

      // Removing every prompt persists "[]" and stays empty after reload.
      for (const item of [...repo.getSnapshot()]) {
        repo.remove(item.id);
      }
      assert.equal(env.store.get(QUICK_PROMPT_STORAGE_KEY), "[]");
      assert.deepEqual(makeRepo().getSnapshot(), []);
    } finally {
      env.restore();
    }
  });

  it("prepends non-default templates on top of defaults and retains in-memory mutations when setItem fails", () => {
    const env = installMockWindowStorage();
    const zhCN = createCommonTranslator(
      zhCNCommon as unknown as Record<string, unknown>,
    );
    try {
      const repo = createLocalQuickPromptRepository({
        getDefaultPrompts: () => getDefaultQuickPrompts(zhCN),
      });
      const saveToInbox = getQuickPromptTemplates(zhCN).find(
        (item) => item.id === "tpl-save-to-inbox",
      );
      assert.ok(saveToInbox);
      repo.addTemplate(saveToInbox);
      assert.deepEqual(
        repo.getSnapshot().map((item) => item.id),
        ["tpl-save-to-inbox", ...EXPECTED_DEFAULT_IDS],
      );

      // Simulate restricted localStorage where setItem throws QuotaExceededError.
      env.store.clear();
      const restrictedWindow = (globalThis as Record<string, unknown>).window as {
        localStorage: { setItem: (k: string, v: string) => void };
      };
      restrictedWindow.localStorage.setItem = () => {
        throw new Error("QuotaExceededError");
      };
      const restrictedRepo = createLocalQuickPromptRepository({
        getDefaultPrompts: () => getDefaultQuickPrompts(zhCN),
      });
      assert.equal(restrictedRepo.getSnapshot().length, 7);
      restrictedRepo.remove("tpl-heading-out");
      assert.equal(restrictedRepo.getSnapshot().length, 6);
      assert.equal(
        restrictedRepo.getSnapshot().some((item) => item.id === "tpl-heading-out"),
        false,
      );
    } finally {
      env.restore();
    }
  });
});
