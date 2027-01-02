/** Opens a web address in a new tab of the browser the user is in, or in the system browser from the desktop shell. */
export function openExternalWebUrl(href: string): void {
  if (!URL.canParse(href)) return;
  const url = new URL(href);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
  try {
    window.open(url.href, "_blank", "noopener,noreferrer");
  } catch {
    return;
  }
}
