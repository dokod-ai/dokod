import {
  assistantSettingsSectionSet,
  coreLocaleLoaders as initialCoreLoaders,
  deferredI18nNamespaceSet,
  isDeferredI18nNamespace,
  namespaceLocaleLoaders as initialNamespaceLoaders,
  namespacesForPathname,
  type DeferredI18nNamespace,
} from "./namespaceLoaders";
import { useCallback } from "react";
import {
  createI18nRuntime,
  type I18nDictionary,
  type I18nParams,
  type I18nRuntime,
} from "@dokod/ui-i18n-runtime";
import { proxy, useSnapshot } from "valtio";
import {
  applyDokodLocaleToDocument,
  dokodLocaleRegistry,
  detectBrowserDokodLocale,
  getDokodLocaleMeta,
  getWorkbenchFallbackTitle,
  parseDokodLocale,
  persistDokodLocale,
  readStoredDokodLocale,
  registerDocumentTitleFallbackWriter,
  resolveInitialDokodLocale,
  supportedDokodLocales,
  ZK_LOCALE_COOKIE_NAME,
  ZK_LOCALE_STORAGE_KEY,
  type DokodLocale,
  type DokodLocaleMeta,
} from "./locale";

export {
  applyDokodLocaleToDocument,
  dokodLocaleRegistry,
  detectBrowserDokodLocale,
  getDokodLocaleMeta,
  getWorkbenchFallbackTitle,
  parseDokodLocale,
  persistDokodLocale,
  readStoredDokodLocale,
  registerDocumentTitleFallbackWriter,
  resolveInitialDokodLocale,
  supportedDokodLocales,
  ZK_LOCALE_COOKIE_NAME,
  ZK_LOCALE_STORAGE_KEY,
  type DokodLocale,
  type DokodLocaleMeta,
  type DeferredI18nNamespace,
};

export type DokodTranslateParams = I18nParams;
export type DokodTranslateFn = (key: string, params?: DokodTranslateParams) => string;

/** Minimal inline strings used before the active locale chunk resolves during boot. */
const bootFallbackDictionaries: Record<DokodLocale, I18nDictionary> = {
  en: {
    common: {
      boot: {
        init: "Preparing language and modules…",
        syncing: "Loading your account and computers…",
      },
    },
  },
  "zh-CN": {
    common: {
      boot: {
        init: "正在准备界面语言与模块…",
        syncing: "正在推开任意门，验证身份与电脑…",
      },
    },
  },
  "zh-TW": {
    common: {
      boot: {
        init: "正在準備介面語言與模組…",
        syncing: "正在推開任意門，驗證身分與電腦…",
      },
    },
  },
  ja: {
    common: {
      boot: {
        init: "言語とモジュールを準備しています…",
        syncing: "アカウントとコンピュータを読み込んでいます…",
      },
    },
  },
  es: {
    common: {
      boot: {
        init: "Preparando idioma y módulos…",
        syncing: "Cargando tu cuenta y equipos…",
      },
    },
  },
  "pt-BR": {
    common: {
      boot: {
        init: "Preparando idioma e módulos…",
        syncing: "Carregando sua conta e computadores…",
      },
    },
  },
  ko: {
    common: {
      boot: {
        init: "언어와 모듈을 준비하는 중…",
        syncing: "계정과 컴퓨터를 불러오는 중…",
      },
    },
  },
  de: {
    common: {
      boot: {
        init: "Sprache und Module werden vorbereitet…",
        syncing: "Konto und Computer werden geladen…",
      },
    },
  },
  fr: {
    common: {
      boot: {
        init: "Préparation de la langue et des modules…",
        syncing: "Chargement de votre compte et de vos ordinateurs…",
      },
    },
  },
  it: {
    common: {
      boot: {
        init: "Preparazione lingua e moduli…",
        syncing: "Caricamento di account e computer…",
      },
    },
  },
  tr: {
    common: {
      boot: {
        init: "Dil ve modüller hazırlanıyor…",
        syncing: "Hesabınız ve bilgisayarlarınız yükleniyor…",
      },
    },
  },
  ru: {
    common: {
      boot: {
        init: "Подготовка языка и модулей…",
        syncing: "Загрузка аккаунта и компьютеров…",
      },
    },
  },
};

