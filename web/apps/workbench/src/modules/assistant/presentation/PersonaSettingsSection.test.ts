import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AssistantPersonasState } from "@dokod/sdk";
import type { AssistantPersonasPort, SaveCustomPersonaInput } from "../ports/personas";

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
  "HTMLTextAreaElement",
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
export function t(key, params){ return globalThis.__testTranslate?.(key, params) ?? key; }
export function useDokodI18n(){ return { t, locale: globalThis.__testLocale ?? (document.documentElement.lang || "zh-CN") }; }`;
const DI_STUB_URL = `data:text/javascript,
export function createDecorator(id){ return id; }
export function useService(){ return globalThis.__testPersonasService; }`;
const SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){} export function parseUiSoundAttribute(){return null;}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(m){ globalThis.__toasts?.push(['error', m]); }, success(m){ globalThis.__toasts?.push(['success', m]); }, info(){} };";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/meta.json")) {
      return { ...nextResolve(specifier, context), importAttributes: { type: "json" } };
    }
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
const { AssistantPersonasService } = await import("../application/personas-service.ts");
const { PersonaSettingsDisclosure, PersonaSettingsSection } = await import("./PersonaSettingsSection.tsx");
const { personaExamplePrompt, personaExampleReply } = await import("../domain/personaExamples.ts");
const requirePersona = createRequire(new URL("../../../../../../../prompts/persona/", import.meta.url));
const official = ["balanced", "concise", "candid", "explanatory", "warm", "playful"].map((key) =>
  requirePersona(`./${key}/meta.json`) as {
    id: string;
    locales: Record<string, { name: string; description: string }>;
  },
);
const { enAssistantSettings } = await import("../../../i18n/locales/en.assistantSettings.ts");

function samplePersonas(overrides: Partial<AssistantPersonasState> = {}): AssistantPersonasState {
  return {
    activePersonaId: "preset:balanced",
    presets: [
      {
        id: "preset:balanced",
        name: "Balanced",
        description: "Clear default style.",
        prompt: "Be helpful, clear, and balanced.",
      },
      {
        id: "preset:concise",
        name: "Concise",
        description: "Short conclusions first.",
        prompt: "Keep answers brief and tight.",
      },
      {
        id: "preset:candid",
        name: "Candid",
        description: "Direct peer feedback.",
        prompt: "Challenge weak assumptions directly.",
      },
      {
        id: "preset:explanatory",
        name: "Explanatory",
        description: "Walk through reasoning.",
        prompt: "Break down concepts step by step.",
      },
    ],
    customPersonas: [],
    ...overrides,
  };
}

function createHarness(initial = samplePersonas()) {
  let current: AssistantPersonasState = structuredClone(initial);
  const selectedIds: string[] = [];
  const savedInputs: SaveCustomPersonaInput[] = [];
  const deletedIds: string[] = [];
  let nextCustomId = 1;
  let selectFailures = 0;
  let failureGate: Promise<void> | undefined;

  const api: AssistantPersonasPort = {
    async get() {
      return structuredClone(current);
    },
    async select(personaId) {
      selectedIds.push(personaId);
      if (selectFailures > 0) {
        selectFailures--;
        await failureGate;
        throw new Error("refused");
      }
      current = { ...current, activePersonaId: personaId };
      return structuredClone(current);
    },
    async saveCustom(input) {
      savedInputs.push(input);
      if (input.id) {
        current = {
          ...current,
          customPersonas: current.customPersonas.map((item) =>
            item.id === input.id
              ? {
                  ...item,
                  name: input.name,
                  prompt: input.prompt,
                  updatedAt: "2026-12-22T09:00:00Z",
                }
              : item,
          ),
        };
      } else {
        const id = `custom:c-${nextCustomId++}`;
        current = {
          ...current,
          customPersonas: [
            ...current.customPersonas,
            {
              id,
              name: input.name,
              prompt: input.prompt,
              updatedAt: "2026-12-22T09:00:00Z",
            },
          ],
        };
      }
      return structuredClone(current);
    },
    async deleteCustom(personaId) {
      deletedIds.push(personaId);
      current = {
        ...current,
        activePersonaId:
          current.activePersonaId === personaId ? "preset:balanced" : current.activePersonaId,
        customPersonas: current.customPersonas.filter((item) => item.id !== personaId),
      };
      return structuredClone(current);
    },
  };

  const service = new AssistantPersonasService(api);
  (globalThis as Record<string, unknown>).__testPersonasService = service;
  (globalThis as Record<string, unknown>).__toasts = [];
  return {
    service,
    selectedIds,
    savedInputs,
    deletedIds,
    /** The refusal arrives once `gate` resolves, or at once without one. */
    failNextSelect(gate?: Promise<void>) {
      selectFailures++;
      failureGate = gate;
    },
  };
}

async function mountSection(element = React.createElement(PersonaSettingsSection)) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    async changeLocale(locale: string) {
      document.documentElement.lang = locale;
      await act(async () => root.render(React.cloneElement(element)));
    },
    query<T extends HTMLElement>(id: string) {
      return container.querySelector<T>(`[data-testid="${id}"]`);
    },
    async click(id: string) {
      await act(async () => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
    },
    async flush() {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    },
    /** Lets focus moves scheduled for the next frame happen. */
    async nextFrame() {
      await act(async () => {
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      });
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof window.HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  assert.ok(setter);
  setter.call(el, value);
  el.dispatchEvent(new window.Event("input", { bubbles: true }));
}

describe("PersonaSettingsSection", () => {

  it("saves an edited preset as a custom copy and switches only when that preset was in use", async () => {
    const h = createHarness();
    await h.service.refresh();
    const view = await mountSection();
    const query = <T extends HTMLElement>(id: string) =>
      view.container.querySelector<T>(`[data-testid="${id}"]`);
    const editAndSave = async (id: string, prompt: string) => {
      await act(async () => setInputValue(query<HTMLTextAreaElement>(`persona-prompt-${id}`)!, prompt));
      await act(async () => query<HTMLButtonElement>(`persona-save-${id}`)!.click());
      await view.flush();
    };
    try {
      await editAndSave("preset:candid", "Name the biggest risk first.");
      // The card reads "直球" here, but the copy keeps the server's name.
      assert.equal(h.savedInputs[0]?.id, undefined);
      assert.equal(h.savedInputs[0]?.name, "Candid assistant.personas.duplicateNameSuffix".slice(0, 40));
      assert.equal(h.savedInputs[0]?.prompt, "Name the biggest risk first.");
      assert.deepEqual(h.selectedIds, []);
      assert.equal(
        query<HTMLTextAreaElement>("persona-prompt-preset:candid")!.value,
        "Challenge weak assumptions directly.",
      );

      await editAndSave("preset:balanced", "Be warm and brief.");
      assert.deepEqual(h.selectedIds, ["custom:c-2"]);
    } finally {
      await view.unmount();
      h.service.dispose();
    }
  });

  it("keeps editing separate from switching and applies clicked personas immediately", async () => {
    const h = createHarness();
    await h.service.refresh();
    const view = await mountSection();
    try {
      await view.click("persona-edit-preset:candid");
      const prompt = view.query<HTMLTextAreaElement>("persona-prompt-preset:candid")!;
      assert.equal(document.activeElement?.getAttribute("data-testid"), "persona-prompt-preset:candid");
      assert.deepEqual(h.selectedIds, []);
      assert.ok(view.query("persona-in-use-preset:balanced"));
      assert.equal(view.query("persona-preview-bar"), null);
      await act(async () => setInputValue(prompt, "Explain the biggest risk first."));
      await view.click("persona-edit-preset:candid");
      assert.match(view.query("persona-radio-preset:candid")!.textContent, /assistant.taskPreference.statusDirty/);
      await view.click("persona-edit-preset:candid");
      assert.equal(prompt.value, "Explain the biggest risk first.");
      const cancel = view.query<HTMLButtonElement>("persona-cancel-preset:candid")!;
      cancel.focus();
      await view.click("persona-cancel-preset:candid");
      assert.equal(document.activeElement?.getAttribute("data-testid"), "persona-prompt-preset:candid");
      await act(async () => setInputValue(prompt, "Explain the biggest risk first."));
      await view.click("persona-save-preset:candid");
      await view.flush();
      assert.deepEqual(h.selectedIds, []);
      assert.ok(view.query("persona-in-use-preset:balanced"));
      await view.click("persona-radio-custom:c-1");
      await view.flush();
      assert.deepEqual(h.selectedIds, ["custom:c-1"]);
      assert.ok(view.query("persona-in-use-custom:c-1"));
      assert.equal(view.query("persona-radio-custom:c-1")?.getAttribute("aria-checked"), "true");
    } finally {
      await view.unmount();
      h.service.dispose();
    }
  });

  it("edits, cancels and deletes a custom persona in place", async () => {
    const h = createHarness(
      samplePersonas({
        customPersonas: [
          { id: "custom:a", name: "Reviewer", prompt: "Point out risks.", updatedAt: "2026-12-22T09:00:00Z" },
        ],
      }),
    );
    await h.service.refresh();
    const view = await mountSection();
    const query = <T extends HTMLElement>(id: string) =>
      view.container.querySelector<T>(`[data-testid="${id}"]`);
    try {
      const customRadioText = query("persona-radio-custom:a")?.textContent ?? "";
      assert.ok(customRadioText.includes("Point out risks."));
      const nameInput = query<HTMLInputElement>("persona-name-custom:a")!;
      await act(async () => setInputValue(nameInput, "x".repeat(41)));
      assert.equal(query<HTMLButtonElement>("persona-save-custom:a")!.disabled, true);
      await act(async () => query<HTMLButtonElement>("persona-cancel-custom:a")!.click());
      assert.equal(nameInput.value, "Reviewer");
      assert.equal(query("persona-save-custom:a"), null);

      await act(async () => setInputValue(nameInput, "Strict Reviewer"));
      await act(async () => query<HTMLButtonElement>("persona-save-custom:a")!.click());
      await view.flush();
      assert.deepEqual(h.savedInputs, [
        { id: "custom:a", name: "Strict Reviewer", prompt: "Point out risks." },
      ]);

      await act(async () => query<HTMLButtonElement>("persona-delete-custom:a")!.click());
      await view.flush();
      const confirmDelete = [
        ...document.body.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button, [role="dialog"] button'),
      ].find((btn) => btn.textContent?.trim() === "assistant.personas.deleteAction");
      assert.ok(confirmDelete, "Expected confirm delete button in confirmation dialog");
      await act(async () => confirmDelete.click());
      await view.flush();
      assert.deepEqual(h.deletedIds, ["custom:a"]);
      assert.ok(query("persona-custom-empty"));
    } finally {
      await view.unmount();
      h.service.dispose();
    }
  });

  it("rolls back to the previous persona with an error toast when switching fails", async () => {
    const h = createHarness();
    await h.service.refresh();
    const view = await mountSection();
    try {
      h.failNextSelect();
      await view.click("persona-radio-preset:concise");
      await view.flush();
      assert.ok(view.query("persona-in-use-preset:balanced"));
      assert.equal(view.query("persona-preset-preset:concise")?.getAttribute("data-selected"), "false");
      assert.equal(view.query("persona-preset-preset:balanced")?.getAttribute("data-selected"), "true");
      const toasts = (globalThis as Record<string, unknown>).__toasts as [string, string][];
      assert.equal(toasts.at(-1)?.[0], "error");

      await view.click("persona-radio-preset:concise");
      await view.flush();
      assert.deepEqual(h.selectedIds, ["preset:concise", "preset:concise"]);
      assert.ok(view.query("persona-in-use-preset:concise"));
      assert.equal(toasts.at(-1)?.[0], "success");
    } finally {
      await view.unmount();
      h.service.dispose();
    }
  });

  it("keeps the latest selection across rapid clicks and moves focus without switching on arrow keys", async () => {
    let finishFirst = () => {};
    const firstGate = new Promise<void>((resolve) => { finishFirst = resolve; });
    let finishLast = () => {};
    const lastGate = new Promise<void>((resolve) => { finishLast = resolve; });
    let current = samplePersonas();
    const calls: string[] = [];
    const service = new AssistantPersonasService({
      async get() {
        return structuredClone(current);
      },
      async select(personaId) {
        calls.push(personaId);
        if (calls.length === 1) await firstGate;
        else await lastGate;
        current = { ...current, activePersonaId: personaId };
        return structuredClone(current);
      },
      async saveCustom() {
        return structuredClone(current);
      },
      async deleteCustom() {
        return structuredClone(current);
      },
    });
    (globalThis as Record<string, unknown>).__testPersonasService = service;
    (globalThis as Record<string, unknown>).__toasts = [];
    await service.refresh();
    const view = await mountSection();
    try {
      const balancedRadio = view.query<HTMLButtonElement>("persona-radio-preset:balanced")!;
      balancedRadio.focus();
      await act(async () => {
        balancedRadio.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      });
      assert.equal(document.activeElement?.getAttribute("data-testid"), "persona-radio-preset:concise");
      assert.deepEqual(calls, []);
      assert.ok(view.query("persona-in-use-preset:balanced"));

      await view.click("persona-radio-preset:concise");
      await view.click("persona-radio-preset:candid");
      await view.click("persona-radio-preset:explanatory");
      assert.ok(view.query("persona-in-use-preset:explanatory"));
      assert.equal(view.query("persona-preset-preset:explanatory")?.getAttribute("data-selected"), "true");

      finishFirst();
      await view.flush();
      // Earlier request resolving must not overwrite the latest click or emit a stale toast.
      assert.ok(view.query("persona-in-use-preset:explanatory"));
      const toasts = (globalThis as Record<string, unknown>).__toasts as [string, string][];
      assert.equal(toasts.length, 0);

      finishLast();
      await view.flush();
      assert.deepEqual(calls, ["preset:concise", "preset:explanatory"]);
      assert.ok(view.query("persona-in-use-preset:explanatory"));
      assert.equal(toasts.length, 1);
      assert.equal(toasts[0]?.[0], "success");
    } finally {
      await view.unmount();
      service.dispose();
    }
  });

});
