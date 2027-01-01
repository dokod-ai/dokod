import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import { DokodServerError, type ProactiveSuggestionsSettings, type SaveProactiveSuggestionsInput } from "@dokod/sdk";
import type { ProactiveSuggestionsPort } from "../application/proactive-suggestions-service";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/assistant",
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
  "NodeFilter",
  "HTMLInputElement",
  "HTMLFormElement",
  "PointerEvent",
  "ResizeObserver",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value:
      (window as unknown as Record<string, unknown>)[key] ??
      class ResizeObserverStub {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
  });
}
window.HTMLElement.prototype.scrollIntoView = () => {};
window.matchMedia = () =>
  ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL = `data:text/javascript,
export function t(key){ return key; }
export function useDokodI18n(){ return { t, locale: "en-US" }; }`;
const DI_STUB_URL = `data:text/javascript,
export function createDecorator(id){ return id; }
export function useService(id){ return globalThis.__testServices?.get(id); }`;
const SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){} export function parseUiSoundAttribute(){return null;}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(m){ globalThis.__toasts?.push(['error', m]); }, success(m){ globalThis.__toasts?.push(['success', m]); }, info(){} };";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound" || specifier === "#sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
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
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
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
      if (parsed.pathname.endsWith(".css") || parsed.pathname.endsWith(".svg")) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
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

const React = requireFromWorkbench("react") as typeof import("react");
const { act } = React;
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const { IAssistantProactiveSuggestions, IAssistantTimeZone } = await import("../contract.ts");
const { DEFAULT_PROACTIVE_SETTINGS, toProactiveSaveInput } = await import("../domain/proactiveSuggestions.ts");
const { AssistantProactiveSuggestionsService } = await import("../application/proactive-suggestions-service.ts");
const { ProactiveSuggestionsSettingsSection, ProactiveSuggestionsSettingsView } = await import(
  "./ProactiveSuggestionsSettingsSection.tsx"
);

