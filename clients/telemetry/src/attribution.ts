import type { TelemetryProperties } from "./sanitize.js";

/**
 * Query parameters that carry where a visit came from between dokod's pages, and the event property each
 * becomes. Links carry them because a visitor who has not agreed to analytics cookies has nothing stored.
 */
const ATTRIBUTION_PARAMS = {
  entrySource: "entry_source",
  entryPoint: "entry_point",
  entryId: "entry_id",
  entryReferrer: "entry_referrer",
  utm_source: "utm_source",
  utm_medium: "utm_medium",
  utm_campaign: "utm_campaign",
  utm_content: "utm_content",
  utm_term: "utm_term",
} as const;

const SITE_DOMAIN = "dokod.ai";
// Names of campaigns and places only: no "@", "/" or "?", so an address or a link never gets through.
const SAFE_VALUE = /^[\p{L}\p{N}][\p{L}\p{N} ._:+|-]{0,99}$/u;

export type Attribution = Readonly<Record<string, string>>;

function parse(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** The outside site that linked here; empty for dokod's own pages and for a visit without a referrer. */
function outsideHost(referrer: string): string {
  const url = parse(referrer);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return "";
  const host = url.hostname;
  return host === SITE_DOMAIN || host.endsWith(`.${SITE_DOMAIN}`) ? "" : host;
}

/** Where the visit at `address` came from, keyed by query parameter. Anything unexpected is left out. */
export function readAttribution(address: string, referrer = ""): Attribution {
  const params = parse(address)?.searchParams;
  const found: Record<string, string> = {};
  for (const name of Object.keys(ATTRIBUTION_PARAMS)) {
    const value = params?.get(name)?.trim() ?? "";
    if (SAFE_VALUE.test(value)) found[name] = value;
  }
  const host = outsideHost(referrer);
  if (!found.entryReferrer && host && SAFE_VALUE.test(host)) found.entryReferrer = host;
  return found;
}

export function attributionProperties(attribution: Attribution): TelemetryProperties {
  return Object.fromEntries(
    Object.entries(ATTRIBUTION_PARAMS).map(([param, property]) => [property, attribution[param]]),
  );
}

/** Adds the attribution to a link to another dokod page; a parameter the link already has stays. */
export function withAttribution(link: string, attribution: Attribution): string {
  const url = parse(link);
  if (!url) return link;
  for (const name of Object.keys(ATTRIBUTION_PARAMS)) {
    const value = attribution[name];
    if (value && !url.searchParams.has(name)) url.searchParams.set(name, value);
  }
  return url.href;
}
