import type { DokodTransport } from "../transport/client.js";
import { DokodClientError } from "../transport/errors.js";
import {
  type AuthorizationReturnTarget,
  parseAuthorizationReturnTarget,
  returnTargetBody,
} from "../authorization-return.js";

export type CustomMCPTransport = "auto" | "streamable_http" | "sse";
export type CustomMCPAuthMode = "oauth" | "api_key" | "none";
export interface CustomMCPProbe {
  displayName: string;
  resolvedTransport: string;
  toolCount: number;
  authRequired: boolean;
  oauthAvailable: boolean;
  requiresClientId: boolean;
}

export type CustomMCPStatus =
  | "disconnected"
  | "needs_authorization"
  | "connected"
  | "reauthorization_required"
  | "failed";
export type CustomMCPRequestState = "pending" | "approved" | "dismissed" | "expired";

export interface CustomMCPToolSummary {
  name: string;
  title: string;
  description: string;
}

export interface CustomMCPOAuthClientInput {
  clientId: string;
  clientSecret?: string;
}

export interface CustomMCPServer {
  authMode?: CustomMCPAuthMode;
  id: string;
  slug: string;
  displayName: string;
  url: string;
  transport: CustomMCPTransport;
  resolvedTransport: string;
  enabled: boolean;
  status: CustomMCPStatus;
  errorCode: string;
  errorMessage: string;
  protocolVersion: string;
  headerNames: string[];
  hasStaticOauthClient: boolean;
  toolCount: number;
  tools: CustomMCPToolSummary[];
  discoveredAtUnixMs: string;
  epoch: string;
  createdAtUnixMs: string;
  updatedAtUnixMs: string;
}

export interface CustomMCPAuthorization {
  attemptId: string;
  authorizeUrl: string;
  expiresAtUnixMs: string;
}

export interface CustomMCPConnectReply {
  server: CustomMCPServer;
  authorization?: CustomMCPAuthorization;
}

export interface CreateCustomMCPServerInput {
  authMode?: CustomMCPAuthMode;
  url: string;
  displayName?: string;
  transport?: CustomMCPTransport;
  headers?: Record<string, string>;
  oauthClient?: CustomMCPOAuthClientInput;
  /** Where the browser returns after OAuth; the web workbench omits it. */
  returnTarget?: AuthorizationReturnTarget;
}

export interface ConnectCustomMCPServerOptions {
  /** Where the browser returns after OAuth; the web workbench omits it. */
  returnTarget?: AuthorizationReturnTarget;
}

export interface UpdateCustomMCPServerInput {
  /** Replaces all credentials and extra headers when supplied. */
  authMode?: CustomMCPAuthMode;
  displayName?: string;
  url?: string;
  transport?: CustomMCPTransport;
  enabled?: boolean;
  headers?: Record<string, string>;
  deleteHeaders?: string[];
  oauthClient?: CustomMCPOAuthClientInput;
  clearOauthClient?: boolean;
}

export interface CustomMCPRequest {
  id: string;
  threadId: string;
  runId: string;
  requestedUrl: string;
  requestedName: string;
  reason: string;
  serverId: string;
  state: CustomMCPRequestState;
  expiresAtUnixMs: string;
  inputId: string;
  acceptedInputId: string;
  continuationError: string;
  serverStatus: CustomMCPStatus | "";
  serverEnabled: boolean;
  serverErrorMessage: string;
  serverToolCount: number;
  readonly requiredScopes: readonly string[];
}

export interface ApproveCustomMCPRequestInput {
  authMode?: CustomMCPAuthMode;
  displayName?: string;
  transport?: CustomMCPTransport;
  headers?: Record<string, string>;
  oauthClient?: CustomMCPOAuthClientInput;
  continueThread?: boolean;
  /** Where the browser returns after OAuth; the web workbench omits it. */
  returnTarget?: AuthorizationReturnTarget;
}

export interface ApproveCustomMCPRequestReply {
  request: CustomMCPRequest;
  server: CustomMCPServer;
  authorization?: CustomMCPAuthorization;
}

export interface CompleteCustomMCPAuthorizationReply {
  server: CustomMCPServer;
  requestId: string;
  /** The return target given when this OAuth started. */
  returnTarget: AuthorizationReturnTarget;
}

export interface ParsedCustomMCPInput {
  url: string;
  displayName?: string;
  transport?: CustomMCPTransport;
  headers?: Record<string, string>;
}

const PLACEHOLDER_VALUE = /^\$\{?[A-Za-z0-9_]+\}?$|^<[^>]+>$|^YOUR_[A-Z0-9_]+$/i;

/**
 * Parses either a plain HTTPS URL or a pasted `mcpServers` JSON snippet.
 * Placeholder values like `${API_KEY}` or `<token>` are omitted rather than saved literally.
 */
