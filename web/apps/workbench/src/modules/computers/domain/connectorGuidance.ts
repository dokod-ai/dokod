export interface ConnectorReference {
  threadId: string;
  key: string;
  query: string;
  requestId?: string;
}

const connectorKey = /^[a-z][a-z0-9_-]{0,63}$/;
const threadKey = /^[A-Za-z0-9_-]{1,128}$/;

export function connectorReference(threadId: string, key: string, query: string, requestId = ""): ConnectorReference | null {
  if (threadId ? !threadKey.test(threadId) : !key || !!query || !!requestId) return null;
  if (requestId && !threadKey.test(requestId)) return null;
  if (key ? !connectorKey.test(key) || !!query : !query || new TextEncoder().encode(query).length > 200) return null;
  return requestId ? { threadId, key, query, requestId } : { threadId, key, query };
}

export function parseConnectorMention(href: string): ConnectorReference | null {
  if (!href.startsWith("mention://connector/")) return null;
  try {
    const url = new URL(href);
    if (url.hostname !== "connector" || url.username || url.password || url.port || url.hash) return null;
    const key = decodeURIComponent(url.pathname.slice(1));
    const thread = url.searchParams.get("session") ?? "";
    const query = url.searchParams.get("q") ?? "";
    const requestId = url.searchParams.get("request") ?? "";
    const paramCount = Number(!!thread) + Number(!!query) + Number(!!requestId);
    if (Array.from(url.searchParams.keys()).length !== paramCount || (query && key !== "catalog")) return null;
    if (url.searchParams.getAll("session").length > 1 || url.searchParams.getAll("q").length > 1 || url.searchParams.getAll("request").length > 1) return null;
    return connectorReference(thread, query ? "" : key, query, requestId);
  } catch {
    return null;
  }
}

const GUIDANCE_NOISE_WORDS = new Set([
  "a", "an", "app", "apps", "and", "connect", "connector", "connectors", "for",
  "i", "in", "is", "mcp", "my", "need", "of", "on", "or", "service", "services",
  "something", "that", "the", "to", "tool", "tools", "use", "want", "with",
]);

function stemWord(word: string): string {
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") && /^[a-z0-9]+$/.test(word)) {
    return word.slice(0, -1);
  }
  return word;
}

export function matchesConnector(ref: ConnectorReference | undefined, key: string, name: string): boolean {
  if (!ref) return true;
  if (ref.key) return ref.key === key;
  const aliases =
    key === "feishu"
      ? " 飞书 飞书中国版"
      : key === "lark"
        ? " larksuite global international 国际版"
        : key === "github-connection"
          ? " github repository 仓库"
          : "";
  const haystack = (key + " " + name + aliases).toLowerCase();
  const needle = ref.query.trim().toLowerCase();
  if (!needle || haystack.includes(needle)) return true;
  const words = needle
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(stemWord);
  const meaningful = words.filter((word) => !GUIDANCE_NOISE_WORDS.has(word));
  const target = meaningful.length > 0 ? meaningful : words;
  return target.length > 0 && target.every((word) => haystack.includes(word));
}

/** Local text matcher for seeding guidance results from already-loaded directory items. */
export function matchesConnectorGuidanceQuery(
  query: string,
  key: string,
  displayName: string,
  description = "",
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const aliases =
    key === "feishu"
      ? " 飞书 飞书中国版"
      : key === "lark"
        ? " larksuite global international 国际版"
        : key === "github-connection"
          ? " github repository 仓库"
          : "";
  const haystack = `${key} ${displayName} ${description}${aliases}`.toLowerCase();
  if (haystack.includes(needle)) return true;
  const words = needle
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(stemWord);
  const meaningful = words.filter((word) => !GUIDANCE_NOISE_WORDS.has(word));
  const target = meaningful.length > 0 ? meaningful : words;
  return target.length > 0 && target.every((word) => haystack.includes(word));
}
