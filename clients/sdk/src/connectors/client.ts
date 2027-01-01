import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import {
  type AuthorizationReturnTarget,
  parseAuthorizationReturnTarget,
  returnTargetBody,
} from "../authorization-return.js";

export interface ConnectorAccount {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly handle: string;
  readonly state: string;
  readonly isDefault: boolean;
  readonly redirectUrl: string;
  readonly expiresAt: string;
  readonly errorCode: string;
}

export interface AccountConnector {
  readonly key: string;
  readonly enabled: boolean;
  readonly updatedAt: string;
  readonly displayName: string;
  readonly description: string;
  readonly iconUrl: string;
  readonly implementation: string;
  readonly authorizationKind: string;
  readonly accounts: readonly ConnectorAccount[];
}

export interface ConnectorDirectoryItem {
  readonly key: string;
  readonly displayName: string;
  readonly description: string;
  readonly iconUrl: string;
  readonly implementation: string;
  readonly authorizationKind: string;
  readonly categories: readonly string[];
  readonly enabled: boolean;
  readonly hasHostPackage: boolean;
  readonly accounts: readonly ConnectorAccount[];
}

export interface ConnectorDirectoryPage {
  readonly items: readonly ConnectorDirectoryItem[];
  readonly categories: readonly string[];
  readonly categoryCounts: Readonly<Record<string, number>>;
  readonly nextCursor: string;
  readonly total: number;
  readonly dynamicCatalogUnavailable: boolean;
}

export interface ConnectorDirectoryQuery {
  q?: string;
  category?: string;
  /** Only these connector keys, whatever their source. */
  keys?: readonly string[];
  cursor?: string;
  limit?: number;
  overview?: boolean;
  overviewCategoryLimit?: number;
}

export interface ConnectorRequestDetail {
  readonly id: string;
  readonly threadId: string;
  readonly query: string;
  readonly selectedKey: string;
  /** pending, dismissed, connected, continued, continuation_failed, expired. */
  readonly state: string;
  readonly acceptedInputId: string;
  readonly continuationError: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly connector: ConnectorDirectoryItem | null;
  readonly requiredScopes: readonly string[];
  readonly targetAuthorizationId: string;
}

export interface BeginAuthorizationOptions {
  readonly label?: string;
  readonly addNew?: boolean;
  readonly reconnectAuthorizationId?: string;
  readonly token?: string;
  readonly requiredScopes?: readonly string[];
  /**
   * Where the browser returns after authorizing; the web workbench omits it.
   * Saved only when this creates an authorization link: reusing a pending
   * link keeps the target it was created with.
   */
  readonly returnTarget?: AuthorizationReturnTarget;
}

/** A remote MCP account whose OAuth completed and the return target its link was created with. */
export interface CompletedConnectorAuthorization extends ConnectorAccount {
  readonly returnTarget: AuthorizationReturnTarget;
}

/**
 * Account Connector operations. Toggling a connector does not trigger
 * extension alignment; enabling or authorizing a connector asynchronously
 * continues any pending connector request waiting on it.
 */
