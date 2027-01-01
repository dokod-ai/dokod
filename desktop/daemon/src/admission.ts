// The oldest Desktop version Server still serves is Server's decision; this Mac names its version and asks.

/** How a request names this release. */
export const desktopUserAgent = (version: string) => "dokod-desktop/" + version;

/**
 * Asks without a login, so the answer is about this version alone. `undefined` is no answer, which
 * must change nothing. `request` names the version.
 */
export async function admitted(origin: string, request: (url: URL, init: RequestInit) => Promise<Response>, active: AbortSignal) {
  try {
    const response = await request(new URL("/v1/account", origin), {
      credentials: "omit", redirect: "error", cache: "no-store",
      // A stalled connection reports nothing by itself, and Desktop signs this Mac in after the first answer.
      signal: AbortSignal.any([active, AbortSignal.timeout(10_000)]),
    });
    const { code } = await response.json() as { code?: unknown };
    if (code === "DESKTOP_UPGRADE_REQUIRED") return false;
    if (code === "UNAUTHENTICATED") return true;
  } catch {}
  return undefined;
}
