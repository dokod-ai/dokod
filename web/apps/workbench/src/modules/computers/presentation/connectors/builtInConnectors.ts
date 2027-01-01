import type { FeishuIntegrations } from "../../contract";
import { matchesConnector, type ConnectorReference } from "../../domain/connectorGuidance";
import { getDokodLocale, t } from "../../../../i18n";
import {
  INTEGRATION_TARGET_LOCALES,
  sortByLocaleAffinity,
} from "../../../../shared/localeAffinity";

export const GITHUB_DISPLAY_NAME = "GitHub";
export const GITHUB_ICON_URL = "https://logos.composio.dev/api/github";
export function githubDescription(): string {
  return t("computers.connectors.builtIn.githubDescription");
}
export const GITHUB_CONNECTION_SEARCH_TEXT =
  "github github-connection gh cli pr issue actions repository git 仓库";

export function feishuDisplayName(): string {
  return t("computers.connectors.builtIn.feishuDisplayName");
}
export const FEISHU_ICON_URL = "https://logos.composio.dev/api/lark";
export function feishuDescription(): string {
  return t("computers.connectors.builtIn.feishuDescription");
}
export const FEISHU_SEARCH_TEXT = "feishu 飞书 飞书文档 文档 表格 知识库 消息 日历";

export const LARK_DISPLAY_NAME = "Lark";
export const LARK_ICON_URL = "https://logos.composio.dev/api/lark";
export function larkDescription(): string {
  return t("computers.connectors.builtIn.larkDescription");
}
export const LARK_SEARCH_TEXT = "lark feishu 飞书 docs calendar sheets wiki messages";

export const SECTION_PREVIEW_LIMIT = 4;

const CATEGORY_LABEL_KEYS: Record<string, string> = {
  "developer tools": "computers.connectors.categories.developerTools",
  "developer": "computers.connectors.categories.developerTools",
  "development": "computers.connectors.categories.developerTools",
  "devops": "computers.connectors.categories.devops",
  "analytics": "computers.connectors.categories.analytics",
  "analytics & bi": "computers.connectors.categories.analytics",
  "data & analytics": "computers.connectors.categories.analytics",
  "marketing": "computers.connectors.categories.marketing",
  "marketing automation": "computers.connectors.categories.marketing",
  "advertising": "computers.connectors.categories.advertising",
  "artificial intelligence": "computers.connectors.categories.ai",
  "ai": "computers.connectors.categories.ai",
  "ai & ml": "computers.connectors.categories.ai",
  "machine learning": "computers.connectors.categories.ai",
  "documents": "computers.connectors.categories.documents",
  "document": "computers.connectors.categories.documents",
  "docs": "computers.connectors.categories.documents",
  "documentation": "computers.connectors.categories.documents",
  "knowledge management": "computers.connectors.categories.knowledgeManagement",
  "notes": "computers.connectors.categories.notes",
  "productivity": "computers.connectors.categories.productivity",
  "productivity & projects": "computers.connectors.categories.productivity",
  "collaboration": "computers.connectors.categories.collaboration",
  "communication": "computers.connectors.categories.communication",
  "messaging": "computers.connectors.categories.communication",
  "instant messaging": "computers.connectors.categories.communication",
  "chat": "computers.connectors.categories.communication",
  "team chat": "computers.connectors.categories.communication",
  "video conferencing": "computers.connectors.categories.communication",
  "meetings": "computers.connectors.categories.communication",
  "project management": "computers.connectors.categories.projectManagement",
  "task management": "computers.connectors.categories.taskManagement",
  "issue tracking": "computers.connectors.categories.issueTracking",
  "design": "computers.connectors.categories.design",
  "design & creative": "computers.connectors.categories.design",
  "ui/ux": "computers.connectors.categories.design",
  "crm": "computers.connectors.categories.crm",
  "sales": "computers.connectors.categories.sales",
  "sales & crm": "computers.connectors.categories.salesCrm",
  "customer support": "computers.connectors.categories.support",
  "support": "computers.connectors.categories.support",
  "helpdesk": "computers.connectors.categories.support",
  "finance": "computers.connectors.categories.finance",
  "finance & accounting": "computers.connectors.categories.finance",
  "accounting": "computers.connectors.categories.finance",
  "payments": "computers.connectors.categories.payments",
  "billing": "computers.connectors.categories.billing",
  "e-commerce": "computers.connectors.categories.ecommerce",
  "ecommerce": "computers.connectors.categories.ecommerce",
  "commerce": "computers.connectors.categories.ecommerce",
  "commerce & payments": "computers.connectors.categories.ecommerce",
  "social media": "computers.connectors.categories.socialMedia",
  "social": "computers.connectors.categories.social",
  "database": "computers.connectors.categories.database",
  "databases": "computers.connectors.categories.database",
  "data": "computers.connectors.categories.data",
  "cloud": "computers.connectors.categories.cloud",
  "cloud storage": "computers.connectors.categories.cloudStorage",
  "file storage": "computers.connectors.categories.fileStorage",
  "storage": "computers.connectors.categories.cloudStorage",
  "security": "computers.connectors.categories.security",
  "email": "computers.connectors.categories.email",
  "calendar": "computers.connectors.categories.calendar",
  "scheduling": "computers.connectors.categories.calendar",
  "automation": "computers.connectors.categories.automation",
  "workflow": "computers.connectors.categories.workflow",
  "search": "computers.connectors.categories.search",
  "web": "computers.connectors.categories.web",
  "hr": "computers.connectors.categories.hr",
  "human resources": "computers.connectors.categories.hr",
  "recruiting": "computers.connectors.categories.recruiting",
  "education": "computers.connectors.categories.education",
  "video": "computers.connectors.categories.video",
  "audio": "computers.connectors.categories.audio",
  "media": "computers.connectors.categories.media",
  "cms": "computers.connectors.categories.cms",
  "content": "computers.connectors.categories.cms",
  "news": "computers.connectors.categories.news",
  "business": "computers.connectors.categories.business",
  "enterprise": "computers.connectors.categories.business",
  "business intelligence": "computers.connectors.categories.businessIntelligence",
  "images & design": "computers.connectors.categories.imagesDesign",
  "ai web scraping": "computers.connectors.categories.aiWebScraping",
  "ai agents": "computers.connectors.categories.aiAgents",
  "ai content generation": "computers.connectors.categories.aiContentGeneration",
  "ai & machine learning": "computers.connectors.categories.ai",
  "email newsletters": "computers.connectors.categories.emailNewsletters",
  "file management": "computers.connectors.categories.fileManagement",
  "file management & storage": "computers.connectors.categories.fileManagement",
  "document & file management": "computers.connectors.categories.fileManagement",
  "content & files": "computers.connectors.categories.fileManagement",
  "ai document extraction": "computers.connectors.categories.aiDocumentExtraction",
  "web scraping": "computers.connectors.categories.webScraping",
  "web scraping & browser": "computers.connectors.categories.webScraping",
  "web scraping & browser automation": "computers.connectors.categories.webScraping",
  "web scraping & browsing": "computers.connectors.categories.webScraping",
  "ai chatbots": "computers.connectors.categories.aiChatbots",
  "social media marketing": "computers.connectors.categories.socialMediaMarketing",
  "hr & recruiting": "computers.connectors.categories.hr",
  "hr talent & recruiting": "computers.connectors.categories.hrTalentRecruiting",
  "hr talent & recruitment": "computers.connectors.categories.hrTalentRecruiting",
  "other": "computers.connectors.categories.other",
};

