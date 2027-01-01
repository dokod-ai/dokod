import type {
  WorkspaceStaticResourceContext,
  WorkspaceStaticResourceResolver,
} from "@dokod/html-preview";
import type { ResolvedFileViewerImage } from "@dokod/file-viewer/react";
import { isDocumentDarkTheme } from "@dokod/ui-system/document-theme";
import { t } from "../../../i18n";
import type { DrivePreviewPort, PreviewSource } from "../ports/preview";
import { DriveViewError, matchesDriveFailure } from "../domain/models";

const MAX_DRIVE_HTML_PREVIEW_BYTES = 64 * 1024 * 1024;
const driveHtmlTextEncoder = new TextEncoder();

function exceedsDriveHtmlBudget(value: string): boolean {
  if (value.length > MAX_DRIVE_HTML_PREVIEW_BYTES) return true;
  if (value.length * 3 <= MAX_DRIVE_HTML_PREVIEW_BYTES) return false;
  return driveHtmlTextEncoder.encode(value).byteLength > MAX_DRIVE_HTML_PREVIEW_BYTES;
}

let htmlPreviewModule: Promise<typeof import("@dokod/html-preview")> | null = null;
function loadHtmlPreviewModule() {
  return (htmlPreviewModule ??= import("@dokod/html-preview"));
}

