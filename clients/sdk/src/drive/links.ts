export class DriveLinkValidationError extends Error {
  constructor(readonly detail: string) { super("Invalid URL"); }
}

/** Validate stored content without rewriting it or making a network request. */
export function validateLinkURL(raw: string): void {
  if (raw.length > 4096) throw new DriveLinkValidationError("too_long");
  if (/[^\x21-\x7e]/.test(raw)) throw new DriveLinkValidationError("invalid_char");
  if (!raw.startsWith("https://") && !raw.startsWith("http://"))
    throw new DriveLinkValidationError("scheme");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new DriveLinkValidationError("malformed");
  }
  if (!parsed.hostname || /%(?![\da-f]{2})/i.test(parsed.pathname + parsed.hash))
    throw new DriveLinkValidationError("malformed");
  // URL.username/password omit an explicitly empty userinfo, which is also
  // forbidden by the server contract.
  const authority = raw.slice(raw.indexOf("://") + 3).split(/[/?#]/, 1)[0]!;
  if (!authority || authority.includes("\\")) throw new DriveLinkValidationError("malformed");
  if (parsed.username || parsed.password || authority.includes("@"))
    throw new DriveLinkValidationError("userinfo");
}

/** Only user input is normalized; reads and unchanged edits keep stored bytes. */
export function normalizeLinkURL(input: string): string {
  const raw = input.trim();
  if (!/^https?:\/\//i.test(raw)) throw new DriveLinkValidationError("scheme");
  // Do not let the browser parser silently drop control characters.
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw new DriveLinkValidationError("invalid_char");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new DriveLinkValidationError("malformed");
  }
  const authority = raw.slice(raw.indexOf("://") + 3).split(/[/?#]/, 1)[0]!;
  if (parsed.username || parsed.password || authority.includes("@"))
    throw new DriveLinkValidationError("userinfo");
  const result = parsed.href;
  validateLinkURL(result);
  return result;
}
