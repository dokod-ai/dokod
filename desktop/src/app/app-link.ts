/** The URL scheme the app claims from the system (Info.plist `CFBundleURLTypes`). */
export const appLinkScheme = "dokod";

export type AppLink = { readonly action: "open" } | { readonly action: "sign-in"; readonly link: URL };

/**
 * Pages in the system browser hand the user back to the app. `dokod://open`
 * names no destination: bringing the window forward is enough, because the
 * workbench refreshes whatever it is waiting on when the window regains focus.
 * `dokod://auth/login/callback` carries a provider's answer, which counts only
 * for the sign-in this app is waiting on. Every other link is ignored, so a
 * page cannot steer the app by inventing one.
 */
export function parseAppLink(target: string): AppLink | null {
  const url = URL.parse(target);
  if (url?.protocol !== `${appLinkScheme}:` || url.username || url.password || url.port) return null;
  if (url.hostname === "open" && (url.pathname === "" || url.pathname === "/")) return { action: "open" };
  if (url.hostname === "auth" && url.pathname === "/login/callback") return { action: "sign-in", link: url };
  return null;
}
