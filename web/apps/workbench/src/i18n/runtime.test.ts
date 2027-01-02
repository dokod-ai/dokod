import "../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const loaderBehavior = {
  coreDelayMs: 25,
  coreFailLocales: new Set<string>(),
  failNamespaces: new Set<string>(),
  failLocaleNamespaces: new Set<string>(),
};

(globalThis as Record<string, unknown>).__dokodI18nTestBehavior = loaderBehavior;

const MOCK_NAMESPACE_LOADERS_SOURCE = `
export const deferredI18nNamespaceSet = new Set([
  "drive",
  "workspaces",
  "computers",
  "automations",
  "accountCenter",
  "assistantSettings",
]);
export const assistantSettingsSectionSet = new Set(["taskPreference"]);
export function isDeferredI18nNamespace(value) {
  return deferredI18nNamespaceSet.has(value);
}
export function namespacesForPathname(pathname) {
  if (pathname.startsWith("/workbench/drive")) return ["drive"];
  return [];
}
const locales = ["en", "zh-CN", "zh-TW", "ja", "es", "pt-BR", "ko", "de", "fr", "it", "tr", "ru"];
export const coreLocaleLoaders = Object.fromEntries(
  locales.map((locale) => [
    locale,
    async () => {
      const behavior = globalThis.__dokodI18nTestBehavior;
      if (behavior.coreDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, behavior.coreDelayMs));
      }
      if (behavior.coreFailLocales.has(locale)) {
        throw new Error("core chunk failed for " + locale);
      }
      return {
        common: { boot: { init: "core-init-" + locale, syncing: "core-sync-" + locale, same: "same", sameToo: "same", ...(locale === "tr" ? { same: "a", sameToo: "b" } : {}), ...(locale === "ko" || locale === "en" ? {} : { late: "late-" + locale + "-{{name}}" }) } },
        agent: {},
        assistant: {},
        settings: {},
      };
    },
  ]),
);
export const namespaceLocaleLoaders = Object.fromEntries(
  locales.map((locale) => [
    locale,
    Object.fromEntries(
      [...deferredI18nNamespaceSet].map((ns) => [
        ns,
        async () => {
          const behavior = globalThis.__dokodI18nTestBehavior;
          if (behavior.failNamespaces.has(ns) || behavior.failLocaleNamespaces.has(locale + ":" + ns)) {
            throw new Error("optional namespace failed: " + ns);
          }
          return { loaded: ns + "-" + locale };
        },
      ]),
    ),
  ]),
);
`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./namespaceLoaders" && context.parentURL?.endsWith("/src/i18n/runtime.ts")) {
      return {
        url: `data:text/javascript;base64,${Buffer.from(MOCK_NAMESPACE_LOADERS_SOURCE).toString("base64")}`,
        shortCircuit: true,
      };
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

const {
  ensureI18nNamespaces,
  getDokodLocale,
  initDokodI18n,
  isI18nCoreLoaded,
  isI18nNamespaceLoaded,
  setDokodLocale,
  t,
} = await import("./runtime.ts");
const { keyParam } = await import("./keyParam.ts");

