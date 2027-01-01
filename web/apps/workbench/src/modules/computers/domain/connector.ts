import type {
  AccountConnector,
  BeginAuthorizationOptions,
  ConnectorAccount,
  ConnectorDirectoryItem,
  ConnectorDirectoryPage,
  ConnectorDirectoryQuery,
  ConnectorRequestDetail,
} from "@dokod/sdk";
import { compareLocaleStrings, t } from "../../../i18n";
import {
  INTEGRATION_TARGET_LOCALES,
  sortByLocaleAffinity,
} from "../../../shared/localeAffinity";

export type {
  AccountConnector,
  BeginAuthorizationOptions,
  ConnectorAccount,
  ConnectorDirectoryItem,
  ConnectorDirectoryPage,
  ConnectorDirectoryQuery,
  ConnectorRequestDetail,
};

export const MAX_ACCOUNTS_PER_CONNECTOR = 5;

/**
 * Directory connectors fetched alongside overview so the featured section never
 * depends on pagination. Display order comes from `featuredConnectorOrder`.
 */
export const FEATURED_CONNECTOR_KEYS: readonly string[] = [
  "googlesuper",
  "outlook",
  "slack",
  "notion",
  "linear",
  "figma",
  "atlassian",
  "canva",
  "cloudflare",
  "intercom",
  "monday",
  "paypal",
  "posthog",
  "stripe",
  "supabase",
  "tencent-docs",
  "feishu",
];

const FEATURED_CONNECTOR_KEY_SET = new Set<string>(FEATURED_CONNECTOR_KEYS);

const DEFAULT_FEATURED_ORDER: readonly string[] = [
  "github",
  "googlesuper",
  "outlook",
  "slack",
  "notion",
  "linear",
  "figma",
  "atlassian",
  "canva",
  "cloudflare",
  "intercom",
  "monday",
  "paypal",
  "posthog",
  "stripe",
  "supabase",
  "lark",
  "feishu",
  "tencent-docs",
];

export function isFeaturedConnectorKey(key: string): boolean {
  return FEATURED_CONNECTOR_KEY_SET.has(key);
}

/**
 * Display order for the discover page's featured section (combining hosted
 * built-in cards and featured directory connectors) for the active locale.
 */
export function featuredConnectorOrder(locale: string): readonly string[] {
  return sortByLocaleAffinity(
    DEFAULT_FEATURED_ORDER,
    locale,
    (key) => INTEGRATION_TARGET_LOCALES[key],
  );
}

export function connectorAccountDisplayName(
  account: Pick<ConnectorAccount, "id" | "label" | "handle">,
  index?: number,
): string {
  const label = account.label.trim();
  const handle = account.handle.trim();
  if (label && handle && label.toLowerCase() !== handle.toLowerCase()) {
    return `${label} (${handle})`;
  }
  if (label) return label;
  if (handle) return handle;
  if (typeof index === "number") {
    return t("computers.connectors.accountFallback", { index: index + 1 });
  }
  return account.id.slice(0, 8);
}

export interface AccountConnectorRow {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly iconUrl: string;
  readonly implementation: string;
  readonly authorizationKind: string;
  readonly enabled: boolean;
  readonly accounts: readonly ConnectorAccount[];
}

export function accountConnectorRows(input: {
  readonly directoryItems: readonly ConnectorDirectoryItem[];
  readonly accountConnectors: readonly AccountConnector[];
}): AccountConnectorRow[] {
  const byKey = new Map(input.directoryItems.map((item) => [item.key, item]));
  const rows: AccountConnectorRow[] = [];
  for (const item of input.accountConnectors) {
    if (!item.enabled) continue;
    const dir = byKey.get(item.key);
    const authorizationKind = item.authorizationKind || dir?.authorizationKind || "";
    rows.push({
      key: item.key,
      name: item.displayName || dir?.displayName || item.key,
      description: item.description || dir?.description || "",
      iconUrl: item.iconUrl || dir?.iconUrl || "",
      implementation: item.implementation || dir?.implementation || "",
      authorizationKind,
      enabled: true,
      accounts: item.accounts.length > 0 ? item.accounts : (dir?.accounts ?? []),
    });
  }
  return rows.sort((left, right) => compareLocaleStrings(left.name, right.name));
}

export function enabledConnectorKeys(
  items: readonly AccountConnector[],
): ReadonlySet<string> {
  return new Set(items.filter((item) => item.enabled).map((item) => item.key));
}

export function isNoAuthConnector(item: {
  readonly authorizationKind?: string;
}): boolean {
  return item.authorizationKind === "none";
}

export function isTokenAuthorization(authorizationKind: string): boolean {
  return authorizationKind === "mcp_token";
}

export function needsOAuthAuthorization(authorizationKind: string): boolean {
  return authorizationKind === "composio" || authorizationKind === "mcp_oauth";
}

export function needsAccountAuthorization(authorizationKind: string): boolean {
  return needsOAuthAuthorization(authorizationKind) || isTokenAuthorization(authorizationKind);
}

export type AuthorizationView =
  | "connected"
  | "pending"
  | "revoking"
  | "failed"
  | "missing";

export function authorizationView(
  value: ConnectorAccount | null,
): AuthorizationView {
  switch (value?.state) {
    case "connected":
      return "connected";
    case "creating":
    case "pending":
      return "pending";
    case "revoking":
      return "revoking";
    case "failed":
      return "failed";
    default:
      return "missing";
  }
}

export function isConnectorRequestContinued(
  req: Pick<ConnectorRequestDetail, "state">,
): boolean {
  return req.state === "continued";
}
