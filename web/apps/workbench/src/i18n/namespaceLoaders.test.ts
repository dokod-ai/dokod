import "../../scripts/transformTestTypes.mjs";
import { createI18nRuntime } from "@dokod/ui-i18n-runtime";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: new URL("./runtime.ts", import.meta.url).href, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.(?:[cm]?[jt]sx?|json)$/i.test(specifier) &&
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

const { supportedDokodLocales } = await import("./locale.ts");
const {
  assistantSettingsSectionSet,
  coreLocaleLoaders,
  deferredI18nNamespaceSet,
  namespaceLocaleLoaders,
  namespacesForPathname,
} = await import("./namespaceLoaders.ts");
type DeferredI18nNamespace = import("./namespaceLoaders.ts").DeferredI18nNamespace;
const { enAssistantSettings } = await import("./locales/en.assistantSettings.ts");

describe("i18n namespace chunking", () => {
  it("loads core dictionaries without pulling deferred L2/L3 namespaces across all 12 locales", async () => {
    const deferredKeys = [...deferredI18nNamespaceSet].filter((ns) => ns !== "assistantSettings");
    for (const locale of supportedDokodLocales) {
      const core = await coreLocaleLoaders[locale]();
      assert.ok("common" in core, `${locale} core includes common`);
      assert.ok("agent" in core, `${locale} core includes agent`);
      assert.ok("assistant" in core, `${locale} core includes assistant`);
      assert.ok("settings" in core, `${locale} core includes settings`);
      for (const deferred of deferredKeys) {
        assert.equal(deferred in core, false, `${locale} core must not bundle ${deferred}`);
      }
      const assistant = core.assistant as Record<string, unknown>;
      for (const section of assistantSettingsSectionSet) {
        assert.equal(section in assistant, false, `${locale} core must not bundle assistant.${section}`);
      }
    }
  });

  it("exposes every deferred namespace loader for all 12 locales and keeps assistantSettings sections in sync", async () => {
    const actualSections = new Set(Object.keys(enAssistantSettings));
    assert.deepEqual(
      [...assistantSettingsSectionSet].sort(),
      [...actualSections].sort(),
      "assistantSettingsSectionSet must match top-level keys of en.assistantSettings",
    );

    const namespaces = [...deferredI18nNamespaceSet] as DeferredI18nNamespace[];
    for (const locale of supportedDokodLocales) {
      for (const ns of namespaces) {
        const loader = namespaceLocaleLoaders[locale][ns];
        assert.equal(typeof loader, "function", `${locale}.${ns} loader exists`);
        const dict = await loader();
        assert.ok(Object.keys(dict).length > 0, `${locale}.${ns} dictionary is non-empty`);
      }
    }
  });

  it("resolves deferred namespaces by pathname and query parameters", () => {
    assert.deepEqual(namespacesForPathname("/workbench/"), []);
    assert.deepEqual(namespacesForPathname("/workbench/drive"), ["drive"]);
    assert.deepEqual(namespacesForPathname("/workbench/workspaces"), ["workspaces"]);
    assert.deepEqual(namespacesForPathname("/workbench/computers"), ["computers", "assistantSettings"]);
    assert.deepEqual(namespacesForPathname("/workbench/extensions"), ["computers", "drive"]);
    assert.deepEqual(namespacesForPathname("/workbench/channels"), ["assistantSettings"]);
    assert.deepEqual(namespacesForPathname("/workbench/automations"), ["automations", "assistantSettings"]);
    assert.deepEqual(namespacesForPathname("/workbench/", "?assistantSettings=channels"), [
      "computers",
      "workspaces",
      "assistantSettings",
    ]);
  });

  it("blocks unresolved quick-insert TaskPreference templates and resolves all templates across all 12 locales", async () => {
    const { resolveTaskPreferenceQuickTemplates } = await import(
      "../modules/assistant/domain/preferenceNote.ts"
    );

    // 1. When assistantSettings is not loaded or translate returns raw keys, every template is marked not ready.
    const unresolved = resolveTaskPreferenceQuickTemplates((key) => key, false);
    assert.equal(unresolved.length, 4);
    assert.ok(unresolved.every((item) => item.ready === false));
    const rawKeyEvenWhenLoaded = resolveTaskPreferenceQuickTemplates((key) => key, true);
    assert.ok(rawKeyEvenWhenLoaded.every((item) => item.ready === false));

    // 2. Across all 12 locales, every quick-insert template resolves cleanly without raw keys.
    for (const locale of supportedDokodLocales) {
      const dict = (await namespaceLocaleLoaders[locale].assistantSettings()) as {
        taskPreference?: { templates?: Record<string, unknown> };
      };
      const templates = dict.taskPreference?.templates ?? {};
      const translate = (key: string) => {
        const suffix = key.replace("assistant.taskPreference.templates.", "");
        const value = templates[suffix];
        return typeof value === "string" ? value : key;
      };
      const resolved = resolveTaskPreferenceQuickTemplates(translate, true);
      assert.deepEqual(resolved.map((item) => item.id), [
        "match-complexity", "peer-review", "low-quota-switch", "cloud-browser-testing",
      ]);
      for (const item of resolved) {
        assert.equal(item.ready, true, `${locale} template ${item.id} must be ready`);
        assert.ok(item.label.trim().length > 0);
        assert.ok(item.text.trim().length > 0);
        assert.equal(item.text.startsWith("assistant.taskPreference."), false);
      }
    }
  });
});

