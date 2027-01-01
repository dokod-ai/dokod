import { DokodClientError } from "../transport/errors.js";
import type { DokodTransport } from "../transport/client.js";

export interface SlackOAuthConfig {
  readonly enabled: boolean;
}

export interface SlackOAuthStart {
  readonly authorizeUrl: string;
  readonly expiresAt: string;
}

export interface SlackRegistration {
  readonly connection: {
    readonly connectionId: string;
    readonly displayName: string;
    readonly status: string;
  };
  readonly appId: string;
  readonly teamId: string;
  readonly teamName?: string;
  /** Empty until the App is installed. */
  readonly botUserId: string;
  /** pending until the owner installs the App; expired when the install link lapsed. */
  readonly status: "pending" | "connected" | "expired";
  readonly expiresAt: string;
  /**
   * Slack's install page for this App. Present only on the reply of a call whose
   * next step is installing the App (start, restart, updateApp); empty on get,
   * and on a start whose link could not be made: restart returns another.
   */
  readonly installUrl: string;
}
function decode(value: unknown, write = false): SlackRegistration {
  const invalid = (): never => {
    throw new DokodClientError(
      "Invalid Slack registration response",
      200,
      "INVALID_RESPONSE",
      write,
    );
  };
  const r = value as Record<string, unknown>;
  if (
    !r.connection ||
    typeof r.connection !== "object" ||
    Array.isArray(r.connection)
  )
    return invalid();
  const c = r.connection as Record<string, unknown>;
  if (
    typeof c.connectionId !== "string" ||
    !c.connectionId ||
    typeof c.displayName !== "string" ||
    typeof c.status !== "string" ||
    typeof r.appId !== "string" ||
    !r.appId ||
    typeof r.teamId !== "string" ||
    !r.teamId ||
    (r.teamName !== undefined && typeof r.teamName !== "string") ||
    typeof r.botUserId !== "string" ||
    (r.installUrl !== undefined && typeof r.installUrl !== "string") ||
    typeof r.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(r.expiresAt)) ||
    !["pending", "connected", "expired"].includes(String(r.status))
  )
    return invalid();
  return { ...(r as unknown as SlackRegistration), installUrl: (r.installUrl as string | undefined) ?? "" };
}

/** Personal App registration and snapshots never activate an Agent environment. */
export function createSlackClient({ api }: DokodTransport<"channel">) {
  return {
    /**
     * Creates a personal Slack App from the owner's App Configuration refresh
     * token (xoxe-). An empty name lets the Server choose the default.
     */
    async start(
      input: { readonly configurationToken: string; readonly name?: string },
      signal: AbortSignal,
    ) {
      const body: { configurationToken: string; name?: string } = {
        configurationToken: input.configurationToken,
      };
      if (input.name) body.name = input.name;
      return decode(await api.startSlackRegistration(signal, { body }), true);
    },
    async get(id: string, signal: AbortSignal) {
      return decode(
        await api.getSlackRegistration(signal, { path: { connectionId: id } }),
        false,
      );
    },
    async restart(id: string, signal: AbortSignal) {
      return decode(
        await api.restartSlackRegistration(signal, { path: { connectionId: id }, body: {} }),
        true,
      );
    },
    /**
     * Applies dokod's current App settings to a personal App. A configuration
     * token replaces the saved one; without one the saved token is used. While
     * the App still has to be installed, the reply carries installUrl.
     */
    async updateApp(id: string, configurationToken: string | undefined, signal: AbortSignal) {
      const body: { configurationToken?: string } = {};
      if (configurationToken) body.configurationToken = configurationToken;
      return decode(
        await api.updateSlackApp(signal, { path: { connectionId: id }, body }),
        true,
      );
    },
    async oauthConfig(signal: AbortSignal): Promise<SlackOAuthConfig> {
      const value = await api.getSlackOAuthConfig(signal, {});
      if (typeof value.enabled !== "boolean") {
        throw new DokodClientError(
          "Invalid Slack OAuth config response",
          200,
          "INVALID_RESPONSE",
        );
      }
      return { enabled: value.enabled };
    },
    async startOAuth(
      options: { readonly returnPath?: string; readonly connectionId?: string } | undefined,
      signal: AbortSignal,
    ): Promise<SlackOAuthStart> {
      const body: { returnPath?: string; connectionId?: string } = {};
      if (options?.returnPath) body.returnPath = options.returnPath;
      if (options?.connectionId) body.connectionId = options.connectionId;
      const value = await api.startSlackOAuth(signal, { body });
      if (
        typeof value.authorizeUrl !== "string" ||
        !value.authorizeUrl ||
        typeof value.expiresAt !== "string" ||
        !Number.isFinite(Date.parse(value.expiresAt))
      ) {
        throw new DokodClientError(
          "Invalid Slack OAuth start response",
          200,
          "INVALID_RESPONSE",
          true,
        );
      }
      return { authorizeUrl: value.authorizeUrl, expiresAt: value.expiresAt };
    },
  };
}
export type SlackClient = ReturnType<typeof createSlackClient>;
