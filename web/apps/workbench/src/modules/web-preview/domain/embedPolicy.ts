export interface WebsiteEmbedPolicy {
  readonly blocked: boolean;
  readonly host: string;
  readonly path: string;
}

/**
 * Hosts known to send `X-Frame-Options: DENY/SAMEORIGIN` or restrictive
 * `Content-Security-Policy: frame-ancestors` headers on standard web pages.
 * User-hosted preview domains (*.github.io, *.vercel.app, *.netlify.app,
 * *.pages.dev, *.e2b.app, etc.) are intentionally excluded.
 */
const NON_EMBEDDABLE_DOMAINS: readonly string[] = [
  // Code & developer platforms
  "github.com",
  "gitlab.com",
  "bitbucket.org",
  "npmjs.com",
  "pypi.org",
  "crates.io",
  "pkg.go.dev",
  "hub.docker.com",
  "huggingface.co",
  "stackoverflow.com",
  // Docs, issue trackers & collaboration
  "feishu.cn",
  "larksuite.com",
  "larkoffice.com",
  "notion.so",
  "notion.site",
  "linear.app",
  "atlassian.net",
  "jira.com",
  "trello.com",
  "asana.com",
  "slack.com",
  "discord.com",
  "yuque.com",
  "dingtalk.com",
  "wolai.com",
  // Cloud consoles & SaaS dashboards
  "vercel.com",
  "netlify.com",
  "dash.cloudflare.com",
  "console.aws.amazon.com",
  "console.cloud.google.com",
  "portal.azure.com",
  "stripe.com",
  "sentry.io",
  "datadoghq.com",
  // Google apps, social & AI portals
  "google.com",
  "mail.google.com",
  "calendar.google.com",
  "x.com",
  "twitter.com",
  "reddit.com",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "zhihu.com",
  "juejin.cn",
  "mp.weixin.qq.com",
  "openai.com",
  "chatgpt.com",
  "claude.ai",
  "anthropic.com",
  "medium.com",
  "substack.com",
];

function matchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function isKnownEmbeddablePath(hostname: string, pathname: string): boolean {
  if (matchesDomain(hostname, "youtube.com")) {
    return pathname.startsWith("/embed/");
  }
  if (matchesDomain(hostname, "figma.com")) {
    return pathname === "/embed" || pathname.startsWith("/embed/");
  }
  if (hostname === "docs.google.com" || hostname === "drive.google.com") {
    return /\/(?:preview|embed|pub)\b/u.test(pathname);
  }
  return false;
}

export function classifyWebsiteEmbedPolicy(rawUrl: string): WebsiteEmbedPolicy {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { blocked: false, host: "", path: "" };
  }

  const hostname = parsed.hostname.toLowerCase();
  const displayPath = `${parsed.pathname === "/" ? "" : parsed.pathname}${parsed.search}${parsed.hash}`;

  if (isKnownEmbeddablePath(hostname, parsed.pathname)) {
    return { blocked: false, host: parsed.host, path: displayPath };
  }

  const blocked =
    matchesDomain(hostname, "youtube.com") ||
    matchesDomain(hostname, "figma.com") ||
    NON_EMBEDDABLE_DOMAINS.some((domain) => matchesDomain(hostname, domain));

  return {
    blocked,
    host: parsed.host,
    path: displayPath,
  };
}
