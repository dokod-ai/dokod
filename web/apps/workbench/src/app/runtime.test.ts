import "../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { InstantiationService } from "@dokod/infra/di";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/components/sonner") return { url: "data:text/javascript,export const toast = {}", shortCircuit: true };
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(k){return k} export function getDokodLocale(){return 'en'} export function subscribeDokodLocale(){return ()=>{}} export function setDokodLocale(){} export function persistDokodLocale(){} export function readStoredDokodLocale(){return null} export function formatLocaleNumber(n){return String(n)} export function formatLocaleDateTime(n){return String(n)}", shortCircuit: true };
    }
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      for (const suffix of [".ts", "/index.ts"]) {
        const url = new URL(specifier + suffix, context.parentURL);
        if (existsSync(url)) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { DokodApplication } = await import("./runtime.ts");
const { deleteLocalReadCacheNamespace, getLocalReadCacheAccount } = await import("../shared/localReadCache.ts");
const { receiveTelemetrySignals } = await import("../shared/telemetry/signals.ts");
const { getActiveUxGuidanceAccount } = await import("../shared/uxDiscoveryGuidance.ts");
const { createBrowserAccountNavigation, createWebAccountIdentity } = await import("./accountSession.ts");

it("uses the desktop logout and never revokes the session over HTTP on host failure", async (t) => {
  const previous = globalThis.window;
  t.after(() => { Object.assign(globalThis, { window: previous }); });
  const failure = new Error("Could not unbind the Mac");
  let attempts = 0;
  const auth = { async logout() { if (++attempts === 1) throw failure; } };
  Object.assign(globalThis, { window: { dokodDesktop: { auth } } });
  const identity = createWebAccountIdentity(async () => assert.fail("unexpected web logout"));
  await assert.rejects(identity.logout(t.signal), failure);
  await identity.logout(t.signal);
  assert.equal(attempts, 2);
});

it("revalidates a normal persisted pageshow before exposing another account", async () => {
  const previous = { window: globalThis.window, document: globalThis.document, location: globalThis.location };
  const document = Object.assign(new EventTarget(), {
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
  });
  const location = new URL("https://example.org/workbench/assets");
  const events = Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, localStorage: { getItem: () => null }, location,
  });
  Object.assign(globalThis, { location, document, window: events });
  const root = new InstantiationService();
  const next = Promise.withResolvers<{ id: string }>();
  const stale = Promise.withResolvers<{ id: string }>();
  let reads = 0;
  const app = new DokodApplication(root, {
    config: async () => ({ accountLoginUrl: "https://login.example.org", publicOrigin: "https://example.org" }),
    account: async () => {
      reads++;
      if (reads === 1) return { id: "a" } as never;
      if (reads === 2) return next.promise as never;
      if (reads === 3) return stale.promise as never;
      throw Object.assign(new Error("signed out"), { reason: "UNAUTHENTICATED" });
    },
    logout: async () => {},
  }, createBrowserAccountNavigation());
  try {
    await app.start();
    assert.equal(app.store.phase, "ready", app.store.error);
    const original = app.accountScope!;
    assert.equal(getLocalReadCacheAccount(), "a");
    assert.equal(getActiveUxGuidanceAccount(), "a");
    events.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
    assert.equal(reads, 1);
    events.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    assert.equal(reads, 2);
    assert.equal(app.accountScope, null);
    assert.equal(original.lifetime.aborted, true);
    assert.equal(getLocalReadCacheAccount(), "");
    assert.equal(getActiveUxGuidanceAccount(), "");
    assert.equal(app.store.phase, "loading");
    next.resolve({ id: "b" });
    await app.start();
    assert.equal(app.accountScope?.account.id, "b");
    assert.equal(getLocalReadCacheAccount(), "b");
    assert.equal(getActiveUxGuidanceAccount(), "b");
    assert.notEqual(app.accountScope?.container, original.container);

    // Leave again while a previous restore is waiting on identity. Even a
    // transport that ignores cancellation must not revive a retired account.
    app.suspend();
    events.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    const earlier = app.start();
    app.suspend();
    events.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await app.start();
    assert.equal(app.store.phase, "signed-out");
    stale.resolve({ id: "a" });
    await earlier;
    assert.equal(app.store.phase, "signed-out");
    assert.equal(app.accountScope, null);
    assert.equal(getActiveUxGuidanceAccount(), "");
  } finally {
    app.dispose();
    root.dispose();
    Object.assign(globalThis, previous);
  }
});

