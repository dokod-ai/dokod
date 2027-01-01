import {
  isWorkspaceRelativeResource,
  type WorkspaceStaticResourceContext,
  type WorkspaceStaticResourceResolver,
} from "./workspace-static-resource-resolver";

interface SrcsetCandidate {
  readonly descriptor: string;
  readonly url: string;
}

function readSrcsetUrlEnd(value: string, start: number): number {
  if (value.startsWith("data:", start)) {
    const descriptorStart = /\s/u.exec(value.slice(start))?.index;
    return descriptorStart === undefined
      ? value.length
      : start + descriptorStart;
  }

  const delimiter = /[\s,]/u.exec(value.slice(start))?.index;
  return delimiter === undefined ? value.length : start + delimiter;
}

function parseSrcsetCandidates(value: string): SrcsetCandidate[] {
  const candidates: SrcsetCandidate[] = [];
  let cursor = 0;

  while (cursor < value.length) {
    while (cursor < value.length && /[\s,]/u.test(value[cursor] ?? "")) {
      cursor += 1;
    }
    if (cursor >= value.length) {
      break;
    }

    const urlStart = cursor;
    const urlEnd = readSrcsetUrlEnd(value, urlStart);
    const url = value.slice(urlStart, urlEnd);
    cursor = urlEnd;

    while (cursor < value.length && /\s/u.test(value[cursor] ?? "")) {
      cursor += 1;
    }

    const descriptorStart = cursor;
    while (cursor < value.length && value[cursor] !== ",") {
      cursor += 1;
    }
    const descriptor = value.slice(descriptorStart, cursor).trim();
    candidates.push({
      descriptor,
      url,
    });

    if (value[cursor] === ",") {
      cursor += 1;
    }
  }

  return candidates;
}

export function hasWorkspaceRelativeSrcset(value: string): boolean {
  return parseSrcsetCandidates(value).some((candidate) =>
    isWorkspaceRelativeResource(candidate.url),
  );
}

export async function resolveHtmlSrcset(
  value: string,
  resolveUrl: (url: string) => Promise<string>,
): Promise<string> {
  const resolvedCandidates: string[] = [];
  for (const candidate of parseSrcsetCandidates(value)) {
    if (!candidate.url.trim()) {
      continue;
    }

    const resolvedUrl = await resolveUrl(candidate.url);
    resolvedCandidates.push(
      candidate.descriptor
        ? `${resolvedUrl} ${candidate.descriptor}`
        : resolvedUrl,
    );
  }
  return resolvedCandidates.join(", ");
}

export function createCachedWorkspaceUrlResolver(
  resolver: WorkspaceStaticResourceResolver,
  context: WorkspaceStaticResourceContext,
  signal?: AbortSignal,
): (url: string) => Promise<string> {
  const cache = new Map<string, Promise<string>>();
  return (url: string) => {
    const cacheKey = `${context.sourceItemId}\n${context.baseItemId}\n${context.baseRevisionId}\n${context.baseContextVersion}\n${url}`;
    let promise = cache.get(cacheKey);
    if (!promise) {
      promise = resolver.resolveUrl(url, context, signal);
      cache.set(cacheKey, promise);
    }
    return promise;
  };
}
