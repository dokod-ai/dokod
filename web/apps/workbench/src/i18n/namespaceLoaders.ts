import { stripWorkbenchPrefix } from "../shared/workbenchBase.ts";
import type { I18nDictionary } from "@dokod/ui-i18n-runtime";
import type { DokodLocale } from "./locale";

export type DeferredI18nNamespace =
  | "accountCenter"
  | "computers"
  | "workspaces"
  | "automations"
  | "drive"
  | "assistantSettings";

export const deferredI18nNamespaceSet: ReadonlySet<string> = new Set<DeferredI18nNamespace>([
  "accountCenter",
  "computers",
  "workspaces",
  "automations",
  "drive",
  "assistantSettings",
]);

/** Sections of `assistant.*` deferred into the `assistantSettings` namespace chunk. */
export const assistantSettingsSectionSet: ReadonlySet<string> = new Set([
  "documents",
  "personas",
  "taskPreference",
  "inboxDenoise",
  "channels",
  "developer",
]);

export function isDeferredI18nNamespace(value: string): value is DeferredI18nNamespace {
  return deferredI18nNamespaceSet.has(value);
}

/** Core bundle (`common` + `agent` + `assistant` + `settings`) loaded on initial boot in 1 chunk. */
export const coreLocaleLoaders: Record<DokodLocale, () => Promise<I18nDictionary>> = {
  en: () => import("./locales/en.core").then((m) => m.enCore as unknown as I18nDictionary),
  ja: () => import("./locales/ja.core").then((m) => m.jaCore as unknown as I18nDictionary),
  es: () => import("./locales/es.core").then((m) => m.esCore as unknown as I18nDictionary),
  "pt-BR": () => import("./locales/pt-BR.core").then((m) => m.ptBRCore as unknown as I18nDictionary),
  ko: () => import("./locales/ko.core").then((m) => m.koCore as unknown as I18nDictionary),
  de: () => import("./locales/de.core").then((m) => m.deCore as unknown as I18nDictionary),
  "zh-CN": () => import("./locales/zh-CN.core").then((m) => m.zhCNCore as unknown as I18nDictionary),
  "zh-TW": () => import("./locales/zh-TW.core").then((m) => m.zhTWCore as unknown as I18nDictionary),
  fr: () => import("./locales/fr.core").then((m) => m.frCore as unknown as I18nDictionary),
  it: () => import("./locales/it.core").then((m) => m.itCore as unknown as I18nDictionary),
  tr: () => import("./locales/tr.core").then((m) => m.trCore as unknown as I18nDictionary),
  ru: () => import("./locales/ru.core").then((m) => m.ruCore as unknown as I18nDictionary),
};

export type NamespaceLoaderMap = Record<DeferredI18nNamespace, () => Promise<I18nDictionary>>;