it("completes unauthenticated boot, authenticated boot, and logout when localStorage and indexedDB getters throw SecurityError", async () => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const prevIndexedDb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");

  const securityError = () => new DOMException("Storage access is blocked", "SecurityError");
  const document = Object.assign(new EventTarget(), {
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
  });
  const location = new URL("https://example.org/workbench/");
  const win = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    location,
  });
  Object.defineProperty(win, "localStorage", {
    configurable: true,
    get() {
      throw securityError();
    },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw securityError();
    },
  });
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: undefined,
  });
  // Without IndexedDB in the environment, namespace cleanup is a no-op success.
  assert.equal(await deleteLocalReadCacheNamespace("threads", "acct-restricted"), true);

  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    get() {
      throw securityError();
    },
  });
  // When IndexedDB exists but access is denied (SecurityError), cleanup must report failure.
  assert.equal(await deleteLocalReadCacheNamespace("threads", "acct-restricted"), false);
  Object.assign(globalThis, { location, document, window: win });

  const root = new InstantiationService();
  let signedIn = false;
  const replacedUrls: string[] = [];
  const app = new DokodApplication(
    root,
    {
      config: async () => ({ accountLoginUrl: "https://login.example.org", publicOrigin: "https://example.org" }),
      account: async () => {
        if (!signedIn) {
          throw Object.assign(new Error("signed out"), { reason: "UNAUTHENTICATED" });
        }
        return { id: "acct-restricted" } as never;
      },
      logout: async () => {},
    },
    {
      currentUrl: () => location.href,
      assign() {},
      replace(url: string) {
        replacedUrls.push(url);
      },
      onReturn: () => () => {},
    },
  );

  try {
    // 1. Unauthenticated boot must still reach "signed-out" even when storage getters throw SecurityError.
    await app.start();
    assert.equal(app.store.phase, "signed-out");
    assert.equal(app.accountScope, null);
    assert.equal(getLocalReadCacheAccount(), "");

    // 2. Authenticated boot & logout must also complete cleanly without throwing.
    signedIn = true;
    await app.refresh();
    assert.equal(app.store.phase, "ready", app.store.error);
    assert.equal(getLocalReadCacheAccount(), "acct-restricted");

    await app.logout();
    assert.equal(app.store.phase, "signed-out");
    assert.equal(app.store.logoutError, "");
    assert.equal(app.accountScope, null);
    assert.equal(getLocalReadCacheAccount(), "");
    assert.equal(replacedUrls.length, 1);
  } finally {
    app.dispose();
    root.dispose();
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    };
    restore("window", prevWindow);
    restore("document", prevDocument);
    restore("location", prevLocation);
    restore("localStorage", prevLocalStorage);
    restore("indexedDB", prevIndexedDb);
  }
});

