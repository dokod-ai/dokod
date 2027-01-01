import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { proxy } from "valtio/vanilla";
import type { MachineMinutes } from "../modules/account-credits/domain/credits";
import type { DesktopUpdate, DesktopUpdaterBridge } from "../modules/desktop-update/contract";

const requireFromWeb = createRequire(new URL("../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL).href;
      for (const candidate of [`${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: candidate, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, context);
    const path = fileURLToPath(url);
    if (/\.(?:css|svg)$/.test(path)) {
      return { format: "module", source: "export default '';", shortCircuit: true };
    }
    if (!/\.tsx?$/.test(path) || path.includes("/node_modules/")) return nextLoad(url, context);
    const { code } = esbuild.transformSync(readFileSync(path, "utf8"), {
      loader: path.endsWith(".tsx") ? "tsx" : "ts",
      jsx: "automatic",
      format: "esm",
      define: { "import.meta.env.DEV": "false", "import.meta.env.BASE_URL": '"/workbench/"' },
      sourcefile: path,
    });
    return { format: "module", source: code, shortCircuit: true };
  },
});

const { window } = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLInputElement",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "PointerEvent",
  "KeyboardEvent",
  "MutationObserver",
  "NodeFilter",
  "DocumentFragment",
  "HTMLSelectElement",
  "HTMLFormElement",
  "SVGElement",
  "getComputedStyle",
  "localStorage",
  "sessionStorage",
  "requestAnimationFrame",
  "cancelAnimationFrame",
] as const) {
  const value = Reflect.get(window, key);
  if (value !== undefined) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
}
if (!("PointerEvent" in globalThis)) {
  Object.defineProperty(globalThis, "PointerEvent", {
    configurable: true,
    value: window.MouseEvent,
  });
}
if (!("ResizeObserver" in globalThis)) {
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
}
if (!("DOMRect" in globalThis)) {
  Object.defineProperty(globalThis, "DOMRect", {
    configurable: true,
    value: class DOMRect {
      x = 0;
      y = 0;
      width = 0;
      height = 0;
      top = 0;
      right = 0;
      bottom = 0;
      left = 0;
      toJSON() {
        return {};
      }
    },
  });
}
Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: window.BroadcastChannel });
window.matchMedia = () =>
  ({
    matches: false,
    media: "",
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  }) as unknown as MediaQueryList;
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act, createElement: h, StrictMode, useContext } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@dokod/ui-system/components/tooltip");
const { setDokodLocale } = await import("../i18n/index.tsx");
const { AccountMenu } = await import("./AccountMenu.tsx");
const { NavigationSession, WorkbenchNavigationSession } = await import(
  "../modules/agent/presentation/WorkbenchNavigationSession.tsx"
);
const { WorkbenchNavigation } = await import(
  "../modules/agent/presentation/WorkbenchNavigation.tsx"
);
const {
  clearPendingSignInReveal,
  markPendingSignInReveal,
  peekPendingSignInReveal,
} = await import("../shared/signedOutAssistantDraft.ts");
const { finishBootLoader, resetSurfaceReadinessForTest } = await import("./bootLoader.ts");

await setDokodLocale("zh-CN");

interface FakeApplicationOptions {
  phase: "loading" | "ready" | "signed-out" | "error";
  error?: string;
  loginUrl?: string;
  signingIn?: boolean;
}

function createFakeApplication(options: FakeApplicationOptions) {
  let startLoginCalls = 0;
  let refreshCalls = 0;
  let logoutCalls = 0;
  const store = proxy({
    phase: options.phase,
    error: options.error ?? "",
    loginUrl: options.loginUrl ?? "https://accounts.example.test/login",
    publicOrigin: "https://example.test",
    signingIn: options.signingIn ?? false,
    signingOut: false,
    logoutError: "",
  });
  const application = {
    store,
    accountScope: null,
    startLogin() {
      startLoginCalls += 1;
    },
    refresh() {
      refreshCalls += 1;
      return Promise.resolve();
    },
    logout() {
      logoutCalls += 1;
      return Promise.resolve();
    },
  };
  return {
    application: application as unknown as Parameters<typeof AccountMenu>[0]["application"],
    store,
    get startLoginCalls() {
      return startLoginCalls;
    },
    get refreshCalls() {
      return refreshCalls;
    },
    get logoutCalls() {
      return logoutCalls;
    },
  };
}

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  root = createRoot(document.querySelector("main")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  accountContainer?.dispose();
  accountContainer = undefined;
  document.body.innerHTML = "<main></main>";
  localStorage.clear();
});
after(() => {
  hooks.deregister();
  window.close();
});

const { MemoryRouter } = await import("react-router");

async function renderMenu(
  application: Parameters<typeof AccountMenu>[0]["application"],
  onOpenSignIn?: () => void,
) {
  await act(async () => {
    root.render(
      h(MemoryRouter, null, h(TooltipProvider, null, h(AccountMenu, { application, onOpenSignIn }))),
    );
  });
}

async function openMenu() {
  const trigger = document.querySelector<HTMLButtonElement>(".dokod-rail-account-trigger");
  assert.ok(trigger, "expected rail account trigger button");
  await act(async () => {
    trigger.dispatchEvent(
      new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
    );
    trigger.click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const menu = document.querySelector<HTMLElement>(".dokod-account-menu");
  assert.ok(menu, "expected AccountMenu popover content to open");
  return { trigger, menu };
}

test("first-time signed-out state renders amber cue and opens sign-in modal directly without popover", async () => {
  const fake = createFakeApplication({ phase: "signed-out", error: "" });
  let signInModalOpened = 0;
  await renderMenu(fake.application, () => {
    signInModalOpened += 1;
  });

  const trigger = document.querySelector<HTMLButtonElement>(".dokod-rail-account-trigger");
  assert.ok(trigger, "expected rail account trigger button");

  // Trigger uses amber guest cue matching session-expired visual tone instead of initial "未"
  const triggerAvatar = trigger.querySelector(".dokod-account-guest-avatar--sm");
  assert.ok(triggerAvatar);
  assert.equal(triggerAvatar.getAttribute("data-tone"), "signed-out");
  assert.ok(triggerAvatar.querySelector(".dokod-account-guest-avatar__dot"));
  assert.ok(triggerAvatar.querySelector("svg"));
  assert.equal(trigger.querySelector(".dokod-rail-account-trigger__name")?.textContent, "登录");
  assert.equal(trigger.querySelector(".dokod-rail-account-trigger__dot"), null);
  assert.equal(trigger.querySelector('[data-slot="avatar"]'), null);
  assert.equal(trigger.getAttribute("aria-label"), "登录");

  // Clicking the trigger directly invokes onOpenSignIn without opening an intermediate popover
  await act(async () => {
    trigger.click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.equal(document.querySelector(".dokod-account-menu"), null);
  assert.equal(signInModalOpened, 1);
  assert.equal(fake.startLoginCalls, 0);
  assert.equal(fake.refreshCalls, 0);
});

test("phase === 'error' displays fetch error and exposes Retry action calling application.refresh()", async () => {
  const fake = createFakeApplication({
    phase: "error",
    error: "网络连接异常，请检查网络或服务状态后重试",
    loginUrl: "",
  });
  await renderMenu(fake.application);

  const { trigger, menu } = await openMenu();

  // Trigger reflects error tone
  const triggerAvatar = trigger.querySelector(".dokod-account-guest-avatar--sm");
  assert.ok(triggerAvatar);
  assert.equal(triggerAvatar.getAttribute("data-tone"), "error");
  assert.equal(
    trigger.querySelector(".dokod-rail-account-trigger__name")?.textContent,
    "无法获取账号状态",
  );
  assert.ok(triggerAvatar.querySelector(".dokod-account-guest-avatar__dot"));
  assert.equal(trigger.querySelector(".dokod-rail-account-trigger__dot"), null);

  // Menu shows clear error message and Retry button
  const headerAvatar = menu.querySelector(".dokod-account-guest-avatar--md");
  assert.ok(headerAvatar);
  assert.equal(headerAvatar.getAttribute("data-tone"), "error");
  assert.equal(menu.querySelector(".dokod-account-guest-title")?.textContent, "无法获取账号状态");
  assert.equal(
    menu.querySelector('[role="alert"]')?.textContent,
    "网络连接异常，请检查网络或服务状态后重试",
  );
  assert.equal(menu.textContent?.includes("未登录"), false);
  assert.equal(menu.textContent?.includes("重新加载"), false);

  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  assert.equal(items.length, 1);
  assert.ok(items[0].classList.contains("dokod-account-menu__cta"));
  assert.equal(items[0].textContent?.trim(), "重试");

  await act(async () => {
    items[0].click();
  });
  assert.equal(fake.refreshCalls, 1);
  assert.equal(fake.startLoginCalls, 0);
});

async function renderRail(
  phase: FakeApplicationOptions["phase"],
  surface: "home" | "assets" = "home",
  key: string | null = phase,
) {
  await act(async () => {
    root.render(
      h(StrictMode, null,
        h(TooltipProvider, null,
          h(WorkbenchNavigationSession, { phase },
            key === null ? null : h(WorkbenchNavigation, {
              key,
              surface,
              onNavigate() {},
              accountMenu: h("button", null, "Account"),
              searchTrigger: h("button", null, "Search"),
              settingsTrigger: h("button", null, "Settings"),
            }),
          ),
        ),
      ),
    );
  });
}

function railTabs() {
  return Array.from(document.querySelectorAll("aside [data-surface]"), item => item.getAttribute("data-surface"));
}

test("guest navigation keeps doko, the account entry and Settings, including after logout from Drive", async () => {
  for (const phase of ["signed-out", "ready", "signed-out"] as const) {
    await renderRail(phase, "assets");
    if (phase === "ready") {
      assert.ok(!railTabs().includes("assets"));
      const actions = document.querySelectorAll(".dokod-navigation-account-actions button");
      assert.deepEqual(Array.from(actions, button => button.textContent), ["Search", "Settings"]);
      continue;
    }
    assert.deepEqual(railTabs(), ["home"]);
    assert.equal(document.querySelector('[data-surface="home"]')?.getAttribute("aria-pressed"), "true");
    assert.equal(document.querySelector('[role="separator"], .dokod-navigation-spacer'), null);
    const buttons = document.querySelectorAll(".dokod-navigation-account button");
    assert.deepEqual(Array.from(buttons, button => button.textContent), ["Account", "Settings"]);
  }
});

function observeRailAnimations(t: import("node:test").TestContext) {
  t.after(() => {
    Reflect.deleteProperty(window.HTMLElement.prototype, "animate");
    Reflect.deleteProperty(document, "timeline");
  });
  const timeline = { currentTime: 1000 };
  Object.defineProperty(document, "timeline", { configurable: true, value: timeline });
  const animations: {
    target: HTMLElement;
    frames: Keyframe[];
    options: KeyframeAnimationOptions;
    currentTime: number;
    cancelled: boolean;
  }[] = [];
  window.HTMLElement.prototype.animate = function (frames, options) {
    const entry = { target: this, frames, options, currentTime: 0, cancelled: false };
    animations.push(entry);
    return {
      set currentTime(value) { entry.currentTime = value; },
      cancel() { entry.cancelled = true; },
    };
  };
  return {
    timeline,
    active: () => animations.filter(entry => !entry.cancelled && entry.target.closest("aside")),
  };
}

test("companion rail stays hidden while signed out and requests a one-shot normal expand on confirmed sign-in without flashing on logged-in reload", async () => {
  let lastConsume: (() => void) | undefined;
  function CompanionProbe({ railKey }: { railKey: string }) {
    const { hideCompanionRail, pendingCompanionRailExpand, consumeCompanionRailExpand } =
      useContext(NavigationSession);
    lastConsume = consumeCompanionRailExpand;
    if (hideCompanionRail) return h("div", { "data-testid": "companion-hidden" });
    return h("aside", {
      key: railKey,
      "data-testid": "companion-rail",
      "data-pending-expand": pendingCompanionRailExpand ? "true" : undefined,
    });
  }

  const mountCompanion = async (phase: "loading" | "signed-out" | "ready", railKey = "skeleton") => {
    await act(async () => {
      root.render(
        h(WorkbenchNavigationSession, { phase }, h(CompanionProbe, { railKey })),
      );
    });
  };

  // Logged-in refresh (`loading` -> `ready`): visible immediately and never requests expand animation.
  await mountCompanion("loading");
  assert.ok(document.querySelector('[data-testid="companion-rail"]'));
  await mountCompanion("ready");
  assert.equal(
    document.querySelector('[data-testid="companion-rail"]')?.getAttribute("data-pending-expand"),
    null,
  );

  // Guest (`signed-out` -> `loading` during sign-in recheck -> `ready`):
  // stays hidden through recheck, then flags one-shot normal expand across Suspense swap until consumed.
  await mountCompanion("signed-out");
  assert.equal(document.querySelector('[data-testid="companion-rail"]'), null);
  await mountCompanion("loading");
  assert.equal(document.querySelector('[data-testid="companion-rail"]'), null);
  await mountCompanion("ready", "skeleton");
  assert.equal(
    document.querySelector('[data-testid="companion-rail"]')?.getAttribute("data-pending-expand"),
    "true",
  );
  await mountCompanion("ready", "assistant");
  assert.equal(
    document.querySelector('[data-testid="companion-rail"]')?.getAttribute("data-pending-expand"),
    "true",
  );
  await act(async () => {
    lastConsume?.();
  });
  assert.equal(
    document.querySelector('[data-testid="companion-rail"]')?.getAttribute("data-pending-expand"),
    null,
  );
});

test("OAuth reload sign-in reveals left navigation items and companion expand once boot loader clears", async (t) => {
  const { active } = observeRailAnimations(t);
  window.sessionStorage.clear();
  resetSurfaceReadinessForTest();
  t.after(() => {
    clearPendingSignInReveal();
    document.getElementById("dokod-boot-loader")?.remove();
    resetSurfaceReadinessForTest();
  });

  // Simulate returning from an OAuth redirect with a fresh page load + active boot overlay.
  markPendingSignInReveal();
  const bootOverlay = document.createElement("div");
  bootOverlay.id = "dokod-boot-loader";
  document.body.appendChild(bootOverlay);

  function OAuthRevealProbe({ phase }: { phase: "loading" | "ready" }) {
    return h(
      StrictMode,
      null,
      h(
        TooltipProvider,
        null,
        h(
          WorkbenchNavigationSession,
          { key: "oauth-fresh-session", phase },
          h(WorkbenchNavigation, {
            key: phase,
            surface: "home",
            onNavigate() {},
            accountMenu: h("button", null, "Account"),
            searchTrigger: h("button", null, "Search"),
          }),
          h(() => {
            const { hideCompanionRail, pendingCompanionRailExpand } =
              useContext(NavigationSession);
            return h("div", {
              "data-testid": "oauth-companion-state",
              "data-hidden": hideCompanionRail ? "true" : "false",
              "data-pending-expand": pendingCompanionRailExpand ? "true" : "false",
            });
          }),
        ),
      ),
    );
  }

  await act(async () => {
    root.render(h(OAuthRevealProbe, { phase: "loading" }));
  });
  assert.equal(
    document.querySelector('[data-testid="oauth-companion-state"]')?.getAttribute("data-hidden"),
    "true",
    "Companion rail stays hidden while OAuth return is loading",
  );
  assert.equal(peekPendingSignInReveal(), true, "Storage marker survives StrictMode loading phase");

  await act(async () => {
    root.render(h(OAuthRevealProbe, { phase: "ready" }));
  });
  assert.equal(peekPendingSignInReveal(), false, "Storage marker is consumed on ready");
  assert.equal(
    document.querySelector('[data-testid="oauth-companion-state"]')?.getAttribute("data-pending-expand"),
    "true",
  );
  // While boot overlay is still mounted, left nav items are held at opacity 0 instead of running behind the curtain.
  const heldTabs = active().filter(({ target }) => target.dataset.surface);
  assert.deepEqual(heldTabs.map(({ target }) => target.dataset.surface), railTabs().slice(1));
  assert.ok(heldTabs.every(({ frames }) => frames[0].opacity === 0 && frames[1].opacity === 0));

  // Once the boot overlay finishes, the real stagger fade-in plays cleanly.
  await act(async () => {
    finishBootLoader({ immediate: true });
  });
  const revealedTabs = active().filter(({ target }) => target.dataset.surface);
  assert.deepEqual(revealedTabs.map(({ target }) => target.dataset.surface), railTabs().slice(1));
  assert.deepEqual(revealedTabs.map(({ options }) => options.delay), [0, 35, 70, 105]);
  for (const { frames, options } of revealedTabs) {
    assert.equal(options.duration, 220);
    assert.equal(frames[0].opacity, 0);
    assert.equal(frames[0].transform, "translateY(-4px)");
  }
  const revealedSeparator = active().find(({ target }) => target.getAttribute("role") === "separator");
  assert.equal(revealedSeparator?.options.delay, 35);
});

const { InstantiationContext, InstantiationService, ServiceRegistry } = await import("@dokod/infra/di");
const { IAgentWorkbench } = await import("../modules/agent/contract.ts");
const { IAccountCredits } = await import("../modules/account-credits/contract.ts");
const { IAccountProfile } = await import("../modules/account-profile/contract.ts");
const { IWorkRegion } = await import("../modules/work-region/contract.ts");
const { IBillingPreview } = await import("../modules/billing-preview/contract.ts");
const { IAssistantService, IAssistantTimeZone } = await import("../modules/assistant/contract.ts");
const { ISettings } = await import("../modules/settings/contract.ts");
const { createBrowserPreferences, createBrowserNotifications, registerSettingsServices } = await import("../modules/settings/composition.ts");

let accountContainer: InstanceType<typeof InstantiationService> | undefined;

function signedInAccount(workRegion = { store: proxy({ status: "ready" }) }, preview = { offered: false, enabled: false }, machineMinutes: MachineMinutes | null = null) {
  const registry = new ServiceRegistry();
  const account = { id: "new-account", displayName: "New user" };
  registerSettingsServices(registry, createBrowserPreferences(), createBrowserNotifications(""));
  registry.registerInstance(IAgentWorkbench, { store: proxy({ surface: "home" }) });
  registry.registerInstance(IAssistantService, { store: proxy({ phase: "ready" }) });
  const opened: string[] = [];
  const usageTabs: string[] = [];
  registry.registerInstance(IAccountCredits, {
    store: proxy({ result: { availableCredits: "0" }, machineMinutes }),
    panel: proxy({ plans: false, topup: false, ready: false, failed: false }),
    session: null,
    observe() {},
    preloadCenter() {},
    async loadPlans() {},
    openCenter: (entry: string) => { opened.push(entry); },
    showUsage() {},
    selectUsageTab: (tab: string) => { usageTabs.push(tab); },
  });
  let profileLoadCalls = 0;
  const profileStore = proxy({ account, accountName: "xiaoman@example.com" });
  registry.registerInstance(IAccountProfile, {
    store: profileStore,
    loadAccountName: async () => {
      profileLoadCalls += 1;
    },
  });
  registry.registerInstance(IWorkRegion, workRegion);
  const billingPreview = proxy({ ...preview, loaded: false, saving: false, error: "" });
  let previewLoadCalls = 0;
  registry.registerInstance(IBillingPreview, { store: billingPreview, load: async () => { previewLoadCalls += 1; }, save: async () => {} });
  registry.registerInstance(IAssistantTimeZone, { store: proxy({ settings: {} }) });
  const container = new InstantiationService(registry.makeCollection());
  accountContainer = container;
  const settings = container.invokeFunction(accessor => accessor.get(ISettings));
  return { account, container, settings, opened, usageTabs, billingPreview, getProfileLoadCalls: () => profileLoadCalls, getPreviewLoadCalls: () => previewLoadCalls };
}

async function renderSignedInMenu(
  onOpenAssistantSettings?: () => void,
  onNavigateSurface?: (surface: string) => void,
  preview?: { offered: boolean; enabled: boolean },
  machineMinutes?: MachineMinutes,
) {
  const { account, container, settings, opened, usageTabs, billingPreview, getProfileLoadCalls } = signedInAccount(undefined, preview, machineMinutes);
  const fake = createFakeApplication({ phase: "ready" });
  await act(async () => {
    root.render(h(InstantiationContext, { instantiationService: container },
      h(MemoryRouter, null, h(TooltipProvider, null, h(AccountMenu, {
        application: { ...fake.application, accountScope: { account, container } },
        onNavigateSurface,
        onOpenAssistantSettings,
      }))),
    ));
  });
  return { settings, opened, usageTabs, billingPreview, getProfileLoadCalls, fake };
}

for (const [section, active] of [
  [null, "general"],
  ["features", "features"],
  ["shortcuts", "general"],
  ["appearance", "appearance"],
  ["faq", "faq"],
  ["account", "general"],
  ["usage", "general"],
] as const) {
  test(`signed-out rail opens local Settings with ${section ?? "no"} saved tab`, async () => {
    const { AccountPageShell } = await import("./AccountPageShell.tsx");
    const fake = createFakeApplication({ phase: "signed-out" });
    if (section) localStorage.setItem("dokod.settings.lastSection", section);
    await act(async () => {
      root.render(h(MemoryRouter, null, h(TooltipProvider, null,
        h(WorkbenchNavigationSession, { phase: "signed-out" },
          h(AccountPageShell, { application: fake.application, surface: "home" }),
        ),
      )));
    });
    const gear = document.querySelector<HTMLButtonElement>('aside button[aria-label="设置"]');
    assert.ok(gear);
    await act(async () => gear.click());
    assert.equal(fake.startLoginCalls, 0);
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.deepEqual(Array.from(dialog.querySelectorAll('[role="tab"][id^="settings-tab-"]'), tab => tab.id),
      ["settings-tab-general", "settings-tab-features", "settings-tab-appearance", "settings-tab-faq"]);
    assert.equal(dialog.querySelector('[aria-selected="true"]')?.id, `settings-tab-${active}`);
    assert.equal(dialog.querySelector('[role="tabpanel"]')?.id, `settings-panel-${active}`);
  });
}

test("the signed-in rail opens Settings in one click without opening the account menu", async () => {
  const { AccountPageShell } = await import("./AccountPageShell.tsx");
  const workRegion = {
    store: proxy({ status: "idle" }),
    async load() { this.store.status = "ready"; },
  };
  const { account, container, settings, getProfileLoadCalls } = signedInAccount(workRegion);
  const { application } = createFakeApplication({ phase: "ready" });
  await act(async () => {
    root.render(h(InstantiationContext, { instantiationService: container },
      h(MemoryRouter, null, h(TooltipProvider, null,
        h(WorkbenchNavigationSession, { phase: "ready" },
          h(AccountPageShell, { application: { ...application, accountScope: { account, container } } }),
        ),
      )),
    ));
  });
  const gear = document.querySelector<HTMLButtonElement>('aside button[aria-label="设置"]');
  assert.ok(gear);
  assert.equal(workRegion.store.status, "idle");
  const callsBeforeFocus = getProfileLoadCalls();
  await act(async () => gear.focus());
  assert.ok(getProfileLoadCalls() > callsBeforeFocus);
  assert.equal(workRegion.store.status, "ready");
  assert.equal(settings.store.open, false);
  await act(async () => gear.click());
  assert.ok(document.querySelector('[role="dialog"]'));
  assert.equal(document.querySelector('[role="menu"]'), null);
  assert.ok(document.getElementById("settings-panel-general"));
  await act(async () => settings.setOpen(false));
  assert.equal(document.activeElement, gear);
});

function desktopSettingsRequests() {
  const listeners = new Set<() => void>();
  Reflect.set(window, "dokodDesktop", {
    settings: {
      onOpenRequested(listener: () => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
  });
  return {
    get count() { return listeners.size; },
    request() {
      for (const listener of [...listeners]) listener();
    },
    restore() {
      Reflect.deleteProperty(window, "dokodDesktop");
    },
  };
}

test("the desktop menu opens signed-in Settings and a second request leaves it open", async () => {
  const desktop = desktopSettingsRequests();
  try {
    const { AccountPageShell } = await import("./AccountPageShell.tsx");
    const { account, container, settings } = signedInAccount();
    const { application } = createFakeApplication({ phase: "ready" });
    await act(async () => {
      root.render(h(InstantiationContext, { instantiationService: container },
        h(MemoryRouter, null, h(TooltipProvider, null,
          h(WorkbenchNavigationSession, { phase: "ready" },
            h(AccountPageShell, { application: { ...application, accountScope: { account, container } } }),
          ),
        )),
      ));
    });
    assert.equal(desktop.count, 1);
    assert.equal(settings.store.open, false);
    await act(async () => desktop.request());
    assert.equal(settings.store.open, true);
    assert.ok(document.getElementById("settings-panel-general"));
    await act(async () => desktop.request());
    assert.equal(settings.store.open, true);
    assert.ok(document.getElementById("settings-panel-general"));
  } finally {
    desktop.restore();
  }
});

test("the desktop menu opens signed-out Settings and a second request leaves it open", async () => {
  const desktop = desktopSettingsRequests();
  try {
    const { AccountPageShell } = await import("./AccountPageShell.tsx");
    const fake = createFakeApplication({ phase: "signed-out" });
    await act(async () => {
      root.render(h(MemoryRouter, null, h(TooltipProvider, null,
        h(WorkbenchNavigationSession, { phase: "signed-out" },
          h(AccountPageShell, { application: fake.application, surface: "home" }),
        ),
      )));
    });
    assert.equal(desktop.count, 1);
    assert.equal(document.querySelector('[role="dialog"]'), null);
    await act(async () => desktop.request());
    assert.ok(document.querySelector('[role="dialog"]'));
    await act(async () => desktop.request());
    assert.ok(document.querySelector('[role="dialog"]'));
    assert.equal(fake.startLoginCalls, 0);
  } finally {
    desktop.restore();
  }
});

test("Settings opens at General until a section is chosen, and then at the last one", () => {
  const first = signedInAccount().settings;
  first.setOpen(true);
  assert.equal(first.store.section, "general");
  first.setOpen(false);

  const next = signedInAccount().settings;
  next.setOpen(true);
  assert.equal(next.store.section, "general");
  next.setSection("faq");
  next.setOpen(false);
  next.setOpen(true);
  assert.equal(next.store.section, "faq");
});

const minutes = (overrides: Partial<MachineMinutes> = {}): MachineMinutes => ({
  plan: "plus", allowanceMinutes: 1000, usedMinutes: 100, leftMinutes: 900, exhausted: false,
  overageMinutes: 0, windowEnd: "2027-01-01T00:00:00Z", creditsShort: false, ...overrides,
});

test("the rail shows the tier as plain text and the menu names it once, with a trial taking priority over billing", async () => {
  await renderSignedInMenu(undefined, undefined, undefined, minutes({ plan: "lite" }));
  const credits = accountContainer!.invokeFunction(accessor => accessor.get(IAccountCredits));
  const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="打开用户菜单"]')!;
  const rail = () => trigger.querySelector(".dokod-rail-account-trigger__tier")?.textContent;
  assert.equal(rail(), "Lite");
  const info = proxy({ is_vip: true, vip_level: "lite", vip_billing_period: "month", vip_trial: false });
  await act(async () => {
    Object.assign(credits, { session: { store: proxy({ member: { data: info } }) } });
    credits.panel.ready = true;
  });
  assert.equal(rail(), "Lite");
  const { menu } = await openMenu();
  const title = () => menu.querySelector(".dokod-credits-card__plan-name")?.textContent;
  assert.equal(title(), "Lite 月付");
  assert.equal(menu.textContent?.split("Lite").length, 2);
  await act(async () => { info.vip_trial = true; });
  assert.equal(rail(), "Lite 试用");
  assert.equal(title(), "Lite 试用");
  await act(async () => { Object.assign(credits.store, { machineMinutes: minutes({ plan: "plus" }) }); });
  assert.equal(rail(), "Plus");
  assert.equal(title(), "Plus");
  await act(async () => { Object.assign(info, { vip_level: "plus", vip_billing_period: "year", vip_trial: false }); });
  assert.equal(rail(), "Plus");
  assert.equal(title(), "Plus 年付");
  await act(async () => { Object.assign(credits.store, { machineMinutes: minutes({ plan: "free" }) }); });
  assert.equal(rail(), "免费版");
  assert.equal(title(), "免费版");
  await act(async () => { Object.assign(credits.store, { machineMinutes: null }); });
  assert.equal(rail(), undefined);
  assert.equal(title(), undefined);
});

for (const [plan, exhausted, expected] of [
  ["free", false, ["升级套餐"]],
  ["free", true, ["升级套餐"]],
  ["lite", true, ["管理", "充值积分", "升级套餐"]],
  ["plus", false, ["管理"]],
  ["plus", true, ["管理", "充值积分", "升级套餐"]],
  ["ultra", true, ["管理", "充值积分"]],
] as const) {
  test(`account menu actions for ${plan}, exhausted=${exhausted}`, async () => {
    const visited: string[] = [];
    const { usageTabs } = await renderSignedInMenu(undefined, surface => visited.push(surface), undefined, minutes({
      plan, exhausted, creditsShort: exhausted && plan !== "free",
      leftMinutes: exhausted ? 0 : 900, usedMinutes: exhausted ? 1000 : 100,
    }));
    const { menu } = await openMenu();
    const card = menu.querySelector('[role="progressbar"]')!.closest('[role="group"]')!;
    const bar = card.querySelector('[role="progressbar"]');
    assert.equal(bar?.getAttribute("aria-valuenow"), exhausted ? "100" : "10");
    assert.equal(menu.querySelectorAll('[role="separator"]').length, 1);
    const usage = card.querySelector<HTMLElement>('[role="menuitem"][aria-label^="云电脑用量明细"]');
    assert.ok(usage);
    assert.ok(usage.textContent?.includes("已用机器分钟"));
    const labels = Array.from(card.querySelectorAll('[role="menuitem"]')).filter(item => item !== usage).map(item => item.textContent);
    assert.deepEqual(labels, expected);
    assert.ok(usage.textContent?.includes(exhausted ? "1,000 / 1,000" : "100 / 1,000"));
    assert.ok(usage.textContent?.includes(exhausted ? "剩余 0" : "剩余 900"));
    assert.ok(usage.textContent?.includes(plan === "free" ? "套餐时长有效期至" : "重置"));
    await act(async () => usage.click());
    assert.deepEqual(usageTabs, ["credits"]);
    assert.deepEqual(visited, ["usage"]);
  });
}

const settingsTabs = () => Array.from(document.querySelectorAll('[role="tab"][id^="settings-tab-"]'), tab => tab.id.slice("settings-tab-".length));

for (const [name, machineMinutes] of [["held", minutes()], ["not held", null]] as const) {
  test(`Settings lists preferences and FAQ for an account ${name} to its minutes`, async () => {
    const { settings } = await renderSignedInMenu(undefined, undefined, undefined, machineMinutes);
    await act(async () => settings.setOpen(true, "general"));
    assert.deepEqual(settingsTabs(), ["general", "features", "appearance", "shortcuts", "faq"]);
  });
}

test("Settings reopens at the last visible section, never at the Developer one", () => {
  const { settings } = signedInAccount();
  settings.setOpen(true, "shortcuts");
  for (const [section, reopened] of [["developer", "shortcuts"], ["features", "features"]] as const) {
    settings.setOpen(true, section);
    assert.equal(settings.store.section, section);
    settings.setOpen(false);
    settings.setOpen(true);
    assert.equal(settings.store.section, reopened);
    settings.setOpen(false);
  }
});

test("signed-in Settings remembers the features section and allows switching to Shortcuts", async () => {
  localStorage.setItem("dokod.settings.lastSection", "features");
  const { settings } = await renderSignedInMenu();
  await act(async () => settings.setOpen(true));
  assert.ok(document.getElementById("settings-panel-features"));
  assert.equal(document.getElementById("settings-tab-features")?.getAttribute("aria-selected"), "true");
  const shortcuts = document.getElementById("settings-tab-shortcuts");
  assert.ok(shortcuts);
  await act(async () => shortcuts.click());
  assert.ok(document.getElementById("settings-panel-shortcuts"));
});

const previewSwitch = () => document.querySelector('#settings-panel-developer [aria-labelledby="setting-billingPreview"]');
async function tapSettingsTitle(times: number) {
  const title = document.querySelector<HTMLElement>(".dokod-settings-nav-title");
  assert.ok(title);
  for (let i = 0; i < times; i += 1) await act(async () => title.click());
}

test("warming Settings reads the billing preview until it is known, and opening Settings always reads it", async () => {
  const { warmGeneralSettingsData } = await import("./RailSettingsButton.tsx");
  const { account, container, billingPreview, getPreviewLoadCalls } = signedInAccount();
  const scope = { account, container } as unknown as Parameters<typeof warmGeneralSettingsData>[0];
  warmGeneralSettingsData(scope, false);
  warmGeneralSettingsData(scope, false);
  assert.equal(getPreviewLoadCalls(), 2);
  billingPreview.loaded = true;
  warmGeneralSettingsData(scope, false);
  assert.equal(getPreviewLoadCalls(), 2);
  warmGeneralSettingsData(scope);
  assert.equal(getPreviewLoadCalls(), 3);
});

test("the billing preview switch is in the Developer section, unlocked by five clicks on the Settings title", async () => {
  const { settings } = await renderSignedInMenu(undefined, undefined, { offered: true, enabled: true });
  await act(async () => settings.setOpen(true, "general"));
  await tapSettingsTitle(4);
  assert.equal(document.getElementById("settings-tab-developer"), null);
  await tapSettingsTitle(1);
  assert.ok(previewSwitch());
});

for (const [label, surface] of [["云盘", "assets"], ["用量", "usage"]]) {
  test(`${label} opens its workbench surface directly from the account menu`, async () => {
    const visited: string[] = [];
    const { settings } = await renderSignedInMenu(undefined, surface => visited.push(surface));
    const { menu } = await openMenu();
    const entry = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find(item => item.textContent?.trim() === label);
    assert.ok(entry);
    await act(async () => entry.click());
    assert.deepEqual(visited, [surface]);
    assert.equal(settings.store.open, false);
  });
}

test("email sign-in finishes on the page unless an older desktop app has to sign in itself", async () => {
  const config = document.createElement("script");
  config.id = "dokod-web-config";
  config.textContent = JSON.stringify({ accountAppId: "test-app" });
  document.body.append(config);
  const { readInlinedWebConfig } = await import("../shared/webConfig.ts");
  readInlinedWebConfig();
  const { SignInModal } = await import("./sign-in/SignInModal.tsx");
  const fake = createFakeApplication({ phase: "signed-out" });
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({}, { status: 503 });
  Reflect.set(window, "dokodDesktop", {});
  try {
    await act(async () => {
      root.render(h(SignInModal, { application: fake.application, open: true, onOpenChange() {} }));
    });
    assert.equal(document.querySelector('input[type="email"]'), null);
    await act(async () => document.querySelector<HTMLButtonElement>(".dokod-signin-primary-btn")!.click());
    assert.equal(fake.startLoginCalls, 1);
    Reflect.set(window, "dokodDesktop", { pageSignIn: true });
    await act(async () => {
      root.render(h(SignInModal, { application: fake.application, open: true, onOpenChange() {} }));
    });
    assert.ok(document.querySelector('input[type="email"]'));
  } finally {
    Reflect.deleteProperty(window, "dokodDesktop");
    globalThis.fetch = nativeFetch;
  }
});