function sampleSettings(
  overrides: Partial<ProactiveSuggestionsSettings> = {},
): ProactiveSuggestionsSettings {
  return {
    ...DEFAULT_PROACTIVE_SETTINGS,
    enabled: true,
    frequencyPreset: "daily",
    hour: 9,
    minute: 0,
    weekday: 1,
    timezone: "Asia/Shanghai",
    deliverWeb: true,
    nextRunAt: "2026-12-24T01:00:00Z",
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("ProactiveSuggestionsSettingsSection", () => {
  it("awaits in-flight timezone save and refreshes already-loaded settings on remount", async () => {
    const events: string[] = [];
    let currentSettings = sampleSettings({
      timezone: "America/Los_Angeles",
      nextRunAt: "2026-12-24T17:00:00Z",
    });
    const api: ProactiveSuggestionsPort = {
      async proactiveSuggestions() {
        events.push("fetch:" + currentSettings.timezone);
        return currentSettings;
      },
      async saveProactiveSuggestions() {
        return currentSettings;
      },
      async runProactiveSuggestionsNow() {},
    };
    const proactiveService = new AssistantProactiveSuggestionsService(api);
    await proactiveService.refresh();
    assert.equal(proactiveService.store.loaded, true);
    assert.equal(proactiveService.store.settings.timezone, "America/Los_Angeles");

    let releaseTimeZone!: () => void;
    const readyPromise = new Promise<void>((resolve) => {
      releaseTimeZone = () => {
        events.push("tz-ready");
        currentSettings = sampleSettings({
          timezone: "Asia/Shanghai",
          nextRunAt: "2026-12-24T01:00:00Z",
        });
        resolve();
      };
    });
    const timeZoneService = {
      store: proxy({
        settings: {
          browserTimeZone: "America/Los_Angeles",
          overrideTimeZone: "Asia/Shanghai",
          effectiveTimeZone: "Asia/Shanghai",
        },
        busy: true,
        error: null,
      }),
      ready() {
        events.push("tz-wait");
        return readyPromise;
      },
    };

    const services = new Map<unknown, unknown>([
      [IAssistantProactiveSuggestions, proactiveService],
      [IAssistantTimeZone, timeZoneService],
    ]);
    (globalThis as unknown as Record<string, unknown>).__testServices = services;
    (globalThis as unknown as Record<string, unknown>).__toasts = [];

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(ProactiveSuggestionsSettingsSection));
        await flushMicrotasks();
      });

      // Must wait for in-flight timezone update before re-fetching proactive settings.
      assert.deepEqual(events, ["fetch:America/Los_Angeles", "tz-wait"]);

      await act(async () => {
        releaseTimeZone();
        await flushMicrotasks();
        await flushMicrotasks();
      });

      assert.deepEqual(events, [
        "fetch:America/Los_Angeles",
        "tz-wait",
        "tz-ready",
        "fetch:Asia/Shanghai",
      ]);
      assert.equal(proactiveService.store.settings.timezone, "Asia/Shanghai");
      assert.equal(proactiveService.store.settings.nextRunAt, "2026-12-24T01:00:00Z");
      assert.match(container.textContent ?? "", /China Standard Time/);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      proactiveService.dispose();
    }
  });

  it("formats nextRunAt in settings.timezone regardless of browser timezone", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      // 2026-12-24T01:00:00Z is 09:00 AM in Asia/Shanghai (UTC+8) and 01:00 AM in UTC.
      const shanghai = sampleSettings({
        timezone: "Asia/Shanghai",
        nextRunAt: "2026-12-24T01:00:00Z",
      });
      const expectedShanghai = new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Shanghai",
      }).format(new Date("2026-12-24T01:00:00Z"));

      await act(async () => {
        root.render(
          React.createElement(ProactiveSuggestionsSettingsView, {
            loaded: true,
            loading: false,
            saving: false,
            runningNow: false,
            error: "",
            settings: shanghai,
            onRefresh() {},
            onToggle: async () => undefined,
            onSave: async () => true,
            onRunNow: async () => true,
          }),
        );
      });
      assert.ok(
        (container.textContent ?? "").includes(expectedShanghai),
        `expected rendered text to include ${expectedShanghai}, got: ${container.textContent}`,
      );

      // 2026-12-24T17:00:00Z is 09:00 AM in America/Los_Angeles (UTC-8), not 05:00 PM UTC.
      const losAngeles = sampleSettings({
        timezone: "America/Los_Angeles",
        nextRunAt: "2026-12-24T17:00:00Z",
      });
      const expectedLA = new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "America/Los_Angeles",
      }).format(new Date("2026-12-24T17:00:00Z"));

      await act(async () => {
        root.render(
          React.createElement(ProactiveSuggestionsSettingsView, {
            loaded: true,
            loading: false,
            saving: false,
            runningNow: false,
            error: "",
            settings: losAngeles,
            onRefresh() {},
            onToggle: async () => undefined,
            onSave: async () => true,
            onRunNow: async () => true,
          }),
        );
      });
      assert.ok(
        (container.textContent ?? "").includes(expectedLA),
        `expected rendered text to include ${expectedLA}, got: ${container.textContent}`,
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("shows whether the schedule is in effect and whether the last review could run", async () => {
    const savedInputs: SaveProactiveSuggestionsInput[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const find = <T extends Element>(testId: string) => container.querySelector<T>(`[data-testid="${testId}"]`);
    const show = (overrides: Partial<ProactiveSuggestionsSettings>) =>
      act(async () => {
        root.render(
          React.createElement(ProactiveSuggestionsSettingsView, {
            loaded: true,
            loading: false,
            saving: false,
            runningNow: false,
            error: "",
            settings: sampleSettings(overrides),
            onRefresh() {},
            onToggle: async () => undefined,
            onSave: async (input) => {
              savedInputs.push(input);
              return true;
            },
            onRunNow: async () => true,
          }),
        );
      });
    const shown = () => ({
      stalled: find("proactive-schedule-stalled") !== null,
      failed: find("proactive-last-run-failed") !== null,
      nextRun: (container.textContent ?? "").includes("assistant.proactive.nextRunLabel"),
      canSave: find<HTMLButtonElement>("proactive-save-btn")?.disabled === false,
    });

    try {
      await show({});
      assert.deepEqual(shown(), { stalled: false, failed: false, nextRun: true, canSave: false });

      await show({ lastFailure: "model_source" });
      assert.deepEqual(shown(), { stalled: false, failed: true, nextRun: true, canSave: false });

      await show({ enabled: false, nextRunAt: "", lastFailure: "model_source" });
      assert.deepEqual(shown(), { stalled: false, failed: false, nextRun: false, canSave: false });

      await show({ scheduleStalled: true });
      assert.deepEqual(shown(), { stalled: true, failed: false, nextRun: false, canSave: true });

      await act(async () => {
        find<HTMLButtonElement>("proactive-save-again-btn")?.click();
        await flushMicrotasks();
      });
      assert.deepEqual(savedInputs, [toProactiveSaveInput(sampleSettings())]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("shows actionable error toast when RunNow or Save fails with a domain error code", async () => {
    let refusal = "";
    const api: ProactiveSuggestionsPort = {
      async proactiveSuggestions() {
        return sampleSettings({ enabled: true });
      },
      async saveProactiveSuggestions() {
        throw new DokodServerError("Computer not found", 200, "EXECUTION_PROFILE_COMPUTER_NOT_FOUND", false);
      },
      async runProactiveSuggestionsNow() {
        throw new DokodServerError("Refused", 200, refusal, false);
      },
    };
    const proactiveService = new AssistantProactiveSuggestionsService(api);
    await proactiveService.refresh();
    const timeZoneService = {
      store: proxy({
        settings: {
          browserTimeZone: "Asia/Shanghai",
          overrideTimeZone: "",
          effectiveTimeZone: "Asia/Shanghai",
        },
        busy: false,
        error: null,
      }),
      ready: async () => undefined,
    };
    const toasts: Array<[string, string]> = [];
    (globalThis as unknown as Record<string, unknown>).__toasts = toasts;
    (globalThis as unknown as Record<string, unknown>).__testServices = new Map<unknown, unknown>([
      [IAssistantProactiveSuggestions, proactiveService],
      [IAssistantTimeZone, timeZoneService],
    ]);

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(ProactiveSuggestionsSettingsSection));
        await flushMicrotasks();
      });

      const runNowBtn = container.querySelector<HTMLButtonElement>('[data-testid="proactive-run-now-btn"]');
      assert.ok(runNowBtn, "expected run now button");
      for (const [code, message] of [
        ["PROACTIVE_SUGGESTIONS_NOT_ENABLED", "errors.PROACTIVE_SUGGESTIONS_NOT_ENABLED"],
        ["PROACTIVE_REVIEW_RUNNING", "errors.PROACTIVE_REVIEW_RUNNING"],
        ["ASSISTANT_NOT_READY", "errors.ASSISTANT_NOT_READY"],
        ["UNAVAILABLE", "runNowFailed"],
      ] as const) {
        refusal = code;
        await act(async () => {
          runNowBtn.click();
          await flushMicrotasks();
        });
        assert.deepEqual(toasts.at(-1), ["error", `assistant.proactive.${message}`]);
      }

      const toggle = container.querySelector<HTMLButtonElement>('[data-testid="proactive-enabled-switch"]');
      assert.ok(toggle, "expected enabled switch");
      await act(async () => {
        toggle.click();
        await flushMicrotasks();
      });
      assert.deepEqual(toasts.at(-1), ["error", "assistant.proactive.errors.EXECUTION_PROFILE_COMPUTER_NOT_FOUND"]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      proactiveService.dispose();
    }
  });

});