const CONNECTOR_NAME_KEYS: Readonly<Record<string, string>> = {
  "tencent-docs": "computers.connectors.catalog.tencentDocs.name",
};

const CONNECTOR_DESCRIPTION_KEYS: Readonly<Record<string, string>> = {
  atlassian: "computers.connectors.catalog.atlassian.description",
  cloudflare: "computers.connectors.catalog.cloudflare.description",
  linear: "computers.connectors.catalog.linear.description",
  monday: "computers.connectors.catalog.monday.description",
  notion: "computers.connectors.catalog.notion.description",
  paypal: "computers.connectors.catalog.paypal.description",
  posthog: "computers.connectors.catalog.posthog.description",
  stripe: "computers.connectors.catalog.stripe.description",
  supabase: "computers.connectors.catalog.supabase.description",
  "tencent-docs": "computers.connectors.catalog.tencentDocs.description",
  googlesuper: "computers.connectors.catalog.googlesuper.description",
  outlook: "computers.connectors.catalog.outlook.description",
  slack: "computers.connectors.catalog.slack.description",
  figma: "computers.connectors.catalog.figma.description",
  canva: "computers.connectors.catalog.canva.description",
  intercom: "computers.connectors.catalog.intercom.description",
};

function translateWithFallback(i18nKey: string | undefined, fallback: string): string {
  if (!i18nKey) return fallback;
  const translated = t(i18nKey);
  return translated && translated !== i18nKey ? translated : fallback;
}

export function connectorDisplayName(key: string, fallback: string): string {
  return translateWithFallback(CONNECTOR_NAME_KEYS[key], fallback);
}

export function connectorDescription(key: string, fallback: string): string {
  return translateWithFallback(CONNECTOR_DESCRIPTION_KEYS[key], fallback);
}

/** The directory's categories people browse by, as the server names them; every other one is found by searching. */
const MAIN_CATEGORIES: ReadonlySet<string> = new Set([
  "Developer Tools",
  "Artificial Intelligence",
  "Data & Analytics",
  "Productivity & Projects",
  "Content & Files",
  "Communication",
  "Marketing",
  "Sales & CRM",
  "Design",
  "Commerce & Payments",
]);

export const isMainCategory = (category: string): boolean => MAIN_CATEGORIES.has(category);

/** The main category a connector is listed under; undefined when it has none. */
export const mainCategory = (categories: readonly string[]): string | undefined => categories.find(isMainCategory);

