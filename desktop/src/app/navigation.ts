export type NavigationDecision = "in-window" | "external" | "blocked";

export interface NavigationPolicy {
  readonly appOrigin: string;
}

/**
 * Decides what the shell does with a top-level navigation request.
 *
 * Signing in with an identity provider is handled before this: providers refuse
 * embedded browsers, so their pages open in the system browser.
 */
export function decideNavigation(
  target: string,
  policy: NavigationPolicy,
): NavigationDecision {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return "blocked";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "external";
  if (url.origin === policy.appOrigin) return "in-window";
  return "external";
}

const systemSchemes = new Set(["http:", "https:", "mailto:", "tel:"]);

/**
 * Handing a URL to the system launches whichever app claims its scheme, so
 * only schemes that mean "show this to a person" qualify. A remote page must
 * not be able to start a local app through the shell.
 */
export function opensExternally(target: string): boolean {
  try {
    return systemSchemes.has(new URL(target).protocol);
  } catch {
    return false;
  }
}
