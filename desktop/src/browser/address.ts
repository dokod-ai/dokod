const webSchemes = new Set(["http:", "https:"]);

/**
 * The address bar is a remote-input surface, so it accepts a person's idea of a
 * location and nothing executable: a bare host gets `https`, and every scheme
 * that could run code or reach the filesystem is refused rather than retried as
 * a search. The caller treats `null` as "tell the user this was not a URL".
 */
export function normalizeAddress(input: string): URL | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(trimmed) && !/^https?:\/\//iu.test(trimmed)) {
    return null;
  }
  const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (!webSchemes.has(url.protocol)) return null;
  if (url.hostname === "") return null;
  return url;
}

/** What the browser surface does with a navigation the page started itself. */
export type BrowserNavigationDecision = "keep" | "external";

/**
 * The embedded browser is a general web surface: it may go anywhere on http(s)
 * and nothing else. Non-web schemes belong to the system, and a navigation that
 * would leave the web is not a browser command.
 */
export function decideBrowserNavigation(target: string): BrowserNavigationDecision {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return "external";
  }
  return webSchemes.has(url.protocol) ? "keep" : "external";
}
