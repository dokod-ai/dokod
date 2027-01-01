/**
 * Which hosts a proxy rule is for. The Server and the cloud Browser have the same rules in
 * Go; scenarios/proxy-rules.json of @dokod/page-driver has the cases that all of them pass.
 */

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/u;

const isBypassIpv4 = (a: number, b: number): boolean => a === 127 || (a === 169 && b === 254);

/**
 * Hosts that Chromium always routes DIRECT without consulting a PAC script
 * (`net/proxy_resolution/proxy_bypass_rules.cc` implicit bypass rules):
 * `localhost`, `*.localhost`, IPv4 loopback (`127.0.0.0/8`), IPv4 link-local
 * (`169.254.0.0/16`), IPv6 loopback (`::1`), IPv6 link-local (`fe80::/10`),
 * and IPv4-mapped IPv6 forms of the IPv4 bypass ranges.
 */
export function isImplicitProxyBypassHost(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.includes(":")) {
    const parsed = URL.parse(`http://[${host}]/`);
    if (!parsed) return false;
    const canonical = normalizeHost(parsed.hostname);
    if (canonical === "::1" || /^fe[89ab][0-9a-f]:/u.test(canonical)) return true;
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(canonical);
    if (!mapped) return false;
    const hi = Number.parseInt(mapped[1]!, 16);
    return isBypassIpv4(hi >> 8, hi & 0xff);
  }
  const canonical = URL.parse(`http://${host}/`)?.hostname ?? host;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(canonical);
  if (!ipv4) return false;
  return isBypassIpv4(Number(ipv4[1]), Number(ipv4[2]));
}

/** The form of a pattern that `matches` takes, or null for one that no rule can have. */
export function normalizePattern(raw: string): string | null {
  const pattern = raw.trim().toLowerCase().replace(/\.$/u, "");
  const wildcard = pattern.startsWith("*.");
  const host = wildcard ? pattern.slice(2) : pattern;
  if (pattern.length > 253 || (wildcard && !host.includes("."))) return null;
  if (isImplicitProxyBypassHost(host)) return null;
  return host.split(".").every((label) => LABEL.test(label)) ? pattern : null;
}

export function normalizeHost(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\[|\]$/gu, "").replace(/\.$/u, "");
}

/** `*.example.com` is for example.com too. */
function matches(pattern: string, host: string): boolean {
  return pattern.startsWith("*.") ? host === pattern.slice(2) || host.endsWith(pattern.slice(1)) : host === pattern;
}

/** Orders patterns so that the first match wins: hostnames, then the longest domain. */
export function comparePatterns(a: string, b: string): number {
  return Number(a.startsWith("*.")) - Number(b.startsWith("*.")) || b.length - a.length || (a < b ? -1 : Number(a > b));
}

export function findPattern(sorted: Iterable<string>, rawHost: string): string | undefined {
  const host = normalizeHost(rawHost);
  if (isImplicitProxyBypassHost(host)) return undefined;
  for (const pattern of sorted) if (matches(pattern, host)) return pattern;
  return undefined;
}
