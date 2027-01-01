import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio";
import type { AgentAccountService } from "../contract";
import type { AgentAccountState } from "../domain/models";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/computers",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLAnchorElement",
  "HTMLInputElement",
  "SVGElement",
  "Element",
  "MutationObserver",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "DOMRect",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "DocumentFragment",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (window as unknown as Record<string, unknown>)[key],
  });
}
window.matchMedia = () =>
  ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
window.open = () => null;
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  const labels = {
    "computers.management.officialAccount.openAuthPage": "打开授权页面",
    "computers.management.officialAccount.copyAuthLink": "复制链接",
    "computers.management.officialAccount.copyAndOpenAuthPage": "复制代码并打开授权页",
    "computers.management.officialAccount.computerOffline": "云电脑已离线。",
    "computers.management.officialAccount.signInPrimary": "登录官方账号",
    "common.actions.copied": "已复制",
    "common.actions.signOut": "退出登录",
    "computers.management.officialAccount.pendingBrowser": "等待浏览器完成授权…",
    "computers.management.officialAccount.cancelLogin": "取消登录",
    "computers.management.officialAccount.cancellingLogin": "取消中…",
    "computers.management.officialAccount.pendingVerifying": "正在确认登录结果…",
    "computers.management.officialAccount.pendingSubmittingCode": "正在提交授权码…",
  };
  export function t(key) { return labels[key] ?? key; }
  export function useDokodI18n() { return { t, locale: "zh-CN" }; }
  export function ensureI18nNamespaces() { return Promise.resolve(); }
`)}`;
const SOUND_STUB_URL =
  "data:text/javascript,export function parseUiSoundAttribute(){return null;} export function playUiSound(){}";
const QUICK_TOOLTIP_STUB_URL =
  "data:text/javascript,export function QuickTooltip({ children }){ return children; }";
const USAGE_LIMITS_STUB_URL =
  "data:text/javascript,export function AgentUsageLimits(props){ return globalThis.__TEST_REACT__.createElement('div', { 'data-usage-limits-stub': 'true', 'data-layout': props.layout ?? 'well' }); }";
const CONFIRM_POPOVER_STUB_URL =
  "data:text/javascript,export function ConfirmPopover({ anchor }){ return anchor; }";
