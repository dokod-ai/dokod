import { downloadFileContent } from "@dokod/sdk/transfers";
import { isRunImageMime } from "../../../shared/chat/attachmentLimits";
import { isPreviewableVideoAttachment } from "../../../shared/chat/videoPosterCache";
import type { SidebarCiteTarget } from "../../web-preview/contract";
import type { HistoricalAttachmentService, ThreadService } from "../contract";

export type CiteSidebarAttachmentOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_accepting_input" }
  | { readonly ok: false; readonly reason: "read_failed" }
  | { readonly ok: false; readonly reason: "failed"; readonly error: unknown };

interface CiteSidebarAttachmentDependencies {
  readonly attachments: Pick<HistoricalAttachmentService, "peekContent" | "resolveContent" | "copyLocalUrl">;
  readonly composer: Pick<ThreadService, "addFiles" | "addResourceAttachment">;
  readonly fallbackFileName: () => string;
  readonly download?: typeof downloadFileContent;
}

type AttachmentContent = Awaited<ReturnType<HistoricalAttachmentService["resolveContent"]>>;

async function citedFile(
  name: string,
  source: Pick<AttachmentContent, "url" | "fileName" | "mimeType">,
  signal: AbortSignal,
  download: typeof downloadFileContent,
  fallbackFileName: () => string,
): Promise<File | null> {
  const response = await download(source.url, { signal });
  if (!response.ok) return null;
  const blob = await response.blob();
  return new File([blob], name || source.fileName || fallbackFileName(), {
    type: blob.type || source.mimeType,
  });
}

export function citeSidebarAttachment(
  target: SidebarCiteTarget,
  {
    attachments,
    composer,
    fallbackFileName,
    download = downloadFileContent,
  }: CiteSidebarAttachmentDependencies,
  signal?: AbortSignal,
): CiteSidebarAttachmentOutcome | Promise<CiteSidebarAttachmentOutcome> {
  const name = target.name.trim();
  const addResourceAttachment = (
    resourceId: string,
    source: AttachmentContent,
    mimeType?: string,
  ): CiteSidebarAttachmentOutcome => {
    let previewUrl: string | undefined = source.previewUrl ?? source.url;
    const local = target.kind === "attachment" && previewUrl.startsWith("blob:");
    if (local) {
      // The draft revokes its preview, and the message goes on showing this Mac's copy.
      const type = source.mimeType || mimeType || "";
      previewUrl = isRunImageMime(type) || isPreviewableVideoAttachment(name || source.fileName, type)
        ? attachments.copyLocalUrl(target.attachmentId)
        : undefined;
    }
    const previewFallbackUrl =
      source.previewUrl && source.previewUrl !== source.url ? source.url : undefined;
    const parsedSize = Number(source.sizeBytes);
    const added = composer.addResourceAttachment({
      name: name || source.fileName || fallbackFileName(),
      resourceId,
      mimeType: source.mimeType || mimeType,
      ...(Number.isSafeInteger(parsedSize) && parsedSize > 0 ? { sizeBytes: parsedSize } : {}),
      previewUrl,
      previewFallbackUrl,
    });
    if (!added && local && previewUrl) URL.revokeObjectURL(previewUrl);
    return added ? { ok: true } : { ok: false, reason: "not_accepting_input" };
  };

  if (target.kind === "attachment") {
    const cached = attachments.peekContent(target.attachmentId);
    if (cached?.resourceId) {
      return addResourceAttachment(cached.resourceId, cached, target.mimeType);
    }
  }

  return (async (): Promise<CiteSidebarAttachmentOutcome> => {
    const requestSignal = signal ?? new AbortController().signal;
    try {
      const source = target.kind === "attachment"
        ? await attachments.resolveContent(target.attachmentId, requestSignal)
        : { url: target.url, fileName: target.name, mimeType: "" };
      if (target.kind === "attachment" && source.resourceId) {
        return addResourceAttachment(source.resourceId, source, target.mimeType);
      }
      const file = await citedFile(name, source, requestSignal, download, fallbackFileName);
      if (!file) return { ok: false, reason: "read_failed" };
      composer.addFiles([file]);
      return { ok: true };
    } catch (error: unknown) {
      return { ok: false, reason: "failed", error };
    }
  })();
}