it("B1: binds signed-out drafts immediately upon auth even when public config fails, and blocks cross-account recovery", async () => {
  const {
    SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
    consumeSignedOutAssistantDraft,
    peekSignedOutAssistantDraft,
    writeSignedOutAssistantDraft,
  } = await import("../shared/signedOutAssistantDraft.ts");

  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

  const sessionMap = new Map<string, string>();
  const sessionStorageMock = {
    getItem: (key: string) => sessionMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      sessionMap.set(key, value);
    },
    removeItem: (key: string) => {
      sessionMap.delete(key);
    },
  };
  const document = Object.assign(new EventTarget(), {
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
  });
  const location = new URL("https://example.org/workbench/");
  const win = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null },
    location,
  });
  Object.assign(globalThis, { location, document, window: win });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: sessionStorageMock,
  });

  const root = new InstantiationService();
  let mode: "config-fail-after-auth" | "config-fail-before-auth" | "signed-out" | "account-b" =
    "config-fail-after-auth";

  const app = new DokodApplication(
    root,
    {
      config: async () => {
        if (mode === "config-fail-after-auth") {
          await new Promise<void>((resolve) => setTimeout(resolve, 15));
          throw new Error("503 config unavailable");
        }
        if (mode === "config-fail-before-auth") {
          throw new Error("503 config fast fail");
        }
        return {
          accountLoginUrl: "https://login.example.org",
          publicOrigin: "https://example.org",
        };
      },
      account: async () => {
        if (mode === "config-fail-after-auth") {
          return { id: "acc-A" } as never;
        }
        if (mode === "config-fail-before-auth") {
          await new Promise<void>((resolve) => setTimeout(resolve, 25));
          return { id: "acc-A" } as never;
        }
        if (mode === "signed-out") {
          throw Object.assign(new Error("signed out"), { reason: "UNAUTHENTICATED" });
        }
        return { id: "acc-B" } as never;
      },
      logout: async () => {},
    },
    {
      currentUrl: () => location.href,
      assign() {},
      replace() {},
      onReturn: () => () => {},
    },
  );

  try {
    // Subcase 1: Account A authenticates, then public config fails -> phase enters "error",
    // draft MUST already be bound to acc-A (never left unbound for signed-out UI or acc-B).
    writeSignedOutAssistantDraft("A secret draft", { storage: sessionStorageMock });
    await app.start();
    assert.equal(app.store.phase, "error");
    assert.equal(
      peekSignedOutAssistantDraft({ storage: sessionStorageMock, accountId: "acc-A" }),
      "A secret draft",
    );
    // Signed-out surface peek (what AccountBoundary renders on error) rejects & wipes bound draft.
    assert.equal(peekSignedOutAssistantDraft({ storage: sessionStorageMock }), null);
    assert.equal(sessionStorageMock.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // Also verify if Account B boots next without signed-out UI peeking, acc-B cannot claim acc-A's draft.
    writeSignedOutAssistantDraft("A secret draft 2", { storage: sessionStorageMock });
    await app.refresh();
    assert.equal(app.store.phase, "error");
    mode = "account-b";
    await app.refresh();
    assert.equal(app.store.phase, "ready", app.store.error);
    assert.equal(
      consumeSignedOutAssistantDraft({ storage: sessionStorageMock, accountId: "acc-B" }),
      null,
    );
    assert.equal(sessionStorageMock.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // Subcase 2: Public config fails BEFORE account resolves -> fail closed & clear immediately.
    await app.logout();
    writeSignedOutAssistantDraft("Race draft", { storage: sessionStorageMock });
    mode = "config-fail-before-auth";
    await app.refresh();
    assert.equal(app.store.phase, "error");
    assert.equal(sessionStorageMock.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
    await new Promise<void>((resolve) => setTimeout(resolve, 35));
    assert.equal(sessionStorageMock.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // Subcase 3: Unauthenticated boot preserves a fresh unbound draft across signed-out reloads.
    writeSignedOutAssistantDraft("Fresh signed-out draft", { storage: sessionStorageMock });
    mode = "signed-out";
    await app.refresh();
    assert.equal(app.store.phase, "signed-out");
    assert.equal(
      peekSignedOutAssistantDraft({ storage: sessionStorageMock }),
      "Fresh signed-out draft",
    );
  } finally {
    app.dispose();
    root.dispose();
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    };
    restore("window", prevWindow);
    restore("document", prevDocument);
    restore("location", prevLocation);
    restore("sessionStorage", prevSessionStorage);
  }
});

it("B1: binds signed-out draft synchronously on auth fulfillment with zero async window even if disposed mid-boot", async () => {
  const {
    SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
    consumeSignedOutAssistantDraft,
    peekSignedOutAssistantDraft,
    writeSignedOutAssistantDraft,
  } = await import("../shared/signedOutAssistantDraft.ts");

  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

  const sessionMap = new Map<string, string>();
  const sessionStorageMock = {
    getItem: (key: string) => sessionMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      sessionMap.set(key, value);
    },
    removeItem: (key: string) => {
      sessionMap.delete(key);
    },
  };
  const document = Object.assign(new EventTarget(), {
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
  });
  const location = new URL("https://example.org/workbench/");
  const win = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null },
    location,
  });
  Object.assign(globalThis, { location, document, window: win });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: sessionStorageMock,
  });

  const rootA = new InstantiationService();
  const rootB = new InstantiationService();
  const pendingConfig = Promise.withResolvers<{ accountLoginUrl: string; publicOrigin: string }>();
  const pendingAccount = Promise.withResolvers<{ id: string }>();

  const appA = new DokodApplication(
    rootA,
    {
      config: () => pendingConfig.promise,
      account: () => pendingAccount.promise as never,
      logout: async () => {},
    },
    {
      currentUrl: () => location.href,
      assign() {},
      replace() {},
      onReturn: () => () => {},
    },
  );
  const appB = new DokodApplication(
    rootB,
    {
      config: async () => ({
        accountLoginUrl: "https://login.example.org",
        publicOrigin: "https://example.org",
      }),
      account: async () => ({ id: "acc-B" }) as never,
      logout: async () => {},
    },
    {
      currentUrl: () => location.href,
      assign() {},
      replace() {},
      onReturn: () => () => {},
    },
  );

  try {
    writeSignedOutAssistantDraft("Synchronous bind draft", { storage: sessionStorageMock });
    const startA = appA.start();

    // Resolve account BEFORE config settles, flush only the single Promise microtask,
    // then immediately dispose appA (simulating page teardown/navigation with zero macrotasks).
    pendingAccount.resolve({ id: "acc-A" });
    await Promise.resolve();
    const rawImmediatelyAfterAuth = sessionStorageMock.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY);
    assert.ok(rawImmediatelyAfterAuth);
    assert.equal(JSON.parse(rawImmediatelyAfterAuth).accountId, "acc-A");

    appA.dispose();
    pendingConfig.resolve({
      accountLoginUrl: "https://login.example.org",
      publicOrigin: "https://example.org",
    });
    await startA;
    assert.equal(appA.store.phase, "loading");

    // Signed-out surface cannot read acc-A's synchronously bound draft.
    assert.equal(peekSignedOutAssistantDraft({ storage: sessionStorageMock }), null);
    assert.equal(sessionStorageMock.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);

    // Repeat the same immediate-dispose flow and verify Account B booting next cannot claim it.
    writeSignedOutAssistantDraft("Synchronous bind draft 2", { storage: sessionStorageMock });
    const rootA2 = new InstantiationService();
    const cfg2 = Promise.withResolvers<{ accountLoginUrl: string; publicOrigin: string }>();
    const acc2 = Promise.withResolvers<{ id: string }>();
    const appA2 = new DokodApplication(
      rootA2,
      {
        config: () => cfg2.promise,
        account: () => acc2.promise as never,
        logout: async () => {},
      },
      {
        currentUrl: () => location.href,
        assign() {},
        replace() {},
        onReturn: () => () => {},
      },
    );
    try {
      const startA2 = appA2.start();
      acc2.resolve({ id: "acc-A" });
      await Promise.resolve();
      appA2.dispose();
      cfg2.resolve({
        accountLoginUrl: "https://login.example.org",
        publicOrigin: "https://example.org",
      });
      await startA2;
    } finally {
      appA2.dispose();
      rootA2.dispose();
    }

    await appB.start();
    assert.equal(appB.store.phase, "ready", appB.store.error);
    assert.equal(sessionStorageMock.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
    assert.equal(
      consumeSignedOutAssistantDraft({ storage: sessionStorageMock, accountId: "acc-B" }),
      null,
    );
  } finally {
    appA.dispose();
    appB.dispose();
    rootA.dispose();
    rootB.dispose();
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    };
    restore("window", prevWindow);
    restore("document", prevDocument);
    restore("location", prevLocation);
    restore("sessionStorage", prevSessionStorage);
  }
});