export function createConnectorClient({ api }: DokodTransport<"connector">) {
  async function authorization(pending: unknown, write = false) {
    const row = parseAccount(await pending);
    if (!row || !row.key) throw invalidResponse(write);
    return row;
  }
  function parseConnectorRequestDetail(row: ConnectorRequestDetail, write: boolean): ConnectorRequestDetail {
    if (!row.id || !row.state) throw invalidResponse(write);
    return {
      id: row.id, state: row.state, threadId: asString(row.threadId), query: asString(row.query),
      selectedKey: asString(row.selectedKey), acceptedInputId: asString(row.acceptedInputId),
      continuationError: asString(row.continuationError), createdAt: asString(row.createdAt),
      expiresAt: asString(row.expiresAt), connector: row.connector?.key ? parseDirectoryItem(row.connector) : null,
      requiredScopes: Array.isArray(row.requiredScopes)
        ? row.requiredScopes.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        : [],
      targetAuthorizationId: asString(row.targetAuthorizationId),
    };
  }
  return {
    async connectorRequest(id: string, signal: AbortSignal): Promise<ConnectorRequestDetail> {
      const row = await api.getConnectorRequest<ConnectorRequestDetail>(signal, { path: { id } });
      return parseConnectorRequestDetail(row, false);
    },
    async selectForRequest(id: string, threadId: string, key: string, signal: AbortSignal) {
      await api.selectConnectorForRequest(signal, { path: { id }, body: { threadId, key } });
    },
    async dismissRequest(id: string, signal: AbortSignal): Promise<ConnectorRequestDetail> {
      const row = await api.dismissConnectorRequest<ConnectorRequestDetail>(signal, { path: { id }, body: {} });
      return parseConnectorRequestDetail(row, true);
    },
    async listAuthorizations(key: string, signal: AbortSignal) {
      const row = await api.listConnectorAuthorizations(signal, { path: { key } });
      if (row.accounts !== undefined && !Array.isArray(row.accounts)) throw invalidResponse(false);
      return parseAccounts(row.accounts, key);
    },
    beginAuthorization: (key: string, signal: AbortSignal, options: BeginAuthorizationOptions = {}) =>
      authorization(
        api.beginConnectorAuthorizationByKey(signal, {
          path: { key },
          body: {
            ...(options.label ? { label: options.label } : {}),
            ...(options.addNew ? { addNew: true } : {}),
            ...(options.reconnectAuthorizationId ? { reconnectAuthorizationId: options.reconnectAuthorizationId } : {}),
            ...(options.token ? { token: options.token } : {}),
            ...(options.requiredScopes?.length ? { requiredScopes: [...options.requiredScopes] } : {}),
            ...returnTargetBody(options.returnTarget),
          },
        }),
        true,
      ),
    async completeMCPAuthorization(
      body: { state: string; code: string; error: string },
      signal: AbortSignal,
    ): Promise<CompletedConnectorAuthorization> {
      const value = await api.completeConnectorMCPAuthorization(signal, { body });
      const account = await authorization(value, true);
      return { ...account, returnTarget: parseAuthorizationReturnTarget(value?.returnTarget) };
    },
    refreshAuthorization: (id: string, signal: AbortSignal) =>
      authorization(api.refreshConnectorAuthorization(signal, { path: { id }, body: {} }), true),
    disconnectAuthorization: (id: string, signal: AbortSignal) =>
      authorization(api.disconnectConnectorAuthorization(signal, { path: { id }, body: {} }), true),
    setDefaultAuthorization: (id: string, signal: AbortSignal) =>
      authorization(api.setDefaultConnectorAuthorization(signal, { path: { id }, body: {} }), true),
    updateAuthorizationLabel: (id: string, label: string, signal: AbortSignal) =>
      authorization(api.updateConnectorAuthorization(signal, { path: { id }, body: { label } }), true),
    async list(signal: AbortSignal): Promise<AccountConnector[]> {
      const value = await api.listAccountConnectors(signal);
      if (!Array.isArray(value.connectors ?? [])) throw invalidResponse(false);
      return (value.connectors ?? []).map(item => parseAccountConnector(item, false));
    },
    async setEnabled(
      key: string,
      enabled: boolean,
      signal: AbortSignal,
    ): Promise<AccountConnector> {
      return parseAccountConnector(
        await api.setAccountConnector(signal, { path: { key }, body: { enabled } }),
        true,
      );
    },
    async directory(
      query: ConnectorDirectoryQuery,
      signal: AbortSignal,
    ): Promise<ConnectorDirectoryPage> {
      const value = await api.listConnectorDirectory(signal, {
        query: {
          q: query.q?.trim() || undefined,
          category: query.category || undefined,
          keys: query.keys,
          cursor: query.cursor || undefined,
          limit: query.limit && query.limit > 0 ? query.limit : undefined,
          overview: query.overview || undefined,
          overviewCategoryLimit:
            query.overview && query.overviewCategoryLimit && query.overviewCategoryLimit > 0
              ? query.overviewCategoryLimit
              : undefined,
        },
      });
      return parseDirectoryPage(value);
    },
  };
}

