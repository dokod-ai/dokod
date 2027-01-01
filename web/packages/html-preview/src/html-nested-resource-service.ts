import { parse } from "es-module-lexer/js";
import { scanCssWorkspaceUrls } from "./css-workspace-url-scanner";
import {
  isWorkspaceRelativeResource,
  type ResolvedWorkspaceResource,
  type WorkspaceStaticResourceContext,
  type WorkspaceStaticResourceResolver,
} from "./workspace-static-resource-resolver";

const MAX_NESTED_RESOURCE_DEPTH = 8;
const MAX_TEXT_RESOURCE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_RESOURCE_COUNT = 256;
const DEFAULT_MAX_AGGREGATE_TEXT_BYTES = 16 * 1024 * 1024;

type TextResourceKind = "css" | "javascript";

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** Host resolvers may mark consistency failures as fatal without exposing domain codes. */
export class HtmlPreviewResourceError extends Error {
  readonly fatal = true;
  constructor(
    readonly code: "HTML_RESOURCE_LIMIT" | "HTML_DEPENDENCY_CYCLE",
    message: string,
  ) {
    super(message);
  }
}
function shouldFailHostDocument(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "fatal" in error &&
    error.fatal === true
  );
}

export interface WorkspaceHtmlResourceLimits {
  readonly maxAggregateTextBytes: number;
  readonly maxResourceCount: number;
}

export class WorkspaceHtmlResourceBudget {
  private aggregateTextBytes = 0;
  private resourceCount = 0;

  constructor(
    private readonly limits: WorkspaceHtmlResourceLimits = {
      maxAggregateTextBytes: DEFAULT_MAX_AGGREGATE_TEXT_BYTES,
      maxResourceCount: DEFAULT_MAX_RESOURCE_COUNT,
    },
  ) {}

  reserveResource(): void {
    if (this.resourceCount >= this.limits.maxResourceCount) {
      throw new HtmlPreviewResourceError(
        "HTML_RESOURCE_LIMIT",
        `workspace nested resource count exceeds ${this.limits.maxResourceCount}`,
      );
    }
    this.resourceCount += 1;
  }

  reserveTextBytes(bytes: number): void {
    if (this.aggregateTextBytes + bytes > this.limits.maxAggregateTextBytes) {
      throw new HtmlPreviewResourceError(
        "HTML_RESOURCE_LIMIT",
        `workspace nested resource aggregate text exceeds ${this.limits.maxAggregateTextBytes} bytes`,
      );
    }
    this.aggregateTextBytes += bytes;
  }

  reset(): void {
    this.aggregateTextBytes = 0;
    this.resourceCount = 0;
  }
}