it("navigates browser logout to the website root / while keeping desktop logout on /workbench/", async () => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");

  const document = Object.assign(new EventTarget(), {
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
  });
  const location = new URL("https://dokod.ai/workbench/tasks");

  const runLogout = async (desktop: boolean, startHref = "https://dokod.ai/workbench/tasks"): Promise<string[]> => {
    const replaced: string[] = [];
    const currentLocation = new URL(startHref);
    const win = Object.assign(new EventTarget(), {
      setTimeout,
      clearTimeout,
      localStorage: { getItem: () => null },
      location: currentLocation,
      ...(desktop ? { dokodDesktop: { auth: { logout: async () => {} } } } : {}),
    });
    Object.assign(globalThis, { location: currentLocation, document, window: win });
    const root = new InstantiationService();
    const app = new DokodApplication(
      root,
      {
        config: async () => ({ accountLoginUrl: "https://dokod.ai/auth/login", publicOrigin: "https://dokod.ai" }),
        account: async () => ({ id: "acc-logout-test" }) as never,
        logout: async () => {},
      },
      {
        currentUrl: () => currentLocation.href,
        assign() {},
        replace(url: string) { replaced.push(url); },
        onReturn: () => () => {},
      },
    );
    try {
      await app.start();
      assert.equal(app.store.phase, "ready");
      await app.logout();
      return replaced;
    } finally {
      app.dispose();
      root.dispose();
    }
  };

  try {
    assert.deepEqual(await runLogout(false), ["https://dokod.ai/"]);
    assert.deepEqual(await runLogout(true), ["https://dokod.ai/workbench/"]);
  } finally {
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    };
    restore("window", prevWindow);
    restore("document", prevDocument);
    restore("location", prevLocation);
  }
});