let coreLocaleLoaders = initialCoreLoaders;
let namespaceLocaleLoaders = initialNamespaceLoaders;
const loadedDictionaries: Partial<Record<DokodLocale, Record<string, unknown>>> = {};
const loadedCoreLocales = new Set<DokodLocale>();
const loadingCorePromises: Partial<Record<DokodLocale, Promise<void>>> = {};
const loadedNamespacesByLocale: Partial<Record<DokodLocale, Set<DeferredI18nNamespace>>> = {};
const loadingNamespacePromises = new Map<string, Promise<void>>();
const activeNamespaces = new Set<DeferredI18nNamespace>();
const runtimes = new Map<DokodLocale, I18nRuntime<string>>();

function getLoadedNamespaceSet(locale: DokodLocale): Set<DeferredI18nNamespace> {
  let set = loadedNamespacesByLocale[locale];
  if (!set) {
    set = new Set<DeferredI18nNamespace>();
    loadedNamespacesByLocale[locale] = set;
  }
  return set;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mergeLocaleDictionary(locale: DokodLocale, entries: Record<string, unknown>): void {
  const existing = loadedDictionaries[locale];
  if (!existing) {
    loadedDictionaries[locale] = { ...entries };
  } else {
    const merged: Record<string, unknown> = { ...existing };
    for (const [key, value] of Object.entries(entries)) {
      const prev = merged[key];
      if (isPlainRecord(prev) && isPlainRecord(value)) {
        merged[key] = { ...prev, ...value };
      } else {
        merged[key] = value;
      }
    }
    loadedDictionaries[locale] = merged;
  }
  // Every cached runtime can reference the English fallback.
  if (locale === "en") runtimes.clear();
  else runtimes.delete(locale);
}

function loadLocaleCore(locale: DokodLocale): Promise<void> {
  if (loadedCoreLocales.has(locale)) return Promise.resolve();
  const pending = loadingCorePromises[locale];
  if (pending) return pending;
  const loader = coreLocaleLoaders[locale];
  const promise: Promise<void> = loader()
    .then((dict) => {
      if (coreLocaleLoaders[locale] !== loader) return loadLocaleCore(locale);
      loadedCoreLocales.add(locale);
      mergeLocaleDictionary(locale, dict as Record<string, unknown>);
    })
    .finally(() => {
      if (loadingCorePromises[locale] === promise) delete loadingCorePromises[locale];
    });
  loadingCorePromises[locale] = promise;
  return promise;
}

function loadLocaleNamespace(
  locale: DokodLocale,
  namespace: DeferredI18nNamespace,
): Promise<boolean> {
  const loadedSet = getLoadedNamespaceSet(locale);
  if (loadedSet.has(namespace)) return Promise.resolve(false);
  const key = `${locale}:${namespace}`;
  const pending = loadingNamespacePromises.get(key);
  if (pending) return pending.then(() => true);
  const loader = namespaceLocaleLoaders[locale][namespace];
  const promise: Promise<void> = loader()
    .then((dict) => {
      if (namespaceLocaleLoaders[locale][namespace] !== loader) {
        return loadLocaleNamespace(locale, namespace).then(() => undefined);
      }
      loadedSet.add(namespace);
      const target = namespace === "assistantSettings" ? { assistant: dict } : { [namespace]: dict };
      mergeLocaleDictionary(locale, target as Record<string, unknown>);
    })
    .finally(() => {
      if (loadingNamespacePromises.get(key) === promise) {
        loadingNamespacePromises.delete(key);
      }
    });
  loadingNamespacePromises.set(key, promise);
  return promise.then(() => true);
}

function detectDeferredNamespaceForKey(key: string): DeferredI18nNamespace | null {
  const firstDot = key.indexOf(".");
  if (firstDot <= 0) return null;
  const root = key.slice(0, firstDot);
  if (root === "assistant") {
    const rest = key.slice(firstDot + 1);
    const secondDot = rest.indexOf(".");
    const section = secondDot > 0 ? rest.slice(0, secondDot) : rest;
    return assistantSettingsSectionSet.has(section) ? "assistantSettings" : null;
  }
  return isDeferredI18nNamespace(root) ? root : null;
}

function maybeAutoLoadDeferredNamespace(locale: DokodLocale, key: string): void {
  const namespace = detectDeferredNamespaceForKey(key);
  if (!namespace) return;
  activeNamespaces.add(namespace);
  if (getLoadedNamespaceSet(locale).has(namespace)) return;
  void ensureI18nNamespaces([namespace], locale).catch(() => undefined);
}

export function isI18nCoreLoaded(locale: DokodLocale = dokodI18nStore.locale): boolean {
  return loadedCoreLocales.has(locale);
}

export function isI18nNamespaceLoaded(
  namespace: DeferredI18nNamespace,
  locale: DokodLocale = dokodI18nStore.locale,
): boolean {
  return Boolean(loadedNamespacesByLocale[locale]?.has(namespace));
}

/**
 * Ensures one or more deferred i18n namespaces are loaded for the active locale
 * (and remembers them so future live locale switches preload them together).
 */
export async function ensureI18nNamespaces(
  namespaces: readonly DeferredI18nNamespace[],
  locale: DokodLocale = dokodI18nStore.locale,
): Promise<void> {
  if (namespaces.length === 0) return;
  const unique: DeferredI18nNamespace[] = [];
  for (const ns of namespaces) {
    activeNamespaces.add(ns);
    if (!unique.includes(ns)) unique.push(ns);
  }
  const results = await Promise.all(unique.map((ns) => loadLocaleNamespace(locale, ns)));
  if (results.some(Boolean) && locale === dokodI18nStore.locale) {
    dokodI18nStore.revision += 1;
  }
}

let preloadsNamespaces = false;

/**
 * Loads the dictionaries no page has asked for yet, so a toast finds its text. They do
 * not become active: one that fails to load must not stop a language switch.
 */
export async function preloadI18nNamespaces(): Promise<void> {
  preloadsNamespaces = true;
  const locale = dokodI18nStore.locale;
  const results = await Promise.allSettled(
    [...deferredI18nNamespaceSet].map((ns) => loadLocaleNamespace(locale, ns as DeferredI18nNamespace)),
  );
  const loaded = results.some((result) => result.status === "fulfilled" && result.value);
  if (loaded && locale === dokodI18nStore.locale) dokodI18nStore.revision += 1;
}

function runtimeForLocale(locale: DokodLocale): I18nRuntime<string> {
  const cached = runtimes.get(locale);
  if (cached) return cached;
  const dict = (loadedDictionaries[locale] as I18nDictionary | undefined) ?? bootFallbackDictionaries[locale];
  const fallback =
    locale !== "en" && loadedDictionaries.en
      ? [dict, loadedDictionaries.en as I18nDictionary]
      : [dict];
  const runtime = createI18nRuntime({
    locale,
    dictionaries: fallback,
  });
  runtimes.set(locale, runtime);
  return runtime;
}

const initialLocale = resolveInitialDokodLocale();

export const dokodI18nStore = proxy<{
  locale: DokodLocale;
  revision: number;
}>({
  locale: initialLocale,
  revision: 0,
});

// Vite rewrites the dynamic import URLs of changed dictionaries in the new
// loader module. Keep the store and subscriptions alive across dictionary edits.
if (import.meta.hot) {
  import.meta.hot.accept("./namespaceLoaders", async (updated) => {
    if (!updated) return;
    const nextCore: typeof initialCoreLoaders = updated.coreLocaleLoaders;
    const nextNamespaces: typeof initialNamespaceLoaders = updated.namespaceLocaleLoaders;
    coreLocaleLoaders = nextCore;
    namespaceLocaleLoaders = nextNamespaces;
    const active = dokodI18nStore.locale;
    loadingNamespacePromises.clear();
    const reloadTargets: DokodLocale[] = [];
    for (const locale of supportedDokodLocales) {
      delete loadingCorePromises[locale];
      if (locale === active || locale === "en") {
        if (loadedCoreLocales.has(locale)) reloadTargets.push(locale);
      } else {
        loadedCoreLocales.delete(locale);
        delete loadedDictionaries[locale];
        delete loadedNamespacesByLocale[locale];
        runtimes.delete(locale);
      }
    }
    for (const locale of reloadTargets) {
      const loadedNs = [...getLoadedNamespaceSet(locale)];
      loadedCoreLocales.delete(locale);
      delete loadedDictionaries[locale];
      delete loadedNamespacesByLocale[locale];
      runtimes.delete(locale);
      await loadLocaleCore(locale);
      await Promise.all(loadedNs.map((ns) => loadLocaleNamespace(locale, ns)));
    }
    if (nextCore === coreLocaleLoaders) {
      dokodI18nStore.revision += 1;
    }
  });
}

interface TextOrigin {
  readonly key: string;
  readonly params?: DokodTranslateParams;
}

const MAX_PARAM_TEXTS = 5000;
// Every key a text came from: two keys can share a text in one language and not in another.
const textOrigins = new Map<string, TextOrigin[]>();
// Text without params is bounded by the dictionaries; text with params is not, so it is capped.
const paramTexts = new Set<string>();
/** Separates an unresolved key from its params, which have to stay with it until it resolves. */
const UNRESOLVED_PARAMS = "\u2063";
/** Params that hold a message `t` gave. Any other param can be a name the user chose. */
const messageParams: ReadonlySet<string> = new Set(["error", "message", "reason"]);

function rememberOrigin(text: string, key: string, params?: DokodTranslateParams): void {
  const known = textOrigins.get(text);
  if (known) {
    if (!known.some((origin) => origin.key === key)) known.push({ key, params });
    return;
  }
  if (!text) return;
  textOrigins.set(text, [{ key, params }]);
  if (!params) return;
  paramTexts.add(text);
  if (paramTexts.size > MAX_PARAM_TEXTS) {
    const oldest = paramTexts.values().next().value!;
    paramTexts.delete(oldest);
    textOrigins.delete(oldest);
  }
}

/** A param can be a key, or a key that had not resolved yet; both are given in the language of the text. */
function translateParams(locale: DokodLocale, params: DokodTranslateParams): DokodTranslateParams {
  let translated: Record<string, unknown> | undefined;
  for (const [name, value] of Object.entries(params)) {
    if (typeof value !== "string" || !value) continue;
    const isText = messageParams.has(name) || value.includes(UNRESOLVED_PARAMS);
    if (!isText && !(value.includes(".") && runtimeForLocale(locale).has(value))) continue;
    const text = translateText(locale, value);
    if (text !== value) (translated ??= { ...params })[name] = text;
  }
  return (translated as DokodTranslateParams | undefined) ?? params;
}

/**
 * Services store the text they got: a key whose dictionary had not loaded yet, or
 * text in the language active at that time. Such text given back as `key` comes out
 * in the active language. A key that resolves is never looked up this way, and text
 * that did not come from here, or whose keys now disagree, is returned as it is.
 * Do not pass names the user chose.
 */
function translateText(locale: DokodLocale, key: string, params?: DokodTranslateParams): string {
  // Places that show a stored message pass it before there is one.
  if (!key) return "";
  maybeAutoLoadDeferredNamespace(locale, key);
  const runtime = runtimeForLocale(locale);
  const text = runtime.t(key, params && translateParams(locale, params));
  if (text !== key) {
    rememberOrigin(text, key, params);
    return text;
  }
  if (params) return runtime.has(key) ? key : key + UNRESOLVED_PARAMS + JSON.stringify(params);
  const separator = key.indexOf(UNRESOLVED_PARAMS);
  if (separator > 0) {
    try {
      const resolved = translateText(
        locale,
        key.slice(0, separator),
        JSON.parse(key.slice(separator + 1)) as DokodTranslateParams,
      );
      return resolved.startsWith(key.slice(0, separator + 1)) ? key : resolved;
    } catch {
      return key;
    }
  }
  const origins = textOrigins.get(key);
  if (!origins) return key;
  const texts = new Set(
    origins.map((origin) => runtime.t(origin.key, origin.params && translateParams(locale, origin.params))),
  );
  const [only] = texts;
  // A single answer that is a key means its dictionary is not loaded in this language.
  if (texts.size !== 1 || only === origins[0]!.key) return key;
  for (const origin of origins) rememberOrigin(only!, origin.key, origin.params);
  return only!;
}

const localeListeners = new Set<(locale: DokodLocale) => void>();

export function subscribeDokodLocale(listener: (locale: DokodLocale) => void): () => void {
  localeListeners.add(listener);
  return () => {
    localeListeners.delete(listener);
  };
}

export function getDokodLocale(): DokodLocale {
  return dokodI18nStore.locale;
}

export function getDokodRuntime(locale: DokodLocale = dokodI18nStore.locale): I18nRuntime<string> {
  return runtimeForLocale(locale);
}

/**
 * Translate a key using the active locale (for non-React modules, models, and utilities).
 * The result may be stored; pass it through `t` again where it is shown.
 */
export function t(key: string, params?: DokodTranslateParams): string {
  return translateText(dokodI18nStore.locale, key, params);
}

/**
 * Resolve initial locale from persisted zk.locale / browser preferences,
 * load the core dictionary chunk plus any route-needed deferred namespaces in
 * parallel, and apply document attributes before React renders.
 */
export async function initDokodI18n(): Promise<DokodLocale> {
  const locale = resolveInitialDokodLocale();
  dokodI18nStore.locale = locale;
  applyDokodLocaleToDocument(locale);
  const routeNamespaces =
    typeof window !== "undefined"
      ? namespacesForPathname(window.location.pathname, window.location.search)
      : [];
  for (const ns of routeNamespaces) activeNamespaces.add(ns);
  // Start core and route-deferred chunks in parallel, but await core
  // independently so a fast-failing optional route namespace can never abort
  // core loading or be mistaken for a core startup failure.
  const corePromise = loadLocaleCore(locale);
  const routeNamespacesPromise = Promise.allSettled(
    routeNamespaces.map((ns) => loadLocaleNamespace(locale, ns)),
  );
  await corePromise;
  const routeResults = await routeNamespacesPromise;
  for (let i = 0; i < routeResults.length; i += 1) {
    const result = routeResults[i]!;
    if (result.status === "rejected") {
      console.error(
        `[dokod] Deferred route locale namespace "${routeNamespaces[i]}" failed to load; continuing with core dictionary:`,
        result.reason,
      );
    }
  }
  dokodI18nStore.revision += 1;
  return locale;
}

let localeSwitchSeq = 0;

/** Switch active UI locale live, loading core + all active namespaces before updating UI. */
export async function setDokodLocale(next: DokodLocale): Promise<void> {
  if (!supportedDokodLocales.includes(next)) return;
  const switchSeq = ++localeSwitchSeq;
  await Promise.all([
    loadLocaleCore(next),
    ...[...activeNamespaces].map((ns) => loadLocaleNamespace(next, ns)),
  ]);
  // Re-check activeNamespaces until any namespace registered while awaiting
  // earlier chunks is also loaded for `next` before atomically committing the
  // switch. If any newly registered namespace fails to load, reject without
  // changing locale so callers keep the current locale and can retry.
  while (true) {
    if (switchSeq !== localeSwitchSeq) return;
    const missing = [...activeNamespaces].filter((ns) => !isI18nNamespaceLoaded(ns, next));
    if (missing.length === 0) break;
    await Promise.all(missing.map((ns) => loadLocaleNamespace(next, ns)));
  }
  if (switchSeq !== localeSwitchSeq) return;
  persistDokodLocale(next);
  applyDokodLocaleToDocument(next);
  dokodI18nStore.locale = next;
  dokodI18nStore.revision += 1;
  for (const listener of localeListeners) {
    try {
      listener(next);
    } catch {
      // Ignore subscriber errors.
    }
  }
  if (preloadsNamespaces) void preloadI18nNamespaces();
}

/** Reactive React hook bound to the active dokod locale. */
export function useDokodI18n(): {
  locale: DokodLocale;
  setLocale: (next: DokodLocale) => Promise<void>;
  t: DokodTranslateFn;
} {
  const snap = useSnapshot(dokodI18nStore);
  void snap.revision;
  const locale = snap.locale;
  const runtime = runtimeForLocale(locale);
  const translate = useCallback<DokodTranslateFn>(
    (key, params) => translateText(locale, key, params),
    [locale, runtime],
  );
  return {
    locale,
    setLocale: setDokodLocale,
    t: translate,
  };
}

const MAX_INTL_CACHE_SIZE = 64;
const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>();
const numberFormatterCache = new Map<string, Intl.NumberFormat>();

function intlOptionsKey(locale: string, options?: object): string {
  if (!options) return locale;
  const keys = Object.keys(options).sort();
  if (keys.length === 0) return locale;
  const record = options as Record<string, unknown>;
  let key = locale;
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i]!;
    const v = record[k];
    if (v !== undefined) key += `|${k}=${String(v)}`;
  }
  return key;
}

