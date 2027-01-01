/**
 * Build-time configuration injected into esbuild bundles (Electron main + DokodDaemon).
 * Unset values are baked in as empty strings so packaged builds never pick up
 * unexpected runtime environment overrides for signing team or default endpoints.
 */
export function buildDefines(env = process.env) {
  return {
    __DOKOD_APPLE_TEAM_ID__: JSON.stringify((env.DOKOD_APPLE_TEAM_ID ?? "").trim()),
    __DOKOD_DEFAULT_APP_ORIGIN__: JSON.stringify((env.DOKOD_DEFAULT_APP_ORIGIN ?? "").trim()),
    __DOKOD_SESSION_COOKIE_DOMAIN__: JSON.stringify((env.DOKOD_SESSION_COOKIE_DOMAIN ?? "").trim()),
    __DOKOD_DEFAULT_UPDATE_FEED__: JSON.stringify((env.DOKOD_DEFAULT_UPDATE_FEED ?? "").trim()),
  };
}
