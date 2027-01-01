/**
 * Where the browser returns after a third-party authorization (GitHub
 * connection, connector, custom MCP): `""` is the web workbench, `"mac_app"`
 * the dokod Mac app, whose callback pages offer {@link MAC_APP_LINK}, and
 * `"mobile_app"` the dokod mobile app, whose callback pages open
 * {@link MOBILE_APP_LINK}. Given when the authorization starts and reported
 * back when it completes.
 */
export type AuthorizationReturnTarget = "" | "mac_app" | "mobile_app";

/** Opens the dokod Mac app, bringing its window to the front. */
export const MAC_APP_LINK = "dokod://open";

/** Opens the dokod mobile app where the user left it. */
export const MOBILE_APP_LINK = "dokod-preview://open";

export function parseAuthorizationReturnTarget(value: unknown): AuthorizationReturnTarget {
  return value === "mac_app" || value === "mobile_app" ? value : "";
}

/** The request body field for a return target; the web workbench sends none. */
export function returnTargetBody(target: AuthorizationReturnTarget | undefined): { returnTarget?: "mac_app" | "mobile_app" } {
  return target ? { returnTarget: target } : {};
}
