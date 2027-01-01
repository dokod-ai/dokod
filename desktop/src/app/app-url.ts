import { defaultEndpoints, parseAllowedUrl } from "../../daemon/src/config.ts";

/**
 * Resolves the page the shell loads. The whole navigation policy is built on
 * this origin, so a value that would put the product on an insecure origin is
 * refused loudly at startup rather than loaded quietly.
 */
export function resolveAppUrl(raw: string | undefined): URL {
  if (!raw) return new URL(defaultEndpoints.appOrigin + "/");
  return parseAllowedUrl(raw, "DOKOD_APP_URL");
}
