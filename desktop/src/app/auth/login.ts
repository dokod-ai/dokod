/** Marks a sign-in started in this app, so the browser's callback page knows to hand it back. */
const statePrefix = "mac.";

export const signInPath = "/auth/login";
const callbackPath = "/auth/login/callback";

export interface ProviderSignIn {
  /** What the system browser opens. */
  readonly url: string;
  /** The page's own `state`, which the returning link must carry. */
  readonly state: string;
}

/**
 * The page signs in by itself, except that identity providers refuse embedded
 * browsers. The provider's page therefore opens in the system browser, and its
 * answer returns here through `dokod://auth/login/callback`. Only an
 * authorization that returns to this deployment's login callback is a sign-in;
 * one with another purpose, such as connecting Slack, stays an ordinary link.
 */
export function providerSignIn(target: string, appOrigin: string): ProviderSignIn | null {
  const url = URL.parse(target);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.origin === appOrigin) return null;
  const callback = URL.parse(url.searchParams.get("redirect_uri") ?? "");
  const state = url.searchParams.get("state");
  if (!state || callback?.origin !== appOrigin || callback.pathname !== callbackPath) return null;
  url.searchParams.set("state", statePrefix + state);
  return { url: url.href, state };
}

/** The page address that finishes `state`, or null when the link answers another sign-in. */
export function signInCallback(link: URL, state: string | undefined, appOrigin: string): string | null {
  if (!state || link.searchParams.get("state") !== statePrefix + state) return null;
  const url = new URL(callbackPath, appOrigin);
  url.search = link.search;
  url.hash = link.hash;
  url.searchParams.set("state", state);
  return url.href;
}
