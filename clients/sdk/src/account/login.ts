/** Device authorization uses the deployment's Account service. */
export interface AccountLoginOptions {
  accountOrigin: string;
  appId: string;
  fetch?: typeof fetch;
}

export class AccountLoginError extends Error {}
export class AccountTransportError extends AccountLoginError {}
export class AccountError extends AccountLoginError {
  constructor(readonly status: number, readonly reason: string) {
    super(`Account request failed (${status})`);
  }
}

export function validSessionId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 4096 &&
    /^[A-Za-z0-9._~-]+$/.test(value)
  );
}

/** A device login session is valid only at the dokod origin it was issued for. */
export function createAccountSessionFetch(
  dokodOrigin: string,
  sessionId: string,
  fetcher = globalThis.fetch,
): typeof fetch {
  if (!validSessionId(sessionId)) throw new AccountLoginError("Invalid account session");
  return (input, init) => {
    const url = input instanceof Request ? input.url : input;
    if (new URL(url).origin !== dokodOrigin)
      throw new AccountLoginError("Refusing to send dokod credentials to a different origin");
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("Cookie", `session_id=${sessionId}`);
    return fetcher(input, { ...init, headers, redirect: "error", credentials: "omit" });
  };
}

export const defaultAccountOrigin = "https://dokod.ai";

/** Build the navigation URL for the configured Account sign-in page. */
export function accountSignInUrl(
  entry: string,
  returnUrl: string,
  accountOrigin: string = defaultAccountOrigin,
): string {
  const login = new URL(entry);
  if (login.origin !== accountOrigin || login.pathname !== "/auth/login" ||
      login.username || login.password || login.hash)
    throw new AccountLoginError("Invalid Account login entry");
  login.searchParams.set("redirect_uri", returnUrl);
  return login.href;
}

async function accountRequest(
  config: AccountLoginOptions,
  path: string,
  body: object,
  signal: AbortSignal,
  sessionId?: string,
): Promise<Record<string, unknown>> {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json",
  });
  if (sessionId) {
    headers.set("Cookie", `session_id=${sessionId}`);
    headers.set("Origin", config.accountOrigin);
  }
  let response: Response;
  let responseBody: string;
  try {
    response = await (config.fetch ?? fetch)(`${config.accountOrigin}/api/account${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      redirect: "error",
      credentials: "omit",
    });
    // fetch resolves at the headers. Reading the body can still fail on a
    // disconnect or timeout; polling must recover that same authorization.
    responseBody = await response.text();
  } catch {
    throw new AccountTransportError(
      signal.aborted
        ? "Authentication canceled or timed out"
        : "Account service could not be reached; retry",
    );
  }
  let payload: {
    code?: unknown;
    reason?: unknown;
    data?: unknown;
  } | null = null;
  try {
    payload = JSON.parse(responseBody);
  } catch {
    // A complete but malformed success response violates the contract. Error
    // responses may be non-JSON (for example a gateway 503); keep their status.
    if (response.ok) throw new AccountLoginError("Invalid Account response");
  }
  if (!response.ok || payload?.code !== 0)
    throw new AccountError(
      response.status,
      typeof payload?.reason === "string" ? payload.reason : "",
    );
  if (
    !payload.data ||
    typeof payload.data !== "object" ||
    Array.isArray(payload.data)
  )
    throw new AccountLoginError("Invalid Account response");
  return payload.data as Record<string, unknown>;
}

export type AccountLoginPoll =
  | { status: "pending"; intervalSeconds?: number }
  | { status: "slow_down"; intervalSeconds?: number }
  | { status: "denied" }
  | { status: "approved"; sessionId: string };

export function createAccountLoginClient(config: AccountLoginOptions) {
  return {
    async start(
      client: { clientName: string; clientVersion: string; hostname: string },
      signal: AbortSignal,
    ) {
      const started = await accountRequest(
        config, "/auth/v1/cli-logins/start", { ...client, appId: config.appId }, signal,
      );
      if (
        typeof started.deviceCode !== "string" ||
        !/^[A-Z0-9]{9}\.[A-Za-z0-9_-]{43}$/.test(started.deviceCode) ||
        typeof started.userCode !== "string" ||
        !/^[A-Z0-9]{9}$/.test(started.userCode) ||
        !started.deviceCode.startsWith(started.userCode + ".") ||
        typeof started.expiresAt !== "string"
      )
        throw new AccountLoginError("Invalid device login grant");
      const url = new URL("/auth/device/authorize", config.accountOrigin);
      url.searchParams.set("userCode", started.userCode);
      return {
        deviceCode: started.deviceCode,
        userCode: started.userCode,
        expiresAt: started.expiresAt,
        intervalSeconds: typeof started.intervalSeconds === "number" ? started.intervalSeconds : undefined,
        authorizationUrl: url.href,
      };
    },
    async poll(deviceCode: string, signal: AbortSignal): Promise<AccountLoginPoll> {
      const result = await accountRequest(
        config, "/auth/v1/cli-logins/poll", { appId: config.appId, deviceCode }, signal,
      );
      if (result.status === "pending" || result.status === "slow_down")
        return {
          status: result.status,
          intervalSeconds: typeof result.intervalSeconds === "number" ? result.intervalSeconds : undefined,
        };
      if (result.status === "denied") return { status: "denied" };
      if (result.status === "approved" && validSessionId(result.sessionId))
        return { status: "approved", sessionId: result.sessionId };
      throw new AccountLoginError("Invalid device authorization response");
    },
    async revoke(sessionId: string, signal: AbortSignal) {
      if (!validSessionId(sessionId)) throw new AccountLoginError("Invalid account session");
      try {
        const result = await accountRequest(config, "/auth/v1/logout-web-session", { appId: config.appId }, signal, sessionId);
        if (result.success !== true) throw new AccountLoginError("Account did not confirm session revocation");
      } catch (error) {
        if (!(error instanceof AccountError && error.status === 401)) throw error;
      }
    },
  };
}

export * from "./web-auth.js";