it("normalizes login return URLs to canonical root workbench routes and rejects unknown paths", async () => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");

  const document = Object.assign(new EventTarget(), {
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
  });

  const runLogin = async (currentHref: string): Promise<{ assigned: string[]; error: string }> => {
    const assigned: string[] = [];
    const location = new URL(currentHref);
    const win = Object.assign(new EventTarget(), {
      setTimeout,
      clearTimeout,
      localStorage: { getItem: () => null },
      location,
    });
    Object.assign(globalThis, { location, document, window: win });
    const root = new InstantiationService();
    const app = new DokodApplication(
      root,
      {
        config: async () => ({ accountLoginUrl: "https://dokod.ai/auth/login", publicOrigin: "https://dokod.ai" }),
        account: async () => {
          const err = new Error("unauthenticated") as Error & { code?: string };
          err.code = "UNAUTHENTICATED";
          throw err;
        },
        logout: async () => {},
      },
      {
        currentUrl: () => currentHref,
        assign(url: string) { assigned.push(url); },
        replace() {},
        onReturn: () => () => {},
      },
    );
    try {
      await app.start();
      app.startLogin();
      return { assigned, error: app.store.error };
    } finally {
      app.dispose();
      root.dispose();
    }
  };

  try {
    const fromLegacy = await runLogin("https://dokod.ai/workbench/");
    assert.equal(fromLegacy.error, "");
    assert.equal(fromLegacy.assigned.length, 1);
    assert.equal(new URL(fromLegacy.assigned[0]!).searchParams.get("redirect_uri"), "https://dokod.ai/");

    const fromDrive = await runLogin("https://dokod.ai/drive?item=f1");
    assert.equal(fromDrive.error, "");
    assert.equal(fromDrive.assigned.length, 1);
    assert.equal(new URL(fromDrive.assigned[0]!).searchParams.get("redirect_uri"), "https://dokod.ai/drive?item=f1");

    const computer = "https://dokod.ai/computers?computer=c%2B1&tab=status#details";
    const fromComputer = await runLogin(computer);
    assert.equal(new URL(fromComputer.assigned[0]!).searchParams.get("redirect_uri"), computer);

    const fromEvil = await runLogin("https://dokod.ai/evil");
    assert.equal(fromEvil.assigned.length, 0);
    assert.notEqual(fromEvil.error, "");
  } finally {
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    };
    restore("window", prevWindow);
    restore("document", prevDocument);
    restore("location", prevLocation);
  }
});

it("keeps store.error empty for first-time signed-out boot and sets it only when a signed-in session expires", async () => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");

  const document = Object.assign(new EventTarget(), {
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
  });
  const currentLocation = new URL("https://dokod.ai/workbench/");
  const win = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null },
    location: currentLocation,
  });
  Object.assign(globalThis, { location: currentLocation, document, window: win });

  let signedIn = false;
  let onReturnCallback: (() => void) | null = null;
  const root = new InstantiationService();
  const app = new DokodApplication(
    root,
    {
      config: async () => ({ accountLoginUrl: "https://dokod.ai/auth/login", publicOrigin: "https://dokod.ai" }),
      account: async () => {
        if (!signedIn) {
          throw Object.assign(new Error("signed out"), { reason: "UNAUTHENTICATED" });
        }
        return { id: "acc-expire-test" } as never;
      },
      logout: async () => {},
    },
    {
      currentUrl: () => currentLocation.href,
      assign() {},
      replace() {},
      onReturn(listener) {
        onReturnCallback = listener;
        return () => { onReturnCallback = null; };
      },
    },
  );

  try {
    // 1. First-time guest boot: signed-out with empty error (shows neutral "登录", not "登录已失效").
    await app.start();
    assert.equal(app.store.phase, "signed-out");
    assert.equal(app.store.error, "");

    // 2. Sign in succeeds.
    signedIn = true;
    await app.refresh();
    assert.equal(app.store.phase, "ready");
    assert.equal(app.store.error, "");

    // 3. Session expires on page return: now signed-out carries the expiry error.
    signedIn = false;
    onReturnCallback?.();
    await app.start();
    assert.equal(app.store.phase, "signed-out");
    assert.notEqual(app.store.error, "");
  } finally {
    app.dispose();
    root.dispose();
    const restore = (key: string, desc: PropertyDescriptor | undefined) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    };
    restore("window", prevWindow);
    restore("document", prevDocument);
    restore("location", prevLocation);
  }
});


