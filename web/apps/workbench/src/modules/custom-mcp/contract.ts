import { createDecorator } from "@dokod/infra/di";
import type {
  ApproveCustomMCPRequestInput,
  AuthorizationReturnTarget,
  CreateCustomMCPServerInput,
  CustomMCPRequest,
  CustomMCPProbe,
  CustomMCPTransport,
  CustomMCPServer,
  UpdateCustomMCPServerInput,
} from "@dokod/sdk";
import { t } from "../../i18n";

const customMCPServerErrorKeys: Readonly<Record<string, string>> = {
  MCP_URL_NOT_ALLOWED: "computers.customMcp.errors.MCP_URL_NOT_ALLOWED",
  MCP_OAUTH_CLIENT_REQUIRED: "computers.customMcp.errors.MCP_OAUTH_CLIENT_REQUIRED",
  MCP_OAUTH_REGISTRATION_REJECTED: "computers.customMcp.errors.MCP_OAUTH_REGISTRATION_REJECTED",
  MCP_OAUTH_DENIED: "computers.customMcp.errors.MCP_OAUTH_DENIED",
  MCP_OAUTH_DISCOVERY_FAILED: "computers.customMcp.errors.oauthIncomplete",
  MCP_OAUTH_EXCHANGE_FAILED: "computers.customMcp.errors.oauthIncomplete",
  MCP_UNREACHABLE: "computers.customMcp.errors.MCP_UNREACHABLE",
  MCP_PROTOCOL_ERROR: "computers.customMcp.errors.MCP_PROTOCOL_ERROR",
  MCP_AUTH_REQUIRED: "computers.customMcp.errors.MCP_AUTH_REQUIRED",
};

/** Localized user-facing message for a Custom MCP server error code. */
export function customMCPServerErrorMessage(
  errorCode: string,
  fallback = t("computers.customMcp.errors.connectFailed"),
): string {
  const key = errorCode ? customMCPServerErrorKeys[errorCode] : undefined;
  return key ? t(key) : fallback;
}

export interface CustomMCPMentionReference {
  readonly requestId: string;
  readonly serverId?: string;
  readonly threadId: string;
}

const customMCPIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

export function parseCustomMCPMention(href: string): CustomMCPMentionReference | null {
  if (!href.startsWith("mention://custom-mcp/")) return null;
  try {
    const url = new URL(href);
    if (url.hostname !== "custom-mcp" || url.username || url.password || url.port || url.hash) return null;
    const rawPath = url.pathname.slice(1);
    const threadId = url.searchParams.get("session") ?? "";
    if (threadId && !customMCPIdPattern.test(threadId)) return null;
    if (rawPath.startsWith("server/")) {
      const serverId = decodeURIComponent(rawPath.slice("server/".length));
      if (!customMCPIdPattern.test(serverId)) return null;
      return { requestId: "", serverId, threadId };
    }
    const requestId = decodeURIComponent(rawPath);
    if (!customMCPIdPattern.test(requestId)) return null;
    return { requestId, threadId };
  } catch {
    return null;
  }
}

export interface CustomMCPRequestForm {
  request: CustomMCPRequest;
  pending: boolean;
  continueThread: boolean;
  waitingAuth: boolean;
  authorizeUrl: string;
  authorizeExpiresAtMs: number;
  serverStatus: string;
  toolCount: number;
  error: string;
  note: string;
}

export interface CustomMCPStore {
  servers: CustomMCPServer[];
  phase: "idle" | "loading" | "ready" | "error";
  loadError: string;
  busyIds: Record<string, boolean>;
  probingIds: Record<string, boolean>;
  creating: boolean;
  actionError: string;
  actionNote: string;
  forms: Record<string, CustomMCPRequestForm>;
  loadingRequestIds: Record<string, boolean>;
  dismissingRequestIds: Record<string, boolean>;
  requestErrors: Record<string, string>;
}

export interface CustomMCPConnectOptions {
  onAuthorized?(): void;
}

export interface CustomMCPService {
  readonly _serviceBrand: undefined;
  readonly store: CustomMCPStore;
  loadServers(options?: { force?: boolean }): Promise<void>;
  clearActionError(): void;
  createServer(input: CreateCustomMCPServerInput, options?: CustomMCPConnectOptions): Promise<boolean>;
  updateServer(id: string, input: UpdateCustomMCPServerInput, options?: CustomMCPConnectOptions): Promise<boolean>;
  connectServer(id: string, options?: CustomMCPConnectOptions): Promise<boolean>;
  disconnectServer(id: string): Promise<void>;
  deleteServer(id: string): Promise<void>;
  completeAuthorization(
    state: string,
    code: string,
    error: string,
  ): Promise<{ ok: boolean; message: string; server?: CustomMCPServer; returnTarget: AuthorizationReturnTarget }>;

  ensureRequest(id: string): void;
  refreshRequest(id: string): Promise<void>;
  probeServer(url: string, transport: CustomMCPTransport, signal: AbortSignal): Promise<CustomMCPProbe | { error: string }>;
  approveRequest(id: string, continueThread: boolean, extra?: Partial<ApproveCustomMCPRequestInput>): Promise<void>;
  openRequestAuthorization(id: string): Promise<void>;
  dismissRequest(id: string): Promise<boolean>;
  continueRequest(id: string): Promise<void>;
  dispose(): void;
}

export const ICustomMCP = createDecorator<CustomMCPService>("dokod-custom-mcp");
