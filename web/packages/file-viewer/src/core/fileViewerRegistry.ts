import type {
  FileRenderHandler,
  FileViewerRenderedInstance,
  FileViewerRendererPluginInput,
  FileViewerRendererPreset
} from "@file-viewer/core";
import type { FileViewerContentEngine } from "./contentEngine.ts";
import type { FileViewerPresentationEngine } from "./presentationEngine.ts";

export type WorkspaceFileViewerHandler = FileRenderHandler<
  FileViewerRenderedInstance,
  HTMLDivElement
>;

export interface WorkspaceFileViewerCapabilities {
  readonly edit?: boolean;
  readonly readonly: boolean;
  readonly search?: boolean;
  readonly zoom?: boolean;
}

export interface WorkspaceFileViewerProbeInput {
  readonly bytes?: Uint8Array;
  readonly fileName: string;
  readonly mimeType?: string;
}

export interface WorkspaceFileViewerCustomRendererInput {
  readonly signal?: AbortSignal;
  readonly variant?: "card" | "embedded" | "window";
  readonly buffer?: ArrayBuffer;
  readonly container: HTMLDivElement;
  readonly fileName: string;
  readonly mimeType?: string;
  readonly url?: string;
}

export interface WorkspaceFileViewerCustomRenderer {
  mount(
    input: WorkspaceFileViewerCustomRendererInput
  ): Promise<undefined | (() => void)> | undefined | (() => void);
}

export interface WorkspaceFileViewerFlyfishRuntime {
  readonly assetBaseUrl?: string;
  readonly preset?: FileViewerRendererPreset<WorkspaceFileViewerHandler>;
  readonly renderers?: readonly FileViewerRendererPluginInput<WorkspaceFileViewerHandler>[];
}

interface WorkspaceFileViewerFlyfishRendererBase {
  readonly kind: "flyfish";
  readonly rendererId: string;
}

export type WorkspaceFileViewerFlyfishRenderer =
  | (WorkspaceFileViewerFlyfishRendererBase & {
      readonly load: () => Promise<WorkspaceFileViewerFlyfishRuntime>;
      readonly preset?: never;
      readonly renderers?: never;
    })
  | (WorkspaceFileViewerFlyfishRendererBase & {
      readonly load?: never;
      readonly preset?: FileViewerRendererPreset<WorkspaceFileViewerHandler>;
      readonly renderers?: readonly FileViewerRendererPluginInput<WorkspaceFileViewerHandler>[];
    });

export type WorkspaceFileViewerRenderer =
  | WorkspaceFileViewerFlyfishRenderer
  | {
      readonly kind: "host";
      readonly hostKind: "presentation";
      readonly rendererId: string;
      readonly load: () => Promise<FileViewerPresentationEngine>;
    }
  | {
      readonly kind: "host";
      readonly hostKind: "content";
      readonly rendererId: string;
      readonly load: () => Promise<FileViewerContentEngine>;
    }
  | {
      readonly kind: "custom";
      readonly load: () => Promise<WorkspaceFileViewerCustomRenderer>;
      readonly rendererId: string;
    }
  | {
      /** A declarative surface rendered by the React host. */
      readonly hostKind: "archive";
      readonly kind: "host";
      readonly rendererId: string;
    };

export interface WorkspaceFileViewerRendererContribution {
  /** Stable owner-qualified identity. */
  readonly id: string;
  /** Lower-case extensions without a leading dot. */
  readonly extensions: readonly string[];
  readonly mimeTypes?: readonly string[];
  readonly priority: number;
  readonly capabilities: WorkspaceFileViewerCapabilities;
  readonly renderer: WorkspaceFileViewerRenderer;
  /** Optional bounded signature/content check used after extension/MIME routing. */
  readonly probe?: (
    input: WorkspaceFileViewerProbeInput
  ) => boolean | Promise<boolean>;
}

export interface WorkspaceFileViewerCatalog {
  readonly contributions: readonly WorkspaceFileViewerRendererContribution[];
  readonly extensions: readonly string[];
  find(
    fileName: string,
    mimeType?: string
  ): WorkspaceFileViewerRendererContribution | null;
  resolve(
    input: WorkspaceFileViewerProbeInput
  ): Promise<WorkspaceFileViewerRendererContribution | null>;
  supports(fileName: string, mimeType?: string): boolean;
}

export interface WorkspaceFileViewerRegistry {
  register(contribution: WorkspaceFileViewerRendererContribution): void;
  seal(): WorkspaceFileViewerCatalog;
}