const CATEGORY_WORD_OVERRIDES: Record<string, string> = {
  ai: "AI",
  api: "API",
  apis: "APIs",
  b2b: "B2B",
  b2c: "B2C",
  bi: "BI",
  "ci/cd": "CI/CD",
  cms: "CMS",
  crm: "CRM",
  devops: "DevOps",
  ecommerce: "E-commerce",
  "e-commerce": "E-commerce",
  erp: "ERP",
  hr: "HR",
  iot: "IoT",
  it: "IT",
  llm: "LLM",
  llms: "LLMs",
  ml: "ML",
  nosql: "NoSQL",
  pr: "PR",
  saas: "SaaS",
  seo: "SEO",
  sms: "SMS",
  sql: "SQL",
  "ui/ux": "UI/UX",
  ux: "UX",
  vpn: "VPN",
};

const CATEGORY_MINOR_WORDS = new Set(["and", "or", "of", "for", "in", "to", "on", "the", "a", "an"]);

export function formatCategoryLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const normalized = trimmed.toLowerCase().replace(/[,_-]+/g, " ").replace(/\s+/g, " ");
  const normalizedKey = CATEGORY_LABEL_KEYS[normalized];
  if (normalizedKey) return t(normalizedKey);
  const rawLower = trimmed.toLowerCase();
  const rawKey = CATEGORY_LABEL_KEYS[rawLower];
  if (rawKey) return t(rawKey);
  return trimmed
    .split(/\s+/)
    .map((word, index) => {
      if (word === "&" || word === "/" || word === "-") return word;
      const lower = word.toLowerCase();
      if (CATEGORY_WORD_OVERRIDES[lower]) return CATEGORY_WORD_OVERRIDES[lower];
      if (index > 0 && CATEGORY_MINOR_WORDS.has(lower)) return lower;
      if (word.includes("-")) {
        return word
          .split("-")
          .map((part) => {
            const pLower = part.toLowerCase();
            return CATEGORY_WORD_OVERRIDES[pLower] ?? (part ? part[0].toUpperCase() + part.slice(1) : "");
          })
          .join("-");
      }
      return word[0].toUpperCase() + word.slice(1);
    })
    .join(" ");
}

const SEARCH_NOISE_WORDS = new Set([
  "a", "an", "app", "apps", "and", "connect", "connector", "connectors", "for",
  "i", "in", "is", "mcp", "my", "need", "of", "on", "or", "service", "services",
  "something", "that", "the", "to", "tool", "tools", "use", "want", "with",
]);

function stemEnglishWord(word: string): string {
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") && /^[a-z0-9]+$/.test(word)) {
    return word.slice(0, -1);
  }
  return word;
}

export function searchQueryWords(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(stemEnglishWord);
  const meaningful = words.filter((word) => !SEARCH_NOISE_WORDS.has(word));
  return meaningful.length > 0 ? meaningful : words;
}

export function matchesSearchText(query: string, ...parts: readonly string[]): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = parts.join(" ").toLowerCase();
  if (haystack.includes(needle)) return true;
  const words = searchQueryWords(needle);
  return words.length > 0 && words.every((word) => haystack.includes(word));
}

export type HostedBuiltInKind = "github" | "feishu" | "lark";

export function selectVisibleHostedBuiltIns(params: {
  githubAvailable: boolean;
  hasFeishuIntegrations: boolean;
  locale?: string;
  guidance?: ConnectorReference;
  guidanceEdited: boolean;
  query: string;
  category: string;
}): HostedBuiltInKind[] {
  const {
    githubAvailable,
    hasFeishuIntegrations,
    locale = getDokodLocale(),
    guidance,
    guidanceEdited,
    query,
    category,
  } = params;
  const out: HostedBuiltInKind[] = [];

  const matches = (
    key: string,
    displayName: string,
    searchText: string,
  ): boolean => {
    if (guidance) {
      if (guidanceEdited) return matchesSearchText(query, searchText);
      return matchesConnector(guidance, key, displayName);
    }
    return category === "" && matchesSearchText(query, searchText);
  };

  if (githubAvailable && matches("github-connection", GITHUB_DISPLAY_NAME, GITHUB_CONNECTION_SEARCH_TEXT)) {
    out.push("github");
  }
  if (hasFeishuIntegrations) {
    if (matches("lark", LARK_DISPLAY_NAME, LARK_SEARCH_TEXT)) {
      out.push("lark");
    }
    if (matches("feishu", feishuDisplayName(), FEISHU_SEARCH_TEXT)) {
      out.push("feishu");
    }
  }
  return sortByLocaleAffinity(out, locale, (kind) => INTEGRATION_TARGET_LOCALES[kind]);
}

export function selectManagedHostedBuiltIns(params: {
  githubManaged: boolean;
  feishuIntegrations?: FeishuIntegrations;
}): HostedBuiltInKind[] {
  const out: HostedBuiltInKind[] = [];
  if (params.githubManaged) out.push("github");
  if (params.feishuIntegrations?.feishu.connected) out.push("feishu");
  if (params.feishuIntegrations?.lark.connected) out.push("lark");
  return out;
}
