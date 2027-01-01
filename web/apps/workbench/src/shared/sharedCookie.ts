/** Parent domains whose sites (the website, the Workbench) read each other's shared cookies. */
const SHARED_COOKIE_DOMAINS = ["dokod.ai"];

/** Reads a cookie; null when it is absent or cookies are unavailable. */
export function readSharedCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const entry = (document.cookie || "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name}=`));
    if (!entry) return null;
    const value = entry.slice(name.length + 1);
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  } catch {
    return null;
  }
}

/** Keeps a value for a year on the parent domain, or on this host alone elsewhere. */
export function writeSharedCookie(name: string, value: string): void {
  if (typeof document === "undefined") return;
  const { hostname = "", protocol = "" } = typeof window === "undefined" ? {} : window.location;
  const parent = SHARED_COOKIE_DOMAINS.find((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
  try {
    document.cookie = [
      `${name}=${encodeURIComponent(value)}`,
      "path=/",
      `max-age=${60 * 60 * 24 * 365}`,
      "samesite=lax",
      ...(protocol === "https:" ? ["secure"] : []),
      ...(parent ? [`domain=.${parent}`] : []),
    ].join("; ");
  } catch {
    // Ignore cookie write errors.
  }
}