it("locks an outdated Mac app out of the whole session and lets it back in only when Server admits it", async (t) => {
  const previous = { window: globalThis.window, document: globalThis.document, location: globalThis.location };
  const document = Object.assign(new EventTarget(), {
    documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } },
  });
  const location = new URL("https://example.org/workbench/assets");
  const events = Object.assign(new EventTarget(), {
    setTimeout, clearTimeout, localStorage: { getItem: () => null }, location, dokodDesktop: {},
  });
  Object.assign(globalThis, { location, document, window: events });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const refused = (reason: string) => Object.assign(new Error(reason), { reason });
  let answer: () => { id: string } = () => ({ id: "a" });
  let reads = 0;
  const root = new InstantiationService();
  const app = new DokodApplication(root, {
    config: async () => ({ accountLoginUrl: "https://login.example.org", publicOrigin: "https://example.org" }),
    account: async () => { reads++; return answer() as never; },
    logout: async () => {},
  }, createBrowserAccountNavigation());
  const minute = async () => {
    const before = reads;
    t.mock.timers.tick(60_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.ok(reads > before, "Server was not asked");
  };
  // An admitted window asks every ten minutes.
  const recheck = async () => {
    const before = reads;
    t.mock.timers.tick(9 * 60_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(reads, before);
    await minute();
  };
  const settled = async (phase: string) => {
    for (let i = 0; i < 20 && app.store.phase !== phase; i++) await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(app.store.phase, phase, app.store.error);
  };
  try {
    await app.start();
    assert.equal(app.store.phase, "ready", app.store.error);
    const working = app.accountScope!;

    // An admitted window and a failed read leave the session alone.
    await recheck();
    answer = () => { throw refused("UNAVAILABLE"); };
    await recheck();
    assert.equal(app.accountScope, working);

    // The minimum is raised: the open session ends with everything it owns.
    answer = () => { throw refused("DESKTOP_UPGRADE_REQUIRED"); };
    await recheck();
    assert.equal(app.store.phase, "upgrade-required");
    assert.equal(working.lifetime.aborted, true);
    assert.equal(app.accountScope, null);

    // Nothing but Server's answer opens it again.
    app.startLogin();
    assert.equal(app.store.signingIn, false);
    events.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await minute();
    answer = () => { throw refused("NETWORK_UNCONFIRMED"); };
    await minute();
    assert.equal(app.store.phase, "upgrade-required");
    assert.equal(app.accountScope, null);

    // The minimum is lowered.
    answer = () => ({ id: "a" });
    await minute();
    await settled("ready");
    assert.notEqual(app.accountScope, working);

    // A login that ended meanwhile leads to signing in, not back to the update dialog.
    answer = () => { throw refused("DESKTOP_UPGRADE_REQUIRED"); };
    await recheck();
    answer = () => { throw refused("UNAUTHENTICATED"); };
    await minute();
    await settled("signed-out");

    // A signed-out window never asks on its own.
    const signedOutReads = reads;
    t.mock.timers.tick(60 * 60_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(reads, signedOutReads);

    // Starting outdated never exposes an account.
    answer = () => { throw refused("DESKTOP_UPGRADE_REQUIRED"); };
    await app.refresh();
    assert.equal(app.store.phase, "upgrade-required");
    assert.equal(app.accountScope, null);
  } finally {
    app.dispose();
    root.dispose();
    Object.assign(globalThis, previous);
  }
  const last = reads;
  t.mock.timers.tick(600_000);
  assert.equal(reads, last);
});