function textDataUrl(kind: TextResourceKind, content: string): string {
  const mimeType = kind === "css" ? "text/css" : "text/javascript";
  const encodedContent = encodeURIComponent(content).replace(/'/gu, "%27");
  return `data:${mimeType};charset=utf-8,${encodedContent}`;
}

export class WorkspaceHtmlNestedResourceService {
  private readonly cache = new Map<string, Promise<string>>();
  private readonly dependencyEdges = new Map<string, Set<string>>();

  constructor(
    private readonly resolver: WorkspaceStaticResourceResolver,
    private readonly budget: WorkspaceHtmlResourceBudget = new WorkspaceHtmlResourceBudget(),
  ) {}

  resolveStylesheet(
    url: string,
    context: WorkspaceStaticResourceContext,
    signal?: AbortSignal,
  ): Promise<string> {
    return this.resolveTextResource("css", url, context, signal, 0, new Set());
  }

  resolveModule(
    url: string,
    context: WorkspaceStaticResourceContext,
    signal?: AbortSignal,
  ): Promise<string> {
    return this.resolveTextResource(
      "javascript",
      url,
      context,
      signal,
      0,
      new Set(),
    );
  }

  rewriteInlineStylesheet(
    content: string,
    context: WorkspaceStaticResourceContext,
    signal?: AbortSignal,
  ): Promise<string> {
    return this.rewriteCss(content, context, signal, 0, new Set());
  }

  rewriteInlineModule(
    content: string,
    context: WorkspaceStaticResourceContext,
    signal?: AbortSignal,
  ): Promise<string> {
    return this.rewriteJavascript(content, context, signal, 0, new Set());
  }

  /**
   * Releases request-scoped dependency state. Rewritten resources are data URLs,
   * so there are deliberately no Blob/Object URLs to revoke.
   */
  dispose(): void {
    this.cache.clear();
    this.dependencyEdges.clear();
    this.budget.reset();
  }

  private async resolveTextResource(
    kind: TextResourceKind,
    url: string,
    context: WorkspaceStaticResourceContext,
    signal: AbortSignal | undefined,
    depth: number,
    ancestors: Set<string>,
  ): Promise<string> {
    if (!isWorkspaceRelativeResource(url)) {
      return url;
    }
    if (depth >= MAX_NESTED_RESOURCE_DEPTH) {
      throw new HtmlPreviewResourceError(
        "HTML_RESOURCE_LIMIT",
        `workspace ${kind} dependency depth exceeds ${MAX_NESTED_RESOURCE_DEPTH}`,
      );
    }

    this.budget.reserveResource();
    let resolved: ResolvedWorkspaceResource | null;
    try {
      resolved = await this.resolveResource(url, context, signal);
    } catch (error) {
      if (
        isAbortError(error) ||
        signal?.aborted ||
        shouldFailHostDocument(error)
      ) {
        throw error;
      }
      return textDataUrl(kind, "/* resource unavailable */");
    }
    if (!resolved) {
      return textDataUrl(kind, "/* resource unavailable */");
    }
    const cacheKey = `${kind}\n${context.sourceItemId}\n${resolved.context.baseItemId}\n${resolved.context.baseRevisionId}\n${resolved.context.baseContextVersion}`;
    if (ancestors.has(cacheKey)) {
      throw new HtmlPreviewResourceError(
        "HTML_DEPENDENCY_CYCLE",
        `workspace ${kind} dependency cycle detected at ${resolved.path}`,
      );
    }
    this.registerDependency(
      this.lastAncestor(ancestors),
      cacheKey,
      kind,
      resolved.path,
    );
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const nextAncestors = new Set(ancestors).add(cacheKey);
    const promise = this.fetchText(resolved.contentUrl, signal).then(
      async (content) => {
        const rewritten =
          kind === "css"
            ? await this.rewriteCss(
                content,
                resolved.context,
                signal,
                depth + 1,
                nextAncestors,
              )
            : await this.rewriteJavascript(
                content,
                resolved.context,
                signal,
                depth + 1,
                nextAncestors,
              );
        return textDataUrl(kind, rewritten);
      },
    );
    this.cache.set(cacheKey, promise);
    try {
      return await promise;
    } catch (error) {
      this.cache.delete(cacheKey);
      this.removeDependencyNode(cacheKey);
      if (
        isAbortError(error) ||
        signal?.aborted ||
        shouldFailHostDocument(error)
      ) {
        throw error;
      }
      return textDataUrl(kind, "/* resource unavailable */");
    }
  }

  private lastAncestor(ancestors: Set<string>): string | undefined {
    let last: string | undefined;
    for (const ancestor of ancestors) {
      last = ancestor;
    }
    return last;
  }

  private registerDependency(
    parent: string | undefined,
    child: string,
    kind: TextResourceKind,
    path: string,
  ): void {
    if (!parent) {
      return;
    }
    // Top-level imports resolve concurrently. Their local ancestor sets cannot
    // see a cross-branch A -> B -> A wait, while the shared Promise cache would
    // make both branches await each other forever. Detect that graph edge before
    // reading the cached Promise so the cycle rejects instead of deadlocking.
    if (this.hasDependencyPath(child, parent)) {
      throw new HtmlPreviewResourceError(
        "HTML_DEPENDENCY_CYCLE",
        `workspace ${kind} dependency cycle detected at ${path}`,
      );
    }
    const children = this.dependencyEdges.get(parent) ?? new Set<string>();
    children.add(child);
    this.dependencyEdges.set(parent, children);
  }

  private hasDependencyPath(start: string, target: string): boolean {
    const pending = [start];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const current = pending.pop();
      if (!current || visited.has(current)) {
        continue;
      }
      if (current === target) {
        return true;
      }
      visited.add(current);
      pending.push(...(this.dependencyEdges.get(current) ?? []));
    }
    return false;
  }

  private removeDependencyNode(key: string): void {
    this.dependencyEdges.delete(key);
    for (const children of this.dependencyEdges.values()) {
      children.delete(key);
    }
  }

  private async resolveResource(
    url: string,
    context: WorkspaceStaticResourceContext,
    signal: AbortSignal | undefined,
  ): Promise<ResolvedWorkspaceResource | null> {
    return this.resolver.resolveResource(url, context, signal);
  }

  private async fetchText(
    contentUrl: string,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    const text = await this.resolver.readText(
      contentUrl,
      signal,
      MAX_TEXT_RESOURCE_BYTES,
    );
    this.budget.reserveTextBytes(new TextEncoder().encode(text).byteLength);
    return text;
  }

  private async resolveAssetUrl(
    url: string,
    context: WorkspaceStaticResourceContext,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    this.budget.reserveResource();
    try {
      return await this.resolver.resolveUrl(url, context, signal);
    } catch (error) {
      if (
        isAbortError(error) ||
        signal?.aborted ||
        shouldFailHostDocument(error)
      ) {
        throw error;
      }
      return "data:,";
    }
  }

  private async rewriteCss(
    source: string,
    context: WorkspaceStaticResourceContext,
    signal: AbortSignal | undefined,
    depth: number,
    ancestors: Set<string>,
  ): Promise<string> {
    const replacements = await Promise.all(
      scanCssWorkspaceUrls(source).map(async (reference) => {
        if (!isWorkspaceRelativeResource(reference.url)) {
          return null;
        }
        const resolved =
          reference.kind === "import"
            ? await this.resolveTextResource(
                "css",
                reference.url,
                context,
                signal,
                depth,
                ancestors,
              )
            : await this.resolveAssetUrl(reference.url, context, signal);
        return {
          end: reference.end,
          start: reference.start,
          value: `url(${JSON.stringify(resolved)})`,
        };
      }),
    );

    let result = source;
    for (const replacement of replacements
      .filter(
        (candidate): candidate is NonNullable<typeof candidate> =>
          candidate !== null,
      )
      .sort((left, right) => right.start - left.start)) {
      result = `${result.slice(0, replacement.start)}${replacement.value}${result.slice(replacement.end)}`;
    }
    return result;
  }

  private async rewriteJavascript(
    source: string,
    context: WorkspaceStaticResourceContext,
    signal: AbortSignal | undefined,
    depth: number,
    ancestors: Set<string>,
  ): Promise<string> {
    const [imports] = parse(source);
    const replacements = await Promise.all(
      imports.map(async (entry) => {
        const url = entry.n ?? "";
        if (!isWorkspaceRelativeResource(url)) {
          return null;
        }
        const segment = source.slice(entry.s, entry.e);
        const offset = segment.indexOf(url);
        if (offset < 0) {
          throw new Error(
            `workspace javascript dependency could not be located: ${url}`,
          );
        }
        return {
          end: entry.s + offset + url.length,
          start: entry.s + offset,
          value: await this.resolveTextResource(
            "javascript",
            url,
            context,
            signal,
            depth,
            ancestors,
          ),
        };
      }),
    );

    let result = source;
    for (const replacement of replacements
      .filter(
        (candidate): candidate is NonNullable<typeof candidate> =>
          candidate !== null,
      )
      .sort((left, right) => right.start - left.start)) {
      result = `${result.slice(0, replacement.start)}${replacement.value}${result.slice(replacement.end)}`;
    }
    return result;
  }
}
