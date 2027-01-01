const ACCOUNT_API_PREFIX = "/api/account";
const OAUTH_STORAGE_PREFIX = "__ZK_NEXTOP_BROWSER_OAUTH__::";
const REQUEST_TIMEOUT_MS = 20_000;

export type OAuthProvider = "google" | "github" | "apple";
export type LoginChannel = OAuthProvider | "email";

export interface LoginMethodsResponse {
  readonly methods: readonly string[];
  readonly channelPolicyActive: boolean;
  readonly turnstileSiteKey: string;
  readonly tencentCaptchaAppId: string;
  readonly googleOneTapAvailable: boolean;
  readonly oauthProviders: readonly OAuthProvider[];
  readonly emailLoginAvailable: boolean;
}

export interface OAuthProviderConfig {
  readonly provider: OAuthProvider;
  readonly appId: string;
  readonly clientId: string;
  readonly authorizeUrl: string;
  readonly scope: string;
  readonly extraAuthorizeParams: Readonly<Record<string, string>>;
}

export type HumanVerificationProof =
  | { readonly kind: "turnstile"; readonly token: string }
  | {
      readonly kind: "tencent";
      readonly ticket: string;
      readonly randstr: string;
    }
  | { readonly kind: "none" };

export class AccountAuthError extends Error {
  readonly status: number;
  readonly reason: string;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    reason = "",
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "AccountAuthError";
    this.status = status;
    this.reason = reason;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

interface AccountEnvelope<T> {
  code?: number;
  errmsg?: string;
  message?: string;
  reason?: string;
  metadata?: { retryAfterSeconds?: string | number };
  data?: T;
}

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseRetryAfter(envelope: AccountEnvelope<unknown> | null): number | undefined {
  const raw = envelope?.metadata?.retryAfterSeconds;
  const parsed = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 3600 ? parsed : undefined;
}

export function isLoginChannel(value: string | null): value is LoginChannel {
  return value === "google" || value === "github" || value === "apple" || value === "email";
}

export function canUseSameOriginOAuth(loginUrl: string, currentOrigin: string): boolean {
  if (!loginUrl || !currentOrigin) return false;
  try {
    return new URL(loginUrl).origin === new URL(currentOrigin).origin;
  } catch {
    return false;
  }
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomOAuthState(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface PreparedOAuthStart {
  readonly authorizeUrl: string;
  readonly storageKey: string;
  readonly record: {
    readonly provider: OAuthProvider;
    readonly appId: string;
    readonly redirectUri: string;
    readonly returnTo: string;
    readonly state: string;
    readonly codeVerifier?: string;
    readonly createdAtUnixMs: number;
    readonly authFlow: "web";
  };
}

export async function prepareOAuthAuthorization(
  config: OAuthProviderConfig,
  returnTo: string,
  origin: string,
): Promise<PreparedOAuthStart> {
  const state = randomOAuthState();
  const redirectUri = `${origin}/auth/login/callback`;
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");

  const scopes = new Set(
    config.scope
      .split(/\s+/u)
      .map((item) => item.trim())
      .filter(Boolean),
  );
  if (config.provider === "github") scopes.add("user:email");
  if (scopes.size > 0) {
    url.searchParams.set("scope", Array.from(scopes).join(" "));
  }
  url.searchParams.set("state", state);

  let codeVerifier: string | undefined;
  if (config.provider === "google") {
    const rawVerifier = new Uint8Array(48);
    globalThis.crypto.getRandomValues(rawVerifier);
    codeVerifier = base64UrlEncode(rawVerifier);
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(codeVerifier),
    );
    url.searchParams.set("code_challenge", base64UrlEncode(new Uint8Array(digest)));
    url.searchParams.set("code_challenge_method", "S256");
  }

  for (const [key, value] of Object.entries(config.extraAuthorizeParams)) {
    if (key && value) url.searchParams.set(key, value);
  }

  return {
    authorizeUrl: url.toString(),
    storageKey: `${OAUTH_STORAGE_PREFIX}${state}`,
    record: {
      provider: config.provider,
      appId: config.appId,
      redirectUri,
      returnTo,
      state,
      ...(codeVerifier ? { codeVerifier } : {}),
      createdAtUnixMs: Date.now(),
      authFlow: "web",
    },
  };
}

/** `accountAppId` is the Account application of this deployment (the Worker's `ACCOUNT_APP_ID`). */
export function createAccountAuthClient(accountAppId: string, fetcher: typeof fetch = globalThis.fetch) {
  async function request<T>(
    path: string,
    signal: AbortSignal,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const combinedSignal =
      typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeoutSignal]) : signal;
    const response = await fetcher(`${ACCOUNT_API_PREFIX}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers:
        body === undefined
          ? { Accept: "application/json" }
          : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "include",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: combinedSignal,
    });

    const json = (await response.json().catch(() => null)) as AccountEnvelope<T> | null;
    if (!response.ok || !json || json.code !== 0 || json.data === undefined) {
      const msg =
        nonEmptyString(json?.errmsg) ||
        nonEmptyString(json?.message) ||
        `Request failed with status ${response.status}`;
      throw new AccountAuthError(
        msg,
        response.status,
        nonEmptyString(json?.reason),
        parseRetryAfter(json),
      );
    }
    return json.data;
  }

  return {
    async fetchLoginMethods(signal: AbortSignal): Promise<LoginMethodsResponse> {
      const data = await request<{
        methods?: unknown;
        channelPolicyActive?: unknown;
        turnstileSiteKey?: unknown;
        tencentCaptchaAppId?: unknown;
        googleOneTapAvailable?: unknown;
      }>(`/auth/v1/login-methods?appId=${encodeURIComponent(accountAppId)}`, signal);

      const methods = Array.isArray(data.methods)
        ? data.methods.filter((item): item is string => typeof item === "string")
        : [];
      const channelPolicyActive = data.channelPolicyActive === true;
      const oauthProviders: OAuthProvider[] = (["google", "github", "apple"] as const).filter(
        (provider) => !channelPolicyActive || methods.includes(provider),
      );
      const emailLoginAvailable = !channelPolicyActive || methods.includes("email");

      return {
        methods,
        channelPolicyActive,
        turnstileSiteKey: nonEmptyString(data.turnstileSiteKey),
        tencentCaptchaAppId: nonEmptyString(data.tencentCaptchaAppId),
        googleOneTapAvailable: data.googleOneTapAvailable === true,
        oauthProviders,
        emailLoginAvailable,
      };
    },

    async fetchOAuthProviderConfig(
      provider: OAuthProvider,
      signal: AbortSignal,
    ): Promise<OAuthProviderConfig> {
      const query = new URLSearchParams({ provider, app_id: accountAppId });
      const data = await request<Record<string, unknown>>(
        `/auth/v1/oauth_provider_config?${query.toString()}`,
        signal,
      );
      const resolvedProvider = nonEmptyString(data.provider);
      const appId = nonEmptyString(data.appId) || nonEmptyString(data.app_id);
      const clientId = nonEmptyString(data.clientId) || nonEmptyString(data.client_id);
      const authorizeUrl =
        nonEmptyString(data.authorizeUrl) || nonEmptyString(data.authorize_url);
      const scope = nonEmptyString(data.scope);
      const rawExtra = (data.extraAuthorizeParams ?? data.extra_authorize_params) as
        | Record<string, unknown>
        | undefined;
      const extraAuthorizeParams: Record<string, string> = {};
      if (rawExtra && typeof rawExtra === "object") {
        for (const [k, v] of Object.entries(rawExtra)) {
          if (typeof v === "string" && v.trim()) extraAuthorizeParams[k] = v.trim();
        }
      }
      if (
        (resolvedProvider !== "google" &&
          resolvedProvider !== "github" &&
          resolvedProvider !== "apple") ||
        !appId ||
        !clientId ||
        clientId === "VALIDATION-PLACEHOLDER" ||
        !authorizeUrl ||
        (resolvedProvider !== "apple" && !scope)
      ) {
        throw new AccountAuthError("OAuth provider is not configured", 422, "OAUTH_UNAVAILABLE");
      }
      return {
        provider: resolvedProvider,
        appId,
        clientId,
        authorizeUrl,
        scope,
        extraAuthorizeParams,
      };
    },

    async sendEmailVerificationCode(
      email: string,
      proof: HumanVerificationProof,
      signal: AbortSignal,
    ): Promise<void> {
      const body: Record<string, unknown> = {
        email,
        appId: accountAppId,
      };
      if (proof.kind === "turnstile" && proof.token) {
        body.turnstileToken = proof.token;
      } else if (proof.kind === "tencent") {
        body.tencentCaptcha = { ticket: proof.ticket, randstr: proof.randstr };
      }
      await request<unknown>("/auth/v1/send_auth_code", signal, body);
    },

    async verifyEmailCodeForWebSession(
      email: string,
      code: string,
      signal: AbortSignal,
    ): Promise<void> {
      await request<unknown>("/auth/v1/verify_auth_code_for_web_session", signal, {
        email,
        code,
        app_id: accountAppId,
      });
    },
  };
}

export type AccountAuthClient = ReturnType<typeof createAccountAuthClient>;