/** Per-domain deferred namespace loaders; each emits an independent cacheable chunk. */
export const namespaceLocaleLoaders: Record<DokodLocale, NamespaceLoaderMap> = {
  en: {
    accountCenter: () => import("./locales/en.accountCenter").then((m) => m.enAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/en.computers").then((m) => m.enComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/en.workspaces").then((m) => m.enWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/en.automations").then((m) => m.enAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/en.drive").then((m) => m.enDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/en.assistantSettings").then((m) => m.enAssistantSettings as unknown as I18nDictionary),
  },
  ja: {
    accountCenter: () => import("./locales/ja.accountCenter").then((m) => m.jaAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/ja.computers").then((m) => m.jaComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/ja.workspaces").then((m) => m.jaWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/ja.automations").then((m) => m.jaAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/ja.drive").then((m) => m.jaDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/ja.assistantSettings").then((m) => m.jaAssistantSettings as unknown as I18nDictionary),
  },
  es: {
    accountCenter: () => import("./locales/es.accountCenter").then((m) => m.esAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/es.computers").then((m) => m.esComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/es.workspaces").then((m) => m.esWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/es.automations").then((m) => m.esAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/es.drive").then((m) => m.esDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/es.assistantSettings").then((m) => m.esAssistantSettings as unknown as I18nDictionary),
  },
  "pt-BR": {
    accountCenter: () => import("./locales/pt-BR.accountCenter").then((m) => m.ptBRAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/pt-BR.computers").then((m) => m.ptBRComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/pt-BR.workspaces").then((m) => m.ptBRWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/pt-BR.automations").then((m) => m.ptBRAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/pt-BR.drive").then((m) => m.ptBRDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/pt-BR.assistantSettings").then((m) => m.ptBRAssistantSettings as unknown as I18nDictionary),
  },
  ko: {
    accountCenter: () => import("./locales/ko.accountCenter").then((m) => m.koAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/ko.computers").then((m) => m.koComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/ko.workspaces").then((m) => m.koWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/ko.automations").then((m) => m.koAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/ko.drive").then((m) => m.koDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/ko.assistantSettings").then((m) => m.koAssistantSettings as unknown as I18nDictionary),
  },
  de: {
    accountCenter: () => import("./locales/de.accountCenter").then((m) => m.deAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/de.computers").then((m) => m.deComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/de.workspaces").then((m) => m.deWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/de.automations").then((m) => m.deAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/de.drive").then((m) => m.deDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/de.assistantSettings").then((m) => m.deAssistantSettings as unknown as I18nDictionary),
  },
  "zh-CN": {
    accountCenter: () => import("./locales/zh-CN.accountCenter").then((m) => m.zhCNAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/zh-CN.computers").then((m) => m.zhCNComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/zh-CN.workspaces").then((m) => m.zhCNWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/zh-CN.automations").then((m) => m.zhCNAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/zh-CN.drive").then((m) => m.zhCNDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/zh-CN.assistantSettings").then((m) => m.zhCNAssistantSettings as unknown as I18nDictionary),
  },
  "zh-TW": {
    accountCenter: () => import("./locales/zh-TW.accountCenter").then((m) => m.zhTWAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/zh-TW.computers").then((m) => m.zhTWComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/zh-TW.workspaces").then((m) => m.zhTWWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/zh-TW.automations").then((m) => m.zhTWAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/zh-TW.drive").then((m) => m.zhTWDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/zh-TW.assistantSettings").then((m) => m.zhTWAssistantSettings as unknown as I18nDictionary),
  },
  fr: {
    accountCenter: () => import("./locales/fr.accountCenter").then((m) => m.frAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/fr.computers").then((m) => m.frComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/fr.workspaces").then((m) => m.frWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/fr.automations").then((m) => m.frAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/fr.drive").then((m) => m.frDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/fr.assistantSettings").then((m) => m.frAssistantSettings as unknown as I18nDictionary),
  },
  it: {
    accountCenter: () => import("./locales/it.accountCenter").then((m) => m.itAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/it.computers").then((m) => m.itComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/it.workspaces").then((m) => m.itWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/it.automations").then((m) => m.itAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/it.drive").then((m) => m.itDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/it.assistantSettings").then((m) => m.itAssistantSettings as unknown as I18nDictionary),
  },
  tr: {
    accountCenter: () => import("./locales/tr.accountCenter").then((m) => m.trAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/tr.computers").then((m) => m.trComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/tr.workspaces").then((m) => m.trWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/tr.automations").then((m) => m.trAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/tr.drive").then((m) => m.trDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/tr.assistantSettings").then((m) => m.trAssistantSettings as unknown as I18nDictionary),
  },
  ru: {
    accountCenter: () => import("./locales/ru.accountCenter").then((m) => m.ruAccountCenter as unknown as I18nDictionary),
    computers: () => import("./locales/ru.computers").then((m) => m.ruComputers as unknown as I18nDictionary),
    workspaces: () => import("./locales/ru.workspaces").then((m) => m.ruWorkspaces as unknown as I18nDictionary),
    automations: () => import("./locales/ru.automations").then((m) => m.ruAutomations as unknown as I18nDictionary),
    drive: () => import("./locales/ru.drive").then((m) => m.ruDrive as unknown as I18nDictionary),
    assistantSettings: () => import("./locales/ru.assistantSettings").then((m) => m.ruAssistantSettings as unknown as I18nDictionary),
  },
};

export function namespacesForPathname(pathname: string, search = ""): DeferredI18nNamespace[] {
  const normalizedPathname = stripWorkbenchPrefix(pathname);
  const needed = new Set<DeferredI18nNamespace>();
  if (normalizedPathname.startsWith("/drive")) needed.add("drive");
  if (normalizedPathname === "/usage") {
    needed.add("accountCenter");
    needed.add("automations");
  }
  if (normalizedPathname.startsWith("/automations")) {
    needed.add("automations");
    needed.add("assistantSettings");
  }
  if (normalizedPathname.startsWith("/channels")) needed.add("assistantSettings");
  if (normalizedPathname.startsWith("/workspaces")) needed.add("workspaces");
  if (normalizedPathname.startsWith("/computers")) {
    needed.add("computers");
    needed.add("assistantSettings");
  }
  if (normalizedPathname.startsWith("/extensions")) {
    needed.add("computers");
    needed.add("drive");
  }
  if (
    pathname.startsWith("/custom-mcp/callback") ||
    pathname.startsWith("/connectors/mcp-callback")
  ) {
    needed.add("computers");
  }
  const effectiveSearch = search || (typeof window !== "undefined" ? window.location.search : "");
  if (effectiveSearch.includes("assistantSettings=")) {
    needed.add("computers");
    needed.add("workspaces");
    needed.add("assistantSettings");
  }
  return [...needed];
}