describe("initDokodI18n core vs optional route namespace isolation", () => {
  it("resolves cleanly when an optional route namespace fails fast while core loads slowly, while setDokodLocale stays atomic", async () => {
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const origError = console.error;
    const loggedErrors: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      loggedErrors.push(args);
    };
    const docStub = {
      cookie: "",
      title: "",
      documentElement: { lang: "", setAttribute() {} },
    };
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { pathname: "/workbench/drive", search: "" },
        localStorage: { getItem: () => "en", setItem() {} },
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: docStub,
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { language: "en-US", languages: ["en-US"] },
    });

    loaderBehavior.coreDelayMs = 30;
    loaderBehavior.coreFailLocales.clear();
    loaderBehavior.failNamespaces = new Set(["drive"]);

    try {
      const locale = await initDokodI18n();
      assert.equal(locale, "en");
      assert.equal(docStub.title, "doko - dokod");
      assert.equal(isI18nCoreLoaded("en"), true);
      assert.equal(t("common.boot.syncing"), "core-sync-en");
      assert.ok(loggedErrors.length >= 1, "optional route namespace failure is logged without aborting boot");

      // Live locale switching MUST stay atomic: failing an active namespace rejects
      // without switching locale so pages never write raw translation keys into preferences.
      await assert.rejects(() => setDokodLocale("ja"), /optional namespace failed: drive/);
      assert.equal(getDokodLocale(), "en");
      assert.equal(docStub.documentElement.lang, "en");
      assert.equal(t("common.boot.syncing"), "core-sync-en");

      // Retrying once the active namespace recovers succeeds cleanly.
      loaderBehavior.failNamespaces.clear();
      await setDokodLocale("ja");
      assert.equal(getDokodLocale(), "ja");
      assert.equal(docStub.documentElement.lang, "ja");
      assert.equal(docStub.title, "doko - dokod");
      assert.equal(isI18nCoreLoaded("ja"), true);
      assert.equal(t("common.boot.syncing"), "core-sync-ja");

      // Mid-switch active namespace registration: if a page registers a new namespace
      // ("automations") while setDokodLocale("de") is awaiting core/drive and that new
      // namespace fails for "de", the switch MUST abort atomically and keep "ja".
      loaderBehavior.coreDelayMs = 25;
      loaderBehavior.failLocaleNamespaces = new Set(["de:automations"]);
      const switchToDe = setDokodLocale("de");
      await ensureI18nNamespaces(["automations"]);
      await assert.rejects(() => switchToDe, /optional namespace failed: automations/);
      assert.equal(getDokodLocale(), "ja", "failed mid-switch namespace must keep previous locale");
      assert.equal(docStub.documentElement.lang, "ja");
      assert.equal(isI18nNamespaceLoaded("automations", "de"), false);

      // Once "de:automations" recovers, retrying loads it and commits "de" atomically.
      loaderBehavior.failLocaleNamespaces.clear();
      await setDokodLocale("de");
      assert.equal(getDokodLocale(), "de");
      assert.equal(docStub.documentElement.lang, "de");
      assert.equal(isI18nNamespaceLoaded("automations", "de"), true);
    } finally {
      loaderBehavior.failLocaleNamespaces.clear();
      console.error = origError;
      const restore = (key: string, desc: PropertyDescriptor | undefined) => {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else Reflect.deleteProperty(globalThis, key);
      };
      restore("window", prevWindow);
      restore("document", prevDocument);
      restore("navigator", prevNavigator);
    }
  });

  it("gives text that was stored earlier in the active language", async () => {
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { cookie: "", title: "", documentElement: { lang: "", setAttribute() {} } },
    });
    loaderBehavior.coreDelayMs = 5;
    loaderBehavior.coreFailLocales.clear();
    loaderBehavior.failNamespaces.clear();
    loaderBehavior.failLocaleNamespaces.clear();
    try {
      await setDokodLocale("ko");
      const storedKey = t("common.boot.late", { name: "A" });
      const otherKey = t("common.boot.late", { name: "B" });
      const nested = t("common.boot.late", { name: keyParam("common.boot.syncing") });
      assert.match(storedKey, /^common\.boot\.late/, "the dictionary does not have it yet");
      const storedText = t("common.boot.syncing");
      assert.equal(storedText, "core-sync-ko");

      await setDokodLocale("it");
      assert.equal(t(storedText), "core-sync-it");
      assert.equal(t(storedKey), "late-it-A", "a stored key keeps its params");
      assert.equal(t(otherKey), "late-it-B");
      assert.equal(t(nested), "late-it-core-sync-it", "a param marked as a key is translated");
      assert.equal(
        t("common.boot.late", { name: "common.boot.syncing" }),
        "late-it-common.boot.syncing",
        "a name that reads like a key stays as the user wrote it",
      );
      assert.equal(t("common.boot.late", { name: storedText }), "late-it-core-sync-ko", "so does one that reads like copy");
      const shared = t("common.boot.same");
      t("common.boot.sameToo");
      const storedWithParams = t(storedKey);

      await setDokodLocale("tr");
      assert.equal(t(storedText), "core-sync-tr");
      assert.equal(t(storedWithParams), "late-tr-A");
      assert.equal(t("A name the user typed"), "A name the user typed");
      assert.equal(t(""), "");
      assert.equal(t(undefined as unknown as string), "", "a message that is not there yet shows nothing");
      assert.equal(t(shared), "same", "keys that now disagree leave the text as it is");
    } finally {
      if (prevDocument) Object.defineProperty(globalThis, "document", prevDocument);
      else Reflect.deleteProperty(globalThis, "document");
    }
  });

  it("rejects initDokodI18n when the core dictionary itself fails so mount can fall back to Reload", async () => {
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { pathname: "/workbench/", search: "" },
        localStorage: { getItem: () => "fr", setItem() {} },
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        cookie: "",
        documentElement: { lang: "", setAttribute() {} },
      },
    });

    loaderBehavior.coreDelayMs = 5;
    loaderBehavior.coreFailLocales = new Set(["fr"]);
    loaderBehavior.failNamespaces.clear();

    try {
      await assert.rejects(() => initDokodI18n(), /core chunk failed for fr/);
      assert.equal(isI18nCoreLoaded("fr"), false);
    } finally {
      loaderBehavior.coreFailLocales.clear();
      const restore = (key: string, desc: PropertyDescriptor | undefined) => {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else Reflect.deleteProperty(globalThis, key);
      };
      restore("window", prevWindow);
      restore("document", prevDocument);
    }
  });
});