const LOGIN_TERMINAL_STUB_URL =
  "data:text/javascript,export function AgentLoginTerminal(){ return globalThis.__TEST_REACT__.createElement('div', { 'data-login-terminal-stub': 'true' }); }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "#sound" || specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/QuickTooltip")) {
      return { url: QUICK_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/AgentUsageLimits")) {
      return { url: USAGE_LIMITS_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/ConfirmPopover")) {
      return { url: CONFIRM_POPOVER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/AgentLoginTerminal")) {
      return { url: LOGIN_TERMINAL_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith(".css")) {
      return { url: "data:text/javascript,export default {};", shortCircuit: true };
    }
    if (specifier.startsWith("#")) {
      const uiRoot = new URL("../../../../../../packages/ui-system/src/", import.meta.url);
      const basePath = fileURLToPath(new URL(specifier.slice(1), uiRoot));
      for (const candidate of [
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}/index.ts`,
        `${basePath}/index.tsx`,
      ]) {
        if (existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if (specifier.startsWith("@dokod/ui-system/")) {
      const sub = specifier.slice("@dokod/ui-system/".length);
      const uiRoot = new URL("../../../../../../packages/ui-system/src/", import.meta.url);
      const basePath = fileURLToPath(new URL(sub, uiRoot));
      for (const candidate of [
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}/index.ts`,
        `${basePath}/index.tsx`,
      ]) {
        if (existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
      const basePath = fileURLToPath(new URL(specifier, context.parentURL));
      for (const candidate of [
        basePath,
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}/index.ts`,
        `${basePath}/index.tsx`,
      ]) {
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file://") && (url.endsWith(".tsx") || url.endsWith(".ts"))) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const transformed = esbuild.transformSync(source, {
        loader: filename.endsWith(".tsx") ? "tsx" : "ts",
        jsx: "automatic",
        format: "esm",
        target: "es2022",
        sourcefile: filename,
      });
      return {
        format: "module",
        shortCircuit: true,
        source: transformed.code,
      };
    }
    return nextLoad(url, context);
  },
});

const React = await import("react");
(globalThis as Record<string, unknown>).__TEST_REACT__ = React;
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { AgentOfficialAccount } = await import("./AgentOfficialAccount.tsx");
const {
  startOfficialLoginWithAutoOpen,
} = await import("../../../shared/openAuthUrl.ts");

function createAccountService(
  patch: Partial<AgentAccountState>,
  overrides?: Partial<Pick<AgentAccountService, "startLogin" | "startDefaultLogin" | "isLocal">>,
): AgentAccountService {
  const store = proxy<AgentAccountState>({
    status: "signed_out",
    accountLabel: "",
    plan: "",
    loginMethods: [{ id: "external", kind: "browser" }],
    unsupported: false,
    login: null,
    refreshing: false,
    busy: "",
    error: "",
    mutationError: null,
    agentBusy: null,
    usageLimits: null,
    usageLimitsError: "",
    usageLimitsRefreshing: false,
    usageLimitsNeedsWake: false,
    ...patch,
  });
  return {
    store,
    terminal: {} as AgentAccountService["terminal"],
    refresh: async () => true,
    refreshUsageLimits: async () => true,
    startLogin: async () => true,
    submitCode: async () => true,
    cancelLogin: async () => true,
    logout: async () => true,
    interrupt: async () => true,
    dismissAgentBusy: () => {},
    ...overrides,
  };
}

describe("Official account status and recovery", () => {
  it("distinguishes unknown from signed out even with a sign-in button", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const service = createAccountService({ status: "unknown" });
    const render = async (online: boolean, layout: "card" | "panel" = "card") => act(async () => {
      root.render(React.createElement(AgentOfficialAccount, {
        service, agentKey: "antigravity", label: "Antigravity", online, layout,
      }));
    });
    try {
      await render(false);
      assert.match(container.textContent!, /offlineUnknown/);
      await render(true);
      assert.ok(container.querySelector("button"));
      assert.match(container.querySelector('[role="status"]')!.textContent!, /statusUnknown/);
      await render(true, "panel");
      assert.match(container.querySelector('[role="status"]')!.textContent!, /statusUnknown/);
      assert.doesNotMatch(container.textContent!, /signedOutTitle/);
      await act(async () => { service.store.status = "signed_out"; });
      assert.equal(container.querySelector(".dokod-source-empty-box__title"), null);
      assert.doesNotMatch(container.textContent!, /signedOutTitle/);
      await render(true);
      assert.match(container.querySelector('[role="status"]')!.textContent!, /statusSignedOut/);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("shows a failed login as reported for every Agent, without guessing at the subscription", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const failure = { kind: "login", code: "UNAVAILABLE", message: "Service unavailable" } as const;
    const render = async (agentKey: string, patch: Partial<AgentAccountState>) => {
      const service = createAccountService({ status: "signed_out", ...patch });
      await act(async () => {
        root.render(React.createElement(AgentOfficialAccount, {
          service, agentKey, label: "Custom name", online: true,
        }));
      });
    };
    try {
      for (const agentKey of ["antigravity", "codex"]) {
        await render(agentKey, { mutationError: failure });
        assert.equal(container.querySelector('[role="alert"]')?.textContent, failure.message);
        assert.doesNotMatch(container.innerHTML, /subscription/i);
        await render(agentKey, {
          login: {
            id: "login", methodId: "external", methodKind: "authorization_code",
            state: "failed", phase: "", verificationUri: "", userCode: "", expiresAt: "",
          },
        });
        assert.match(container.textContent!, /finishedFailed/);
        assert.doesNotMatch(container.innerHTML, /subscription/i);
        await render(agentKey, {
          login: {
            id: "login", methodId: "external", methodKind: "authorization_url",
            state: "failed", phase: "", verificationUri: "", userCode: "", expiresAt: "",
            errorCode: "authorization_denied",
          },
        });
        assert.match(container.textContent!, /finishedFailedDenied/);
        await render(agentKey, {
          login: {
            id: "login", methodId: "external", methodKind: "authorization_url",
            state: "failed", phase: "", verificationUri: "", userCode: "", expiresAt: "",
            errorCode: "unknown_future_code",
          },
        });
        assert.match(container.textContent!, /finishedFailed$/);
      }
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("never claims a successful sign-in beside an account the directory does not show", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      for (const status of ["signed_out", "unknown"] as const) {
        for (const layout of ["card", "panel"] as const) {
          const service = createAccountService({
            status, error: "offline",
            login: {
              id: "login", methodId: "external", methodKind: "authorization_url",
              state: "succeeded", phase: "", verificationUri: "", userCode: "", expiresAt: "",
            },
          });
          await act(async () => {
            root.render(React.createElement(AgentOfficialAccount, {
              service, agentKey: "codex", label: "Codex", online: true, layout,
            }));
          });
          assert.doesNotMatch(container.textContent!, /finishedSucceeded|signedInBadge/, `${status} ${layout}`);
          assert.equal(container.querySelector('[role="alert"]')?.textContent, "offline");
          await act(async () => { service.store.status = "signed_in"; });
          assert.match(container.textContent!, /signedInBadge/, `${status} ${layout}`);
        }
      }
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("replaces every sign-in step, including the terminal, once the sign-in succeeded", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      for (const methodKind of ["terminal", "authorization_url", "device_code"] as const) {
        const login = {
          id: "login", methodId: "external", methodKind, state: "pending", phase: "waiting_authorization",
          verificationUri: methodKind === "terminal" ? "" : "https://auth.example.test/start",
          userCode: methodKind === "device_code" ? "ABCD" : "", expiresAt: "",
        } as const;
        const service = createAccountService({ login });
        await act(async () => {
          root.render(React.createElement(AgentOfficialAccount, {
            service, agentKey: "claude-code", label: "Claude Code", online: true,
          }));
        });
        const step = '[data-login-terminal-stub], a[href="https://auth.example.test/start"], code';
        assert.equal(container.querySelectorAll(step).length > 0, true, methodKind);
        await act(async () => { service.store.login = { ...login, phase: "reporting" }; });
        assert.equal(container.querySelectorAll(step).length, 0, methodKind);
        assert.match(container.textContent!, /正在确认登录结果/);
      }
    } finally {
      await act(async () => root.unmount());
    }
  });
});

describe("AgentOfficialAccount active login panel", () => {

  it("does not auto-start login on panel entry and provides explicit cancel controls during starting and pending login", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let startCalls = 0;
    let cancelCalls = 0;
    const service = createAccountService(
      { status: "signed_out", login: null },
      {
        startDefaultLogin: async () => {
          startCalls += 1;
        },
      },
    );
    service.cancelLogin = async () => {
      cancelCalls += 1;
    };

    try {
      // Viewing the signed-out panel does not start OAuth automatically.
      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service,
            agentKey: "antigravity",
            label: "Antigravity",
            online: true,
            layout: "panel",
            active: true,
            usageLimitsResetKey: 1,
          }),
        );
      });
      assert.equal(startCalls, 0);

      // While startLogin is in flight, user can explicitly cancel it and sees disabled cancelling feedback.
      await act(async () => {
        service.store.busy = "login";
      });
      const cancelStartingBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.trim() === "取消登录",
      );
      assert.ok(cancelStartingBtn);
      assert.equal(cancelStartingBtn.disabled, false);
      await act(async () => {
        cancelStartingBtn.click();
      });
      assert.equal(cancelCalls, 1);

      await act(async () => {
        service.store.cancelPendingStart = true;
      });
      const cancellingStartingBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.trim() === "取消中…",
      );
      assert.ok(cancellingStartingBtn);
      assert.equal(cancellingStartingBtn.disabled, true);

      // While a login attempt is pending, user can explicitly cancel it.
      await act(async () => {
        service.store.busy = "";
        service.store.cancelPendingStart = false;
        service.store.login = {
          id: "login-cancel-1",
          state: "pending",
          phase: "waiting_browser",
          methodKind: "browser",
          verificationUri: "https://auth.example.test/start",
          userCode: "",
        };
      });
      const cancelPendingBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.trim() === "取消登录",
      );
      assert.ok(cancelPendingBtn);
      await act(async () => {
        cancelPendingBtn.click();
      });
      assert.equal(cancelCalls, 2);

      // Reporting phase hides the cancel button because native sign-in already completed.
      await act(async () => {
        service.store.login = {
          id: "login-cancel-1",
          state: "pending",
          phase: "reporting",
          methodKind: "browser",
          verificationUri: "",
          userCode: "",
        };
      });
      const reportingCancelBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.trim() === "取消登录" || btn.textContent?.trim() === "取消中…",
      );
      assert.equal(reportingCancelBtn, undefined);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("consumes offlineLoginRequestToken once, starts login directly without wake confirmation when offline, and preserves authorization code across active toggles", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const handledTokens: number[] = [];
    const startedMethods: string[] = [];

    const offlineService = createAccountService(
      {
        status: "signed_out",
        accountLabel: "",
        plan: "",
        loginMethods: [{ id: "external", kind: "browser" }],
        login: null,
      },
      {
        startLogin: async (methodId) => {
          startedMethods.push(methodId);
          return true;
        },
      },
    );

    try {
      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service: offlineService,
            agentKey: "codex",
            label: "Codex",
            online: false,
            layout: "panel",
            active: true,
            offlineLoginRequestToken: 7,
            onOfflineLoginHandled: (token) => handledTokens.push(token),
          }),
        );
      });

      assert.deepEqual(handledTokens, [7]);
      assert.deepEqual(startedMethods, ["external"]);
      const signInBtn = container.querySelector<HTMLButtonElement>(
        '.dokod-source-empty-box button[data-variant="default"]',
      );
      assert.equal(signInBtn?.disabled, false);

      // Direct sign-in button click while offline also starts login immediately without wake confirmation.
      await act(async () => {
        signInBtn?.click();
      });
      assert.deepEqual(startedMethods, ["external", "external"]);

      // Switching away and back does NOT replay the consumed token.
      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service: offlineService,
            agentKey: "codex",
            label: "Codex",
            online: false,
            layout: "panel",
            active: false,
            offlineLoginRequestToken: 7,
            onOfflineLoginHandled: (token) => handledTokens.push(token),
          }),
        );
      });

      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service: offlineService,
            agentKey: "codex",
            label: "Codex",
            online: false,
            layout: "panel",
            active: true,
            offlineLoginRequestToken: 7,
            onOfflineLoginHandled: (token) => handledTokens.push(token),
          }),
        );
      });
      assert.deepEqual(handledTokens, [7]);
      assert.deepEqual(startedMethods, ["external", "external"]);
      assert.equal(signInBtn?.disabled, false);

      // Pending login code draft stays intact when toggling active false -> true.
      await act(async () => {
        offlineService.store.login = {
          id: "login-keepalive",
          state: "pending",
          phase: "waiting_code",
          methodKind: "browser",
          verificationUri: "https://auth.example.test/code",
          userCode: "WXYZ-9999",
        };
      });
      const codeInput = container.querySelector<HTMLInputElement>("input");
      assert.ok(codeInput);
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      await act(async () => {
        setter?.call(codeInput, "oauth-code-12345");
        codeInput.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      assert.equal(codeInput.value, "oauth-code-12345");

      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service: offlineService,
            agentKey: "codex",
            label: "Codex",
            online: false,
            layout: "panel",
            active: false,
            offlineLoginRequestToken: 7,
          }),
        );
      });
      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service: offlineService,
            agentKey: "codex",
            label: "Codex",
            online: false,
            layout: "panel",
            active: true,
            offlineLoginRequestToken: 7,
          }),
        );
      });
      assert.equal(container.querySelector<HTMLInputElement>("input")?.value, "oauth-code-12345");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("auto-opens safe verificationUri in web and desktop shell, copies link, suppresses stale offline note, and omits dokod-pop-check on sign-out", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const originalOpen = window.open;
    const originalClipboard = navigator.clipboard;
    const openedCalls: Array<{ url: string; target?: string; features?: string }> = [];
    const replacedUrls: string[] = [];
    let closedCount = 0;
    const copiedTexts: string[] = [];
    let resolveDirectorySync: (() => void) | null = null;
    let signedInCalls = 0;

    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            copiedTexts.push(text);
          },
        },
      });
      window.open = ((url: string, target?: string, features?: string) => {
        openedCalls.push({ url, target, features });
        return {
          opener: window,
          closed: false,
          location: { replace: (next: string) => replacedUrls.push(next) },
          close() {
            this.closed = true;
            closedCount += 1;
          },
        } as unknown as Window;
      }) as typeof window.open;

      const service = createAccountService(
        { status: "signed_out", loginMethods: [{ id: "external", kind: "browser" }] },
        {
          startLogin: async () => {
            service.store.login = {
              id: "login-auto-web",
              state: "pending",
              phase: "waiting_browser",
              methodKind: "browser",
              verificationUri: "https://auth.example.test/oauth?s=1",
              userCode: "",
            };
            await new Promise<void>((resolve) => {
              resolveDirectorySync = resolve;
            });
          },
        },
      );

      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service,
            agentKey: "antigravity",
            label: "Antigravity",
            online: true,
            layout: "panel",
            onSignedIn: () => {
              signedInCalls += 1;
            },
          }),
        );
      });
      const signInBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("登录官方账号"),
      );
      assert.ok(signInBtn);
      await act(async () => {
        signInBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Synchronously reserved about:blank and navigated as soon as verificationUri arrived.
      assert.deepEqual(openedCalls, [{ url: "about:blank", target: "_blank", features: undefined }]);
      assert.deepEqual(replacedUrls, ["https://auth.example.test/oauth?s=1"]);
      assert.equal(closedCount, 0);
      assert.equal(container.querySelector(".dokod-login-stepper"), null);

      // Stale offline flag while startLogin directory sync is still pending stays suppressed.
      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service,
            agentKey: "antigravity",
            label: "Antigravity",
            online: false,
            layout: "panel",
          }),
        );
      });
      assert.equal(container.textContent?.includes("云电脑已离线。"), false);

      // Copy link icon button copies verificationUri and flips aria-label to 已复制.
      const copyBtn = container.querySelector<HTMLButtonElement>('button[aria-label="复制链接"]');
      assert.ok(copyBtn);
      await act(async () => {
        copyBtn.click();
        await Promise.resolve();
      });
      assert.deepEqual(copiedTexts, ["https://auth.example.test/oauth?s=1"]);
      assert.equal(copyBtn.getAttribute("aria-label"), "已复制");

      // Once startLogin finishes and host is still offline, offline notice appears.
      await act(async () => {
        resolveDirectorySync?.();
        await Promise.resolve();
      });
      assert.equal(container.textContent?.includes("云电脑已离线。"), true);

      // Completing sign-in calls onSignedIn and does NOT put dokod-pop-check on 退出登录.
      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service,
            agentKey: "antigravity",
            label: "Antigravity",
            online: true,
            layout: "panel",
            onSignedIn: () => {
              signedInCalls += 1;
            },
          }),
        );
        service.store.login = null;
        service.store.status = "signed_in";
        service.store.accountLabel = "user@example.com";
      });
      assert.equal(signedInCalls, 1);
      const signOutBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.trim() === "退出登录",
      );
      assert.ok(signOutBtn);
      assert.equal(signOutBtn.className.includes("dokod-pop-check"), false);

      // Desktop shell skips about:blank and opens verificationUri directly with noopener,noreferrer.
      openedCalls.length = 0;
      (window as unknown as { dokodDesktop?: unknown }).dokodDesktop = {};
      window.open = ((url: string, target?: string, features?: string) => {
        openedCalls.push({ url, target, features });
        return null;
      }) as typeof window.open;
      const desktopService = createAccountService(
        { status: "signed_out", loginMethods: [{ id: "external", kind: "browser" }] },
        {
          startLogin: async () => {
            desktopService.store.login = {
              id: "login-auto-desktop",
              state: "pending",
              phase: "waiting_browser",
              methodKind: "browser",
              verificationUri: "https://auth.example.test/desktop",
              userCode: "",
            };
          },
        },
      );
      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service: desktopService,
            agentKey: "antigravity",
            label: "Antigravity",
            online: true,
            layout: "panel",
          }),
        );
      });
      const desktopBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("登录官方账号"),
      );
      assert.ok(desktopBtn);
      await act(async () => {
        desktopBtn.click();
        await Promise.resolve();
      });
      assert.deepEqual(openedCalls, [
        { url: "https://auth.example.test/desktop", target: "_blank", features: "noopener,noreferrer" },
      ]);

      // Unsafe verificationUri cancels the reserved web tab and is not rendered as a link.
      delete (window as unknown as { dokodDesktop?: unknown }).dokodDesktop;
      openedCalls.length = 0;
      closedCount = 0;
      window.open = ((url: string) => {
        openedCalls.push({ url });
        return {
          opener: window,
          closed: false,
          location: { replace: () => assert.fail("must not navigate to unsafe URI") },
          close() {
            this.closed = true;
            closedCount += 1;
          },
        } as unknown as Window;
      }) as typeof window.open;
      const unsafeService = createAccountService(
        { status: "signed_out", loginMethods: [{ id: "external", kind: "browser" }] },
        {
          startLogin: async () => {
            unsafeService.store.login = {
              id: "login-unsafe",
              state: "pending",
              phase: "waiting_browser",
              methodKind: "browser",
              verificationUri: "javascript:alert(1)",
              userCode: "",
            };
          },
        },
      );
      await act(async () => {
        root.render(
          React.createElement(AgentOfficialAccount, {
            service: unsafeService,
            agentKey: "antigravity",
            label: "Antigravity",
            online: true,
            layout: "panel",
          }),
        );
      });
      const unsafeBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("登录官方账号"),
      );
      assert.ok(unsafeBtn);
      await act(async () => {
        unsafeBtn.click();
        await Promise.resolve();
      });
      assert.equal(closedCount, 1);
      assert.equal(container.querySelector('a[href^="javascript:"]'), null);

      // Guard store.busy: never reserve a blank tab or call startLogin while busy.
      openedCalls.length = 0;
      let busyStartCalls = 0;
      const busyService = createAccountService(
        { status: "signed_out", busy: "login", loginMethods: [{ id: "external", kind: "browser" }] },
        {
          startLogin: async () => {
            busyStartCalls += 1;
          },
        },
      );
      await startOfficialLoginWithAutoOpen(busyService, { mode: "method", methodId: "external" });
      assert.equal(openedCalls.length, 0);
      assert.equal(busyStartCalls, 0);

      // Default mode with online: false calls startLogin(methodId) (waking the computer) and auto-opens verificationUri.
      const offlineNavigated: string[] = [];
      window.open = ((url: string) => {
        openedCalls.push({ url });
        return {
          opener: window,
          closed: false,
          location: {
            replace(nextUrl: string) {
              offlineNavigated.push(nextUrl);
            },
          },
          close() {
            this.closed = true;
          },
        } as unknown as Window;
      }) as typeof window.open;
      const offlineDefaultMethods: string[] = [];
      const offlineAutoService = createAccountService(
        { status: "signed_out", loginMethods: [{ id: "oauth", kind: "browser" }] },
        {
          startDefaultLogin: async () => {
            assert.fail("must not call online-gated startDefaultLogin when online is false");
          },
          startLogin: async (methodId) => {
            offlineDefaultMethods.push(methodId);
            offlineAutoService.store.login = {
              id: "login-offline-wake",
              state: "pending",
              phase: "waiting_browser",
              methodKind: "browser",
              verificationUri: "https://auth.example.test/offline-wake",
              userCode: "",
            };
            return true;
          },
        },
      );
      await startOfficialLoginWithAutoOpen(offlineAutoService, { mode: "default", online: false });
      assert.deepEqual(offlineDefaultMethods, ["oauth"]);
      assert.deepEqual(offlineNavigated, ["https://auth.example.test/offline-wake"]);
    } finally {
      delete (window as unknown as { dokodDesktop?: unknown }).dokodDesktop;
      window.open = originalOpen;
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: originalClipboard });
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

});