export type ConnectorClient = ReturnType<typeof createConnectorClient>;

function invalidResponse(write = false): DokodClientError {
  return new DokodClientError("Invalid connector response", 200, "INVALID_RESPONSE", write);
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function parseAccount(value: unknown, fallbackKey = ""): ConnectorAccount | null {
  const v = value as Record<string, unknown> | undefined;
  if (!v || typeof v.id !== "string" || !v.id || typeof v.state !== "string" || !v.state) {
    return null;
  }
  const redirectUrl = asString(v.redirectUrl);
  return {
    id: v.id,
    key: asString(v.key) || fallbackKey,
    label: asString(v.label),
    handle: asString(v.handle),
    state: v.state,
    isDefault: v.isDefault === true,
    redirectUrl: redirectUrl.startsWith("https://") ? redirectUrl : "",
    expiresAt: asString(v.expiresAt),
    errorCode: asString(v.errorCode),
  };
}

function parseAccounts(value: unknown, fallbackKey = ""): ConnectorAccount[] {
  if (!Array.isArray(value)) return [];
  const out: ConnectorAccount[] = [];
  for (const item of value) {
    const parsed = parseAccount(item, fallbackKey);
    if (parsed) out.push(parsed);
  }
  return out;
}

function safeIconUrl(value: unknown): string {
  const raw = asString(value);
  return raw.startsWith("https://") || raw.startsWith("data:image/svg+xml,") ? raw : "";
}

function parseAccountConnector(value: unknown, write = false): AccountConnector {
  const v = value as Record<string, unknown> | undefined;
  if (!v || typeof v.key !== "string" || !v.key) throw invalidResponse(write);
  return {
    key: v.key,
    enabled: v.enabled === true,
    updatedAt: asString(v.updatedAt),
    displayName: asString(v.displayName).trim(),
    description: asString(v.description),
    iconUrl: safeIconUrl(v.iconUrl),
    implementation: asString(v.implementation),
    authorizationKind: asString(v.authorizationKind),
    accounts: parseAccounts(v.accounts, v.key),
  };
}

function parseDirectoryItem(value: unknown): ConnectorDirectoryItem {
  const v = value as Record<string, unknown> | undefined;
  if (!v || typeof v.key !== "string" || !v.key) throw invalidResponse(false);
  const implementation = asString(v.implementation);
  return {
    key: v.key,
    displayName: asString(v.displayName).trim() || v.key,
    description: asString(v.description),
    iconUrl: safeIconUrl(v.iconUrl),
    implementation,
    authorizationKind: asString(v.authorizationKind),
    categories: Array.isArray(v.categories)
      ? v.categories.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : [],
    enabled: v.enabled === true,
    hasHostPackage: v.hasHostPackage === true,
    accounts: parseAccounts(v.accounts, v.key),
  };
}

function parseDirectoryPage(value: unknown): ConnectorDirectoryPage {
  const v = value as Record<string, unknown>;
  const categoryCounts: Record<string, number> = {};
  if (v.categoryCounts && typeof v.categoryCounts === "object") {
    for (const [k, count] of Object.entries(v.categoryCounts as Record<string, unknown>)) {
      if (k.trim() && typeof count === "number" && Number.isFinite(count) && count >= 0) {
        categoryCounts[k] = count;
      }
    }
  }
  return {
    items: Array.isArray(v.items) ? v.items.map(parseDirectoryItem) : [],
    categories: Array.isArray(v.categories)
      ? v.categories.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : [],
    categoryCounts,
    nextCursor: asString(v.nextCursor),
    total: typeof v.total === "number" && Number.isFinite(v.total) ? v.total : 0,
    dynamicCatalogUnavailable: v.dynamicCatalogUnavailable === true,
  };
}