function getDateTimeFormatter(
  locale: DokodLocale,
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = intlOptionsKey(locale, options);
  const cached = dateTimeFormatterCache.get(key);
  if (cached) return cached;
  if (dateTimeFormatterCache.size >= MAX_INTL_CACHE_SIZE) {
    const firstKey = dateTimeFormatterCache.keys().next().value;
    if (firstKey !== undefined) dateTimeFormatterCache.delete(firstKey);
  }
  const formatter = new Intl.DateTimeFormat(locale, options);
  dateTimeFormatterCache.set(key, formatter);
  return formatter;
}

function getNumberFormatter(
  locale: DokodLocale,
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = intlOptionsKey(locale, options);
  const cached = numberFormatterCache.get(key);
  if (cached) return cached;
  if (numberFormatterCache.size >= MAX_INTL_CACHE_SIZE) {
    const firstKey = numberFormatterCache.keys().next().value;
    if (firstKey !== undefined) numberFormatterCache.delete(firstKey);
  }
  const formatter = new Intl.NumberFormat(locale, options);
  numberFormatterCache.set(key, formatter);
  return formatter;
}

/** Locale-aware formatting helpers so no module hardcodes "zh-CN". */
export function formatLocaleDateTime(
  value: Date | number | string,
  options?: Intl.DateTimeFormatOptions,
  locale: DokodLocale = dokodI18nStore.locale,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return getDateTimeFormatter(locale, options).format(date);
}

export function formatLocaleNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  locale: DokodLocale = dokodI18nStore.locale,
): string {
  return getNumberFormatter(locale, options).format(value);
}

export function compareLocaleStrings(
  a: string,
  b: string,
  locale: DokodLocale = dokodI18nStore.locale,
): number {
  return a.localeCompare(b, locale);
}