export function createWorkspaceFileViewerRegistry(): WorkspaceFileViewerRegistry {
  const contributions = new Map<
    string,
    WorkspaceFileViewerRendererContribution
  >();
  let sealed = false;

  return {
    register(contribution) {
      if (sealed) throw new Error("Workspace File Viewer registry is sealed");
      const id = contribution.id.trim();
      if (!id)
        throw new Error("Workspace File Viewer contribution requires an id");
      if (contributions.has(id)) {
        throw new Error(`Duplicate Workspace File Viewer contribution: ${id}`);
      }
      assertValidRendererContract(contribution.renderer, id);
      const extensions = normalizeExtensions(contribution.extensions);
      const mimeTypes = normalizeMimeTypes(contribution.mimeTypes ?? []);
      if (extensions.length === 0 && mimeTypes.length === 0) {
        throw new Error(
          `Workspace File Viewer contribution ${id} requires extensions or MIME types`
        );
      }
      contributions.set(
        id,
        Object.freeze({
          ...contribution,
          capabilities: Object.freeze({ ...contribution.capabilities }),
          extensions: Object.freeze(extensions),
          id,
          mimeTypes: Object.freeze(mimeTypes)
        })
      );
    },
    seal() {
      sealed = true;
      return createCatalog([...contributions.values()]);
    }
  };
}

function assertValidRendererContract(
  renderer: WorkspaceFileViewerRenderer,
  contributionId: string
): void {
  if (
    renderer.kind === "flyfish" &&
    renderer.load !== undefined &&
    (renderer.preset !== undefined || renderer.renderers !== undefined)
  ) {
    throw new Error(
      `Workspace File Viewer contribution ${contributionId} cannot mix a Flyfish loader with static renderer configuration`
    );
  }
}

function createCatalog(
  input: readonly WorkspaceFileViewerRendererContribution[]
): WorkspaceFileViewerCatalog {
  const contributions = Object.freeze(
    [...input].sort(
      (left, right) =>
        right.priority - left.priority || left.id.localeCompare(right.id)
    )
  );
  const extensions = Object.freeze(
    [...new Set(contributions.flatMap((entry) => entry.extensions))].sort()
  );
  assertNoAmbiguousDefaultOwners(contributions);
  const candidates = (fileName: string, mimeType?: string) => {
    const extension = fileExtension(fileName);
    const normalizedMime = normalizeMimeType(mimeType);
    const byExtension = contributions.filter((entry) =>
      entry.extensions.includes(extension)
    );
    // A known filename must not be redirected to another format by a generic/stale MIME.
    if (byExtension.length > 0) return byExtension;
    return contributions.filter(
      (entry) =>
        normalizedMime.length > 0 && entry.mimeTypes?.includes(normalizedMime)
    );
  };
  return Object.freeze({
    contributions,
    extensions,
    find(fileName: string, mimeType?: string) {
      return candidates(fileName, mimeType)[0] ?? null;
    },
    async resolve(probeInput: WorkspaceFileViewerProbeInput) {
      for (const contribution of candidates(
        probeInput.fileName,
        probeInput.mimeType
      )) {
        // URL-backed placements are content-preflighted by their transport
        // adapter before mounting. Without bytes there is nothing for a
        // signature probe to inspect, so keep extension/MIME routing instead
        // of failing every URL-backed viewer closed.
        if (!contribution.probe || probeInput.bytes === undefined) {
          return contribution;
        }
        try {
          if (await contribution.probe(probeInput)) return contribution;
        } catch {
          // A plugin probe fails closed so another registered renderer may try.
        }
      }
      return null;
    },
    supports(fileName: string, mimeType?: string) {
      return candidates(fileName, mimeType).length > 0;
    }
  });
}

function assertNoAmbiguousDefaultOwners(
  contributions: readonly WorkspaceFileViewerRendererContribution[]
): void {
  for (let leftIndex = 0; leftIndex < contributions.length; leftIndex += 1) {
    const left = contributions[leftIndex];
    if (!left || left.probe) continue;
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < contributions.length;
      rightIndex += 1
    ) {
      const right = contributions[rightIndex];
      if (!right || right.probe || left.priority !== right.priority) continue;
      const extensions = left.extensions.filter((value) =>
        right.extensions.includes(value)
      );
      const mimeTypes = (left.mimeTypes ?? []).filter((value) =>
        right.mimeTypes?.includes(value)
      );
      if (extensions.length === 0 && mimeTypes.length === 0) continue;
      throw new Error(
        `Ambiguous Workspace File Viewer owners ${left.id} and ${right.id} at priority ${left.priority}`
      );
    }
  }
}

function normalizeExtensions(values: readonly string[]): string[] {
  return [
    ...new Set(
      values.map((value) => value.trim().toLowerCase().replace(/^\./u, ""))
    )
  ]
    .filter(Boolean)
    .sort();
}

function normalizeMimeTypes(values: readonly string[]): string[] {
  return [...new Set(values.map(normalizeMimeType))].filter(Boolean).sort();
}

function normalizeMimeType(value: string | undefined): string {
  return value?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

function fileExtension(fileName: string): string {
  const name = fileName.trim().split(/[\\/]/u).at(-1) ?? "";
  const index = name.lastIndexOf(".");
  return index > 0 && index < name.length - 1
    ? name.slice(index + 1).toLowerCase()
    : "";
}