/** One document owns its dependencies and cancellation. No renderer can supply an actor. */
export class DrivePreviewSession {
  private readonly controller = new AbortController();
  private readonly resources = new Map<
    string,
    Promise<
      (Awaited<ReturnType<WorkspaceStaticResourceResolver["resolveResource"]>> & {
        imagePreviewUrl?: string;
      }) | null
    >
  >();
  private readonly lifetime: AbortSignal;
  constructor(
    readonly key: string,
    readonly source: PreviewSource,
    private readonly port: DrivePreviewPort,
    signal: AbortSignal,
    private readonly warn: (message: string) => void,
  ) {
    this.lifetime = AbortSignal.any([signal, this.controller.signal]);
  }
  dispose() {
    this.controller.abort();
    this.resources.clear();
  }
  private context(source = this.source): WorkspaceStaticResourceContext {
    return {
      sourceItemId: this.source.itemId,
      sourceRevisionId: this.source.revisionId,
      sourceContextVersion: this.source.contextVersion,
      baseItemId: source.itemId,
      baseRevisionId: source.revisionId,
      baseContextVersion: source.contextVersion,
      path: source.path,
    };
  }
  private resolver(signal: AbortSignal): WorkspaceStaticResourceResolver {
    const combined = AbortSignal.any([signal, this.lifetime]);
    return {
      readText: async (url, nestedSignal, max) => {
        const lifetime = nestedSignal
          ? AbortSignal.any([nestedSignal, combined])
          : combined;
        try {
          return await this.port.readText(url, lifetime, max);
        } catch (error) {
          if (matchesDriveFailure(error, "DRIVE_PREVIEW_SOURCE_CHANGED", "DRIVE_PREVIEW_BUDGET_EXCEEDED"))
            Object.assign(error, { fatal: true });
          else if (!lifetime.aborted)
            this.warn(t("drive.preview.partialResourcesUnavailable"));
          throw error;
        }
      },
      resolveUrl: async (url, context, nestedSignal) => {
        const { isWorkspaceRelativeResource } = await loadHtmlPreviewModule();
        if (!isWorkspaceRelativeResource(url)) {
          if (/^(?:javascript|file|vbscript|blob):/iu.test(url.trim()))
            return "data:,";
          return url;
        }
        const resource = await this.resolve(
          url,
          context,
          nestedSignal ? AbortSignal.any([nestedSignal, combined]) : combined,
        );
        if (!resource) return "data:,";
        const fragment = url.indexOf("#");
        return resource.contentUrl + (fragment >= 0 ? url.slice(fragment) : "");
      },
      resolveResource: (url, context, nestedSignal) =>
        this.resolve(
          url,
          context,
          nestedSignal ? AbortSignal.any([nestedSignal, combined]) : combined,
        ),
    };
  }
  private async resolve(
    url: string,
    context: WorkspaceStaticResourceContext,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const { isWorkspaceRelativeResource } = await loadHtmlPreviewModule();
    if (!isWorkspaceRelativeResource(url)) return null;
    const key = JSON.stringify([
      context.baseItemId,
      context.baseRevisionId,
      context.baseContextVersion,
      url,
    ]);
    let pending = this.resources.get(key);
    if (!pending) {
      pending = this.port
        .resource(
          this.source.itemId,
          {
            sourceRevisionId: this.source.revisionId,
            sourceContextVersion: this.source.contextVersion,
            baseItemId: context.baseItemId,
            baseRevisionId: context.baseRevisionId,
            baseContextVersion: context.baseContextVersion,
            reference: url,
          },
          signal,
        )
        .then((resource) => {
          signal.throwIfAborted();
          return {
            contentUrl: resource.url,
            imagePreviewUrl: resource.preview?.url,
            context: this.context(resource),
            path: resource.path,
          };
        })
        .catch((error) => {
          this.resources.delete(key);
          if (signal.aborted) throw error;
          if (
            matchesDriveFailure(error,
              "DRIVE_PREVIEW_SOURCE_CHANGED",
              "DRIVE_PREVIEW_BUDGET_EXCEEDED",
            )
          )
            throw Object.assign(error, { fatal: true });
          this.warn(t("drive.preview.partialResourcesUnavailable"));
          return null;
        });
      this.resources.set(key, pending);
    }
    return pending;
  }
  async prepareHtml(html: string, signal: AbortSignal) {
    if (exceedsDriveHtmlBudget(html))
      throw new DriveViewError("DRIVE_PREVIEW_BUDGET_EXCEEDED");
    const {
      HtmlPreviewDocumentService,
      HtmlPreviewResourceError,
      HtmlPreviewRuntimeAdapter,
    } = await loadHtmlPreviewModule();
    const document = await new HtmlPreviewDocumentService(
      this.resolver(signal),
      new HtmlPreviewRuntimeAdapter(() => this.key),
    )
      .prepare(html, this.context(), AbortSignal.any([signal, this.lifetime]), {
        theme: isDocumentDarkTheme() ? "dark" : "light",
      })
      .catch((error) => {
        if (error instanceof HtmlPreviewResourceError)
          throw new DriveViewError(error.code === "HTML_DEPENDENCY_CYCLE"
              ? "DRIVE_PREVIEW_DEPENDENCY_CYCLE"
              : "DRIVE_PREVIEW_BUDGET_EXCEEDED");
        throw error;
      });
    if (exceedsDriveHtmlBudget(document.html))
      throw new DriveViewError("DRIVE_PREVIEW_BUDGET_EXCEEDED");
    return { html: document.html, followTheme: document.followTheme };
  }
  async resolveImage(url: string, signal: AbortSignal): Promise<ResolvedFileViewerImage> {
    const combined = AbortSignal.any([signal, this.lifetime]);
    const { isWorkspaceRelativeResource } = await loadHtmlPreviewModule();
    if (!isWorkspaceRelativeResource(url)) {
      if (/^(?:javascript|file|vbscript|blob):/iu.test(url.trim()))
        return "data:,";
      return url;
    }
    const resource = await this.resolve(url, this.context(), combined);
    if (!resource) return "data:,";
    const fragment = url.indexOf("#");
    const suffix = fragment >= 0 ? url.slice(fragment) : "";
    const originalUrl = resource.contentUrl + suffix;
    const previewUrl =
      resource.imagePreviewUrl && resource.imagePreviewUrl !== resource.contentUrl
        ? resource.imagePreviewUrl + suffix
        : undefined;
    return previewUrl ? { url: previewUrl, fallbackUrl: originalUrl } : originalUrl;
  }
}
