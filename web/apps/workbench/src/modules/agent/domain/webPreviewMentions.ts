export interface WebPreviewMentionRef {
  readonly url: string;
  readonly host: string;
  readonly screenshotId?: string;
}

/**
 * Parses a canonical dokod website preview mention:
 * `mention://web-preview/<host>?scopeId=dokod&url=<https-url>[&screenshot=<attachment-id>]`
 */
export function parseWebPreviewMention(href: string): WebPreviewMentionRef | null {
  try {
    const parsed = new URL(href.trim());
    if (
      parsed.protocol !== "mention:" ||
      parsed.hostname !== "web-preview" ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.hash
    ) {
      return null;
    }
    const scopeId = parsed.searchParams.get("scopeId");
    if (scopeId && scopeId !== "dokod") {
      return null;
    }
    const rawTarget = parsed.searchParams.get("url")?.trim() ?? "";
    if (!rawTarget) return null;
    const target = new URL(rawTarget);
    if (target.protocol !== "https:" || !target.host || target.username || target.password) {
      return null;
    }
    const rawScreenshot = parsed.searchParams.get("screenshot")?.trim() ?? "";
    const screenshotId =
      rawScreenshot && !/[\s/\\]/u.test(rawScreenshot) ? rawScreenshot : undefined;
    return {
      url: target.href,
      host: target.host,
      screenshotId,
    };
  } catch {
    return null;
  }
}
