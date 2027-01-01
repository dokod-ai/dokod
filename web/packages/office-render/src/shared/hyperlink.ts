import type { SpreadsheetRenderCellLink } from "../xlsx/model";

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/u;
const SAFE_URL_SCHEME_PATTERN = /^(?:https?:\/\/|mailto:|tel:)/iu;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const BARE_HOST_PATTERN =
  /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?::\d+)?(?:[/?#]|$)/u;

export function safeHyperlinkHref(
  raw: string | undefined
): string | undefined {
  const value = raw?.trim();
  if (!value || CONTROL_CHAR_PATTERN.test(value)) {
    return undefined;
  }
  if (value.startsWith("#") || SAFE_URL_SCHEME_PATTERN.test(value)) {
    return value;
  }
  return undefined;
}

export function xlsxHyperlinkHref(
  link: Pick<SpreadsheetRenderCellLink, "target">
): string | undefined {
  const target = link.target?.trim();
  if (!target || CONTROL_CHAR_PATTERN.test(target)) {
    return undefined;
  }
  if (SAFE_URL_SCHEME_PATTERN.test(target)) {
    return target;
  }
  if (EMAIL_PATTERN.test(target)) {
    return `mailto:${target}`;
  }
  if (target.startsWith("//") && BARE_HOST_PATTERN.test(target.slice(2))) {
    return `https:${target}`;
  }
  if (BARE_HOST_PATTERN.test(target)) {
    return `http://${target}`;
  }
  return undefined;
}