export function parseCustomMCPPaste(raw: string): ParsedCustomMCPInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("https://")) {
    return { url: trimmed };
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const serversObj =
        parsed.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers)
          ? (parsed.mcpServers as Record<string, unknown>)
          : parsed;
      const entries = Object.entries(serversObj).filter(
        ([, val]) => val && typeof val === "object" && !Array.isArray(val),
      );
      let name: string | undefined;
      let spec: Record<string, unknown> | undefined;
      if (typeof parsed.url === "string") {
        spec = parsed;
      } else if (entries.length > 0) {
        name = entries[0][0];
        spec = entries[0][1] as Record<string, unknown>;
      }
      if (!spec || typeof spec.url !== "string" || !spec.url.trim()) return null;
      const out: ParsedCustomMCPInput = { url: spec.url.trim() };
      if (name) out.displayName = name;
      if (spec.type === "sse" || spec.transport === "sse") {
        out.transport = "sse";
      } else if (spec.type === "http" || spec.type === "streamable-http" || spec.transport === "streamable_http") {
        out.transport = "streamable_http";
      }
      if (spec.headers && typeof spec.headers === "object" && !Array.isArray(spec.headers)) {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(spec.headers as Record<string, unknown>)) {
          if (typeof v === "string" && k.trim() && v.trim() && !PLACEHOLDER_VALUE.test(v.trim())) {
            headers[k.trim()] = v.trim();
          }
        }
        if (Object.keys(headers).length > 0) out.headers = headers;
      }
      return out;
    } catch {
      return null;
    }
  }
  return null;
}

export function createCustomMCPClient({ api }: DokodTransport<"customMCP">) {

  return {
    async probeServer(url: string, transport: CustomMCPTransport, signal: AbortSignal): Promise<CustomMCPProbe> {
      const value = await api.probeCustomMCPServer(signal, { body: { url, transport } });
      if (!value?.displayName) throw invalidResponse();
      return {
        displayName: value.displayName,
        resolvedTransport: value.resolvedTransport ?? "",
        toolCount: value.toolCount ?? 0,
        authRequired: !!value.authRequired,
        oauthAvailable: !!value.oauthAvailable,
        requiresClientId: !!value.requiresClientId,
      };
    },
    async listServers(signal: AbortSignal): Promise<CustomMCPServer[]> {
      const value = await api.listCustomMCPServers(signal);
      if (!value || !Array.isArray(value.servers ?? [])) throw invalidResponse();
      return (value.servers ?? []).map(parseServer);
    },
    async createServer(input: CreateCustomMCPServerInput, signal: AbortSignal): Promise<CustomMCPConnectReply> {
      const { returnTarget, ...body } = input;
      const value = await api.createCustomMCPServer(signal, { body: { ...body, ...returnTargetBody(returnTarget) } });
      return parseConnectReply(value);
    },
    async updateServer(id: string, input: UpdateCustomMCPServerInput, signal: AbortSignal): Promise<CustomMCPServer> {
      return parseServer(await api.updateCustomMCPServer(signal, { path: { id }, body: input }));
    },
    async connectServer(
      id: string,
      signal: AbortSignal,
      options: ConnectCustomMCPServerOptions = {},
    ): Promise<CustomMCPConnectReply> {
      const value = await api.connectCustomMCPServer(signal, { path: { id }, body: returnTargetBody(options.returnTarget) });
      return parseConnectReply(value);
    },
    async disconnectServer(id: string, signal: AbortSignal): Promise<CustomMCPServer> {
      return parseServer(await api.disconnectCustomMCPServer(signal, { path: { id }, body: {} }));
    },
    async deleteServer(id: string, signal: AbortSignal): Promise<void> {
      await api.deleteCustomMCPServer(signal, { path: { id } });
    },
    async completeAuthorization(
      payload: { state: string; code?: string; error?: string },
      signal: AbortSignal,
    ): Promise<CompleteCustomMCPAuthorizationReply> {
      const value = await api.completeCustomMCPAuthorization(signal, { body: payload });
      return {
        server: parseServer(value?.server),
        requestId: typeof value?.requestId === "string" ? value.requestId : "",
        returnTarget: parseAuthorizationReturnTarget(value?.returnTarget),
      };
    },
    async getRequest(id: string, signal: AbortSignal): Promise<CustomMCPRequest> {
      return parseRequest(await api.getCustomMCPRequest(signal, { path: { id } }));
    },
    async approveRequest(
      id: string,
      input: ApproveCustomMCPRequestInput,
      signal: AbortSignal,
    ): Promise<ApproveCustomMCPRequestReply> {
      const { returnTarget, ...body } = input;
      const value = await api.approveCustomMCPRequest(signal, { path: { id }, body: { ...body, ...returnTargetBody(returnTarget) } });
      return {
        request: parseRequest(value?.request),
        server: parseServer(value?.server),
        authorization: value?.authorization ? parseAuthorization(value.authorization) : undefined,
      };
    },
    async dismissRequest(id: string, signal: AbortSignal): Promise<CustomMCPRequest> {
      return parseRequest(await api.dismissCustomMCPRequest(signal, { path: { id }, body: {} }));
    },
    async continueRequest(id: string, signal: AbortSignal): Promise<CustomMCPRequest> {
      return parseRequest(await api.continueCustomMCPRequest(signal, { path: { id }, body: {} }));
    },
  };
}

