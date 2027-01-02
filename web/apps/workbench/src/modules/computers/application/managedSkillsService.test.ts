import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AccountSkill, AccountSkillDetail } from "@dokod/sdk";
import type { AccountSkillsPort } from "../domain/managedSkill";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;}";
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
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".ts") && !parsed.pathname.includes("/node_modules/")) {
        const filePath = fileURLToPath(parsed);
        const transformed = esbuild.transformSync(readFileSync(filePath, "utf8"), {
          loader: "ts",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const { AccountSkillsService } = await import("./managedSkillsService.ts");
const { DokodServerError } = await import("@dokod/sdk");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSkill(id: string, overrides: Partial<AccountSkill> = {}): AccountSkill {
  return {
    id,
    dir: `skill-${id}`,
    name: `Skill ${id}`,
    description: `Description ${id}`,
    enabled: true,
    updatedAt: "2026-12-13T00:00:00Z",
    ...overrides,
  };
}

function makeDetail(id: string, content: string, overrides: Partial<AccountSkill> = {}): AccountSkillDetail {
  return {
    skill: makeSkill(id, overrides),
    content,
    files: ["SKILL.md"],
  };
}

function skillPort(listAll: AccountSkillsPort["listAll"]): AccountSkillsPort {
  return {
    listAll,
    inspect: async () => [],
    create: async () => makeSkill("created"),
    detail: async (id) => makeDetail(id, "content"),
    setEnabled: async (id, enabled) => makeSkill(id, { enabled }),
    remove: async () => undefined,
    listMarket: async () => [],
    installFromMarket: async (id) => makeSkill(`from-${id}`, { marketSkillId: id }),
  };
}

function observeAccountSkills() {
  let onChanged: (() => void) | undefined;
  let onForeground: ((visible: boolean) => void) | undefined;
  let visible = true;
  return {
    changed: () => onChanged?.(),
    foreground(next: boolean) {
      visible = next;
      onForeground?.(next);
    },
    port: {
      onChanged(changed: () => void) {
        onChanged = changed;
        return () => { onChanged = undefined; };
      },
      onForeground(changed: (visible: boolean) => void) {
        onForeground = changed;
        changed(visible);
        return () => { onForeground = undefined; };
      },
    },
  };
}

it("drops a warmed detail when import replaces the same skill", async () => {
  const lifetime = new AbortController();
  let reads = 0;
  const service = new AccountSkillsService({
    ...skillPort(async () => ({ skills: [makeSkill("created")], builtinSkills: [] })),
    inspect: async () => [{ id: "archive", name: "replacement", archive: new Blob() }],
    detail: async id => makeDetail(id, ++reads === 1 ? "old" : "new"),
  }, lifetime.signal, observeAccountSkills().port);
  try {
    service.preloadDetail("created");
    await service.inspect([]);
    await service.importSelected();
    service.openDetail("created");
    assert.notEqual(service.store.detail.data?.content, "old");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.store.detail.data?.content, "new");
  } finally { lifetime.abort(); }
});

it("opens warmed skill details ready on the first render without duplicate reads", async () => {
  const lifetime = new AbortController();
  let reads = 0;
  const service = new AccountSkillsService({
    ...skillPort(async () => ({ skills: [], builtinSkills: [] })),
    detail: async id => { reads++; return makeDetail(id, "# Warm"); },
  }, lifetime.signal, observeAccountSkills().port);
  service.preloadDetail("s1");
  service.preloadDetail("s1");
  await new Promise(resolve => setImmediate(resolve));
  service.openDetail("s1");
  assert.equal(service.store.detail.phase, "ready");
  assert.equal(service.store.detail.data?.content, "# Warm");
  assert.equal(reads, 1);
  lifetime.abort();
});

describe("AccountSkillsService SWR detail cache & preload", () => {
  it("rereads the active account Skills after a hint and coalesces hints during a read", async () => {
    const lifetime = new AbortController();
    const reads: ReturnType<typeof deferred<{ skills: AccountSkill[]; builtinSkills: [] }>>[] = [];
    const observation = observeAccountSkills();
    const service = new AccountSkillsService(
      skillPort(() => {
        const next = deferred<{ skills: AccountSkill[]; builtinSkills: [] }>();
        reads.push(next);
        return next.promise;
      }),
      lifetime.signal,
      observation.port,
    );

    observation.changed();
    assert.equal(reads.length, 0);
    service.setListActive(true);
    assert.equal(reads.length, 1);
    observation.changed();
    observation.changed();
    reads[0]!.resolve({ skills: [], builtinSkills: [] });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(reads.length, 2);
    const imported = makeSkill("imported");
    reads[1]!.resolve({ skills: [imported], builtinSkills: [] });
    await service.open();
    assert.deepEqual(service.store.skills, [imported]);

    observation.changed();
    assert.equal(service.store.phase, "ready");
    assert.deepEqual(service.store.skills, [imported]);
    reads[2]!.resolve({ skills: [], builtinSkills: [] });
    await service.open();
    assert.deepEqual(service.store.skills, []);
    lifetime.abort();
    observation.changed();
    assert.equal(reads.length, 3);
  });

  it("rereads when the Skills tab reopens or the document returns to the foreground", async () => {
    const lifetime = new AbortController();
    const observation = observeAccountSkills();
    let reads = 0;
    const service = new AccountSkillsService(
      skillPort(async () => ({ skills: [makeSkill(String(++reads))], builtinSkills: [] })),
      lifetime.signal,
      observation.port,
    );

    await service.open();
    service.setListActive(true);
    await service.open();
    assert.equal(service.store.skills[0]?.id, "2");

    service.setListActive(false);
    observation.changed();
    assert.equal(reads, 2);
    service.setListActive(true);
    await service.open();
    assert.equal(service.store.skills[0]?.id, "3");

    observation.foreground(false);
    assert.equal(reads, 3);
    observation.foreground(true);
    await service.open();
    assert.equal(service.store.skills[0]?.id, "4");
    lifetime.abort();
    observation.foreground(false);
    observation.foreground(true);
    assert.equal(reads, 4);
  });

  it("reconciles a remote replacement that arrives during a local enable change", async () => {
    const lifetime = new AbortController();
    const observation = observeAccountSkills();
    const original = makeSkill("shared", { name: "Original" });
    const replacement = { ...original, enabled: false, name: "Replacement" };
    const enabled = deferred<AccountSkill>();
    let skills = [original];
    const service = new AccountSkillsService(
      {
        ...skillPort(async () => ({ skills, builtinSkills: [] })),
        setEnabled: () => enabled.promise,
      },
      lifetime.signal,
      observation.port,
    );
    service.setListActive(true);
    await service.open();
    const toggling = service.setEnabled(original.id, false);

    skills = [replacement];
    observation.changed();
    await service.open();
    enabled.resolve({ ...original, enabled: false });
    assert.equal(await toggling, true);
    await service.open();
    assert.deepEqual(service.store.skills, [replacement]);
    lifetime.abort();
  });

  it("keeps a deleted Skill out when an older list response arrives", async () => {
    const lifetime = new AbortController();
    const skill = makeSkill("deleted");
    const oldList = deferred<{ skills: AccountSkill[]; builtinSkills: [] }>();
    const freshList = deferred<{ skills: AccountSkill[]; builtinSkills: [] }>();
    let read = 0;
    const service = new AccountSkillsService(
      skillPort(async () => {
        if (++read === 1) return { skills: [skill], builtinSkills: [] };
        return read === 2 ? oldList.promise : freshList.promise;
      }),
      lifetime.signal,
      observeAccountSkills().port,
    );
    await service.open();
    const refreshing = service.open({ force: true });
    assert.equal(await service.remove(skill.id), true);
    oldList.resolve({ skills: [skill], builtinSkills: [] });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(read, 3);
    assert.deepEqual(service.store.skills, []);
    freshList.resolve({ skills: [], builtinSkills: [] });
    await refreshing;
    assert.deepEqual(service.store.skills, []);
    lifetime.abort();
  });

  it("deduplicates concurrent open() list preloads and skips redundant reads when ready", async () => {
    const lifetime = new AbortController();
    const listGate = deferred<{ skills: AccountSkill[]; builtinSkills: [] }>();
    let listCalls = 0;

    const service = new AccountSkillsService(
      {
        listAll: () => {
          listCalls += 1;
          return listGate.promise;
        },
        inspect: async () => [],
        create: async () => makeSkill("x"),
        detail: async () => makeDetail("x", "v1"),
        setEnabled: async (id, enabled) => makeSkill(id, { enabled }),
        remove: async () => undefined,
        listMarket: async () => [],
        installFromMarket: async () => makeSkill("x"),
      },
      lifetime.signal,
      observeAccountSkills().port,
    );

    service.open();
    service.open();
    assert.equal(listCalls, 1);
    assert.equal(service.store.phase, "loading");

    listGate.resolve({ skills: [makeSkill("s1")], builtinSkills: [] });
    await listGate.promise;
    await Promise.resolve();

    assert.equal(service.store.phase, "ready");
    assert.equal(service.store.skills.length, 1);

    // Subsequent non-forced open() does not re-fetch.
    service.open();
    assert.equal(listCalls, 1);
  });

  it("serves cached skill detail immediately on reopen and refreshes silently in background", async () => {
    const lifetime = new AbortController();
    const firstRead = deferred<AccountSkillDetail>();
    const secondRead = deferred<AccountSkillDetail>();
    let detailCalls = 0;

    const service = new AccountSkillsService(
      {
        listAll: async () => ({ skills: [makeSkill("s1")], builtinSkills: [] }),
        inspect: async () => [],
        create: async () => makeSkill("s1"),
        detail: () => {
          detailCalls += 1;
          return detailCalls === 1 ? firstRead.promise : secondRead.promise;
        },
        setEnabled: async (id, enabled) => makeSkill(id, { enabled }),
        remove: async () => undefined,
        listMarket: async () => [],
        installFromMarket: async () => makeSkill("x"),
      },
      lifetime.signal,
      observeAccountSkills().port,
    );

    service.openDetail("s1");
    assert.equal(service.store.detail.phase, "loading");
    assert.equal(service.store.detail.data, null);

    firstRead.resolve(makeDetail("s1", "# Version 1"));
    await firstRead.promise;
    await Promise.resolve();
    assert.equal(service.store.detail.phase, "ready");
    assert.equal(service.store.detail.data?.content, "# Version 1");

    // Close drawer: cache must remain warm.
    service.closeDetail();
    assert.equal(service.store.detail.skillId, "");

    // Reopen same skillId: immediate SWR hit with cached v1, plus background refresh.
    service.openDetail("s1");
    assert.equal(detailCalls, 2);
    assert.equal(service.store.detail.phase, "ready");
    assert.equal(service.store.detail.data?.content, "# Version 1");

    // Background refresh updates content silently.
    secondRead.resolve(makeDetail("s1", "# Version 2"));
    await secondRead.promise;
    await Promise.resolve();
    assert.equal(service.store.detail.phase, "ready");
    assert.equal(service.store.detail.data?.content, "# Version 2");
  });

  it("keeps cached detail on transient background failure, invalidates on NOT_FOUND, and clears on logout/clearCache", async () => {
    const lifetime = new AbortController();
    let detailCalls = 0;
    let nextResult: () => Promise<AccountSkillDetail> = async () => makeDetail("s1", "# Cached");

    const service = new AccountSkillsService(
      {
        listAll: async () => ({ skills: [makeSkill("s1")], builtinSkills: [] }),
        inspect: async () => [],
        create: async () => makeSkill("s1"),
        detail: () => {
          detailCalls += 1;
          return nextResult();
        },
        setEnabled: async (id, enabled) => makeSkill(id, { enabled }),
        remove: async () => undefined,
        listMarket: async () => [],
        installFromMarket: async () => makeSkill("x"),
      },
      lifetime.signal,
      observeAccountSkills().port,
    );

    service.openDetail("s1");
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(service.store.detail.data?.content, "# Cached");

    // Transient failure during background SWR refresh keeps cached content visible.
    service.closeDetail();
    nextResult = async () => {
      throw new Error("network hiccup");
    };
    service.openDetail("s1");
    assert.equal(service.store.detail.phase, "ready");
    assert.equal(service.store.detail.data?.content, "# Cached");
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(service.store.detail.phase, "ready");
    assert.equal(service.store.detail.data?.content, "# Cached");

    // NOT_FOUND during background refresh invalidates cache and shows error.
    service.closeDetail();
    nextResult = async () => {
      throw new DokodServerError("missing", 404, "NOT_FOUND");
    };
    service.openDetail("s1");
    assert.equal(service.store.detail.phase, "ready");
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(service.store.detail.phase, "error");
    assert.equal(service.store.detail.data, null);

    // Repopulate cache, then clear via clearCache() and verify next open enters loading.
    nextResult = async () => makeDetail("s1", "# Fresh");
    service.openDetail("s1");
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(service.store.detail.data?.content, "# Fresh");

    service.closeDetail();
    service.clearCache();

    const postClearGate = deferred<AccountSkillDetail>();
    nextResult = () => postClearGate.promise;
    service.openDetail("s1");
    assert.equal(service.store.detail.phase, "loading");
    assert.equal(service.store.detail.data, null);

    // Logout abort clears cache and ignores further opens.
    postClearGate.resolve(makeDetail("s1", "# AfterClear"));
    await postClearGate.promise;
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(service.store.detail.data?.content, "# AfterClear");

    const callsBeforeAbort = detailCalls;
    lifetime.abort();
    service.openDetail("s1");
    assert.equal(detailCalls, callsBeforeAbort);
  });
});

describe("AccountSkillsService market", () => {
  const row = { id: "m1", dir: "review", name: "Review", description: "" };

  it("installs to the front of the account list and shows progress on that row only", async () => {
    const lifetime = new AbortController();
    const reply = deferred<AccountSkill>();
    const service = new AccountSkillsService({
      ...skillPort(async () => ({ skills: [makeSkill("old")], builtinSkills: [] })),
      listMarket: async () => [row],
      installFromMarket: () => reply.promise,
    }, lifetime.signal, observeAccountSkills().port);
    await service.open();
    await service.openMarket();
    assert.deepEqual(service.store.market.skills, [row]);

    const installing = service.installFromMarket("m1");
    assert.deepEqual(service.store.market.installing, ["m1"]);
    reply.resolve(makeSkill("new", { marketSkillId: "m1" }));
    await installing;
    assert.deepEqual(service.store.market.installing, []);
    assert.deepEqual(service.store.skills.map((item) => item.id), ["new", "old"]);
    lifetime.abort();
  });

  it("keeps an installed Skill when an older account list arrives after it", async () => {
    const lifetime = new AbortController();
    const older = deferred<{ skills: AccountSkill[]; builtinSkills: [] }>();
    const installed = makeSkill("new", { marketSkillId: "m1" });
    let read = 0;
    const service = new AccountSkillsService({
      ...skillPort(async () => ++read === 1 ? older.promise : { skills: [installed], builtinSkills: [] }),
      installFromMarket: async () => installed,
    }, lifetime.signal, observeAccountSkills().port);
    const opening = service.open();
    await service.installFromMarket("m1");
    older.resolve({ skills: [], builtinSkills: [] });
    await opening;
    assert.equal(read, 2);
    assert.deepEqual(service.store.skills, [installed]);
    lifetime.abort();
  });

  it("counts an install whose reply was lost as installed", async () => {
    const lifetime = new AbortController();
    const installed = makeSkill("new", { marketSkillId: "m1" });
    let skills: AccountSkill[] = [];
    const service = new AccountSkillsService({
      ...skillPort(async () => ({ skills, builtinSkills: [] })),
      installFromMarket: async () => {
        skills = [installed];
        throw new TypeError("Failed to fetch");
      },
    }, lifetime.signal, observeAccountSkills().port);
    await service.open();
    await service.installFromMarket("m1");
    assert.deepEqual(service.store.skills, [installed]);
    assert.deepEqual(service.store.market.installErrors, {});
    lifetime.abort();
  });

  it("reports a directory the account already has on the row and allows another try", async () => {
    const lifetime = new AbortController();
    const imported = makeSkill("imported", { dir: "review", marketSkillId: "" });
    let attempts = 0;
    const service = new AccountSkillsService({
      ...skillPort(async () => ({ skills: [imported], builtinSkills: [] })),
      installFromMarket: async () => {
        if (++attempts === 1) throw new DokodServerError("exists", 200, "SKILL_ALREADY_EXISTS");
        return makeSkill("new", { marketSkillId: "m1" });
      },
    }, lifetime.signal, observeAccountSkills().port);
    await service.open();
    await service.installFromMarket("m1");
    assert.equal(service.store.market.installErrors.m1, "computers.skills.market.alreadyExists");
    assert.deepEqual(service.store.skills, [imported]);
    await service.installFromMarket("m1");
    assert.deepEqual(service.store.market.installErrors, {});
    assert.equal(service.store.skills[0]?.id, "new");
    lifetime.abort();
  });

  it("keeps the market list on screen when a later read fails", async () => {
    const lifetime = new AbortController();
    let reads = 0;
    const service = new AccountSkillsService({
      ...skillPort(async () => ({ skills: [], builtinSkills: [] })),
      listMarket: async () => {
        if (++reads === 2) throw new TypeError("Failed to fetch");
        return [row];
      },
    }, lifetime.signal, observeAccountSkills().port);
    await service.openMarket();
    await service.openMarket();
    assert.equal(service.store.market.phase, "ready");
    assert.deepEqual(service.store.market.skills, [row]);
    assert.notEqual(service.store.market.error, "");
    await service.openMarket();
    assert.equal(service.store.market.error, "");
    lifetime.abort();
  });
});
