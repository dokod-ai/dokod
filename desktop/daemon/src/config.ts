declare const __DOKOD_DEFAULT_APP_ORIGIN__: string | undefined;
declare const __DOKOD_SESSION_COOKIE_DOMAIN__: string | undefined;
declare const __DOKOD_DEFAULT_UPDATE_FEED__: string | undefined;

export const OFFICIAL_APP_ORIGIN = "https://app.dokod.ai";
export const OFFICIAL_SESSION_COOKIE_DOMAIN = ".dokod.ai";
export const OFFICIAL_UPDATE_FEED_URL = "https://dokod.ai/desktop/stable";

export interface EndpointInputs {
  readonly appOrigin?: string;
  readonly sessionCookieDomain?: string;
  readonly updateFeedUrl?: string;
}

export interface EndpointConfig {
  /** Default workbench & account origin shared by Desktop and Daemon. */
  readonly appOrigin: string;
  /** Shared cookie domain (e.g. ".dokod.ai"), or undefined for host-only cookies. */
  readonly sessionCookieDomain: string | undefined;
  /** Default auto-update feed URL, or undefined when disabled for a custom origin. */
  readonly updateFeedUrl: string | undefined;
  /** Independent HTTPS comparison probe URL for network diagnostics. */
  readonly diagnosticsProbeUrl: string | undefined;
}

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Validates that an endpoint URL uses https, or http on a loopback host only. */
export function parseAllowedUrl(raw: string, name: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} is not a URL: ${raw}`);
  }
  if (url.protocol === "https:" || (url.protocol === "http:" && loopbackHosts.has(url.hostname))) {
    return url;
  }
  throw new Error(`${name} must use https, or http only on a loopback host: ${raw}`);
}

function normalizeCookieDomain(raw: string): string {
  const bare = raw.toLowerCase().replace(/^\.+/, "");
  if (!bare || /[\s/:;?]/.test(bare) || !bare.includes(".")) {
    throw new Error(`Invalid DOKOD_SESSION_COOKIE_DOMAIN: ${raw}`);
  }
  return "." + bare;
}

export function resolveEndpoints(input: EndpointInputs = {}): EndpointConfig {
  const rawOrigin = input.appOrigin?.trim();
  const appOrigin = rawOrigin ? parseAllowedUrl(rawOrigin, "DOKOD_DEFAULT_APP_ORIGIN").origin : OFFICIAL_APP_ORIGIN;
  const isOfficial = appOrigin === OFFICIAL_APP_ORIGIN;

  const rawCookie = input.sessionCookieDomain?.trim();
  const sessionCookieDomain = rawCookie
    ? normalizeCookieDomain(rawCookie)
    : (isOfficial ? OFFICIAL_SESSION_COOKIE_DOMAIN : undefined);

  const rawFeed = input.updateFeedUrl?.trim();
  const updateFeedUrl = rawFeed
    ? parseAllowedUrl(rawFeed, "DOKOD_DEFAULT_UPDATE_FEED").href.replace(/\/+$/, "")
    : (isOfficial ? OFFICIAL_UPDATE_FEED_URL : undefined);

  const diagnosticsProbeUrl = updateFeedUrl ? `${updateFeedUrl}/latest-mac.yml` : undefined;
  return { appOrigin, sessionCookieDomain, updateFeedUrl, diagnosticsProbeUrl };
}

export const defaultEndpoints: EndpointConfig = resolveEndpoints({
  appOrigin: typeof __DOKOD_DEFAULT_APP_ORIGIN__ === "string"
    ? __DOKOD_DEFAULT_APP_ORIGIN__
    : process.env.DOKOD_DEFAULT_APP_ORIGIN,
  sessionCookieDomain: typeof __DOKOD_SESSION_COOKIE_DOMAIN__ === "string"
    ? __DOKOD_SESSION_COOKIE_DOMAIN__
    : process.env.DOKOD_SESSION_COOKIE_DOMAIN,
  updateFeedUrl: typeof __DOKOD_DEFAULT_UPDATE_FEED__ === "string"
    ? __DOKOD_DEFAULT_UPDATE_FEED__
    : process.env.DOKOD_DEFAULT_UPDATE_FEED,
});