export type CustomMCPClient = ReturnType<typeof createCustomMCPClient>;

function invalidResponse(): DokodClientError {
  return new DokodClientError("Invalid custom MCP response", 200, "INVALID_RESPONSE", true);
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
}

function parseAuthorization(value: unknown): CustomMCPAuthorization {
  const v = value as Record<string, unknown> | undefined;
  if (!v || typeof v.attemptId !== "string" || typeof v.authorizeUrl !== "string") {
    throw invalidResponse();
  }
  return {
    attemptId: v.attemptId,
    authorizeUrl: v.authorizeUrl,
    expiresAtUnixMs: asString(v.expiresAtUnixMs),
  };
}

function parseServer(value: unknown): CustomMCPServer {
  const v = value as Record<string, unknown> | undefined;
  if (!v || typeof v.id !== "string" || typeof v.slug !== "string" || typeof v.url !== "string") {
    throw invalidResponse();
  }
  const rawTools = Array.isArray(v.tools) ? v.tools : [];
  const tools: CustomMCPToolSummary[] = rawTools
    .filter((t): t is Record<string, unknown> => !!t && typeof t === "object")
    .map((t) => ({
      name: asString(t.name),
      title: asString(t.title),
      description: asString(t.description),
    }));
  const rawHeaders = Array.isArray(v.headerNames) ? v.headerNames : [];
  return {
    id: v.id,
    slug: v.slug,
    authMode: (v.authMode || undefined) as CustomMCPAuthMode | undefined,
    displayName: asString(v.displayName),
    url: v.url,
    transport: (asString(v.transport) || "auto") as CustomMCPTransport,
    resolvedTransport: asString(v.resolvedTransport),
    enabled: Boolean(v.enabled),
    status: (asString(v.status) || "disconnected") as CustomMCPStatus,
    errorCode: asString(v.errorCode),
    errorMessage: asString(v.errorMessage),
    protocolVersion: asString(v.protocolVersion),
    headerNames: rawHeaders.filter((h): h is string => typeof h === "string"),
    hasStaticOauthClient: Boolean(v.hasStaticOauthClient),
    toolCount: typeof v.toolCount === "number" ? v.toolCount : tools.length,
    tools,
    discoveredAtUnixMs: asString(v.discoveredAtUnixMs),
    epoch: asString(v.epoch),
    createdAtUnixMs: asString(v.createdAtUnixMs),
    updatedAtUnixMs: asString(v.updatedAtUnixMs),
  };
}

function parseConnectReply(value: unknown): CustomMCPConnectReply {
  const v = value as { server?: unknown; authorization?: unknown } | undefined;
  return {
    server: parseServer(v?.server),
    authorization: v?.authorization ? parseAuthorization(v.authorization) : undefined,
  };
}

function parseRequest(value: unknown): CustomMCPRequest {
  const v = value as Record<string, unknown> | undefined;
  if (!v || typeof v.id !== "string" || typeof v.threadId !== "string" || typeof v.requestedUrl !== "string") {
    throw invalidResponse();
  }
  return {
    id: v.id,
    threadId: v.threadId,
    runId: asString(v.runId),
    requestedUrl: v.requestedUrl,
    requestedName: asString(v.requestedName),
    reason: asString(v.reason),
    serverId: asString(v.serverId),
    state: (asString(v.state) || "pending") as CustomMCPRequestState,
    expiresAtUnixMs: asString(v.expiresAtUnixMs),
    inputId: asString(v.inputId),
    acceptedInputId: asString(v.acceptedInputId),
    continuationError: asString(v.continuationError),
    serverStatus: asString(v.serverStatus) as CustomMCPStatus | "",
    serverEnabled: Boolean(v.serverEnabled),
    serverErrorMessage: asString(v.serverErrorMessage),
    serverToolCount: typeof v.serverToolCount === "number" ? v.serverToolCount : 0,
    requiredScopes: Array.isArray(v.requiredScopes)
      ? v.requiredScopes.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : [],
  };
}
