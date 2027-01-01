/** Opaque authorized identities supplied by the host. No Workspace/Exposure APIs. */
export interface WorkspaceStaticResourceContext {
  readonly sourceItemId: string;
  readonly sourceRevisionId: string;
  readonly sourceContextVersion: string;
  readonly baseItemId: string;
  readonly baseRevisionId: string;
  readonly baseContextVersion: string;
  readonly path: string;
}
export interface ResolvedWorkspaceResource {
  readonly contentUrl: string;
  readonly context: WorkspaceStaticResourceContext;
  readonly path: string;
}
/** Throw errors with fatal=true when the host requires preparation to stop. */
export interface WorkspaceStaticResourceResolver {
  readText(
    url: string,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<string>;
  resolveUrl(
    url: string,
    context: WorkspaceStaticResourceContext,
    signal?: AbortSignal,
  ): Promise<string>;
  resolveResource(
    url: string,
    context: WorkspaceStaticResourceContext,
    signal?: AbortSignal,
  ): Promise<ResolvedWorkspaceResource | null>;
}
export function isWorkspaceRelativeResource(value: string): boolean {
  const v = value.trim();
  return (
    !!v &&
    !/^[a-z][a-z\d+.-]*:/iu.test(v) &&
    !v.startsWith("//") &&
    !v.startsWith("#")
  );
}
