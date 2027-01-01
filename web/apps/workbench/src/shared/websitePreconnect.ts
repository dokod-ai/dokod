const MAX_WARMED_ORIGINS = 24;

const SANDBOX_OR_TUNNEL_HOST_SUFFIXES: readonly string[] = [
  "e2b.app",
  "e2b.dev",
  "dokod.ai",
  "dokod.dev",
  "nscluster.cloud",
];

const warmedLinks = new Map<string, HTMLLinkElement[]>();

function isSandboxOrTunnelHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower.includes("tunnel") || lower.includes("sandbox")) return true;
  return SANDBOX_OR_TUNNEL_HOST_SUFFIXES.some(
    (suffix) => lower === suffix || lower.endsWith(`.${suffix}`),
  );
}

/**
 * Warms DNS (and TCP/TLS for non-sandbox public HTTPS origins) ahead of opening
 * a website preview. Sandbox/tunnel hosts strictly use `dns-prefetch` only so
 * auxiliary hover/scroll prewarming never opens a socket to a sandbox ingress.
 */
export function warmWebsiteOrigin(rawUrl: string): void {
  if (typeof document === "undefined" || typeof window === "undefined" || !document.head) {
    return;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) return;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return;
  }
  const origin = parsed.origin;
  if (!origin || origin === "null" || origin === window.location.origin) {
    return;
  }
  const existing = warmedLinks.get(origin);
  if (existing) {
    warmedLinks.delete(origin);
    warmedLinks.set(origin, existing);
    return;
  }

  const created: HTMLLinkElement[] = [];
  const dnsLink = document.createElement("link");
  dnsLink.rel = "dns-prefetch";
  dnsLink.href = origin;
  document.head.appendChild(dnsLink);
  created.push(dnsLink);

  if (!isSandboxOrTunnelHost(parsed.hostname)) {
    const preconnectLink = document.createElement("link");
    preconnectLink.rel = "preconnect";
    preconnectLink.href = origin;
    document.head.appendChild(preconnectLink);
    created.push(preconnectLink);
  }

  warmedLinks.set(origin, created);
  while (warmedLinks.size > MAX_WARMED_ORIGINS) {
    const oldestKey = warmedLinks.keys().next().value;
    if (!oldestKey) break;
    const nodes = warmedLinks.get(oldestKey);
    warmedLinks.delete(oldestKey);
    if (nodes) {
      for (const node of nodes) node.remove();
    }
  }
}
