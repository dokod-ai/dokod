import { defaultEndpoints } from "../../../daemon/src/config.ts";

// Electron copies this cookie from @dokod/auth before loading the workbench and
// rewrites or removes it on every start and every change of the shared session.
// It must still be persistent: when Chromium restarts a crashed or killed
// network service it reloads cookies from disk only, and a session-only cookie
// would vanish while the shared session is still valid.
export interface SessionCookieValue {
  readonly url: string;
  /** Shared with the realtime gateway subdomain when a shared cookie domain is configured. */
  readonly domain?: string;
  readonly name: "session_id";
  readonly value: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: "lax";
  /** Seconds since the epoch. Account decides how long the session is valid. */
  readonly expirationDate: number;
}

const lifetimeSeconds = 365 * 24 * 60 * 60;

/** The same cookie a browser would hold after signing in to the Account service. */
export function sessionCookie(
  appOrigin: string,
  sessionId: string,
  now = Date.now(),
  sharedDomain: string | null = defaultEndpoints.sessionCookieDomain ?? null,
): SessionCookieValue {
  const { hostname, protocol } = new URL(appOrigin);
  const base = sharedDomain?.replace(/^\.+/, "");
  const shared = Boolean(base && (hostname === base || hostname.endsWith("." + base)));
  return {
    url: appOrigin,
    ...(shared ? { domain: "." + base } : {}),
    name: "session_id",
    value: sessionId,
    secure: protocol === "https:",
    httpOnly: true,
    sameSite: "lax",
    expirationDate: Math.floor(now / 1000) + lifetimeSeconds,
  };
}
