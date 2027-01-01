import { t } from "../../i18n";
import { pastedTextOf } from "./pastedText";
import { isPreviewableVideoAttachment } from "./videoPosterCache";

export const DRAFT_IMAGE_LIMIT_MIB = 16;
export const DRAFT_FILE_LIMIT_MIB = 200;
export const INPUT_IMAGE_BYTES = 100 * 1024 * 1024;
export const INPUT_TEXT_BYTES = 1024 * 1024;
export const INPUT_ATTACHMENT_BYTES = 512 * 1024 * 1024;

export interface InputBudgetOptions {
  /** Router webEnvelope prepends a text header block whenever blocks[0] is an attachment. */
  readonly reserveRouterEnvelope?: boolean;
}

export function inputBudgetError(
  text: string,
  attachments: readonly { type: string; size: number }[],
  options?: InputBudgetOptions,
): string {
  const envelopeSlot = options?.reserveRouterEnvelope && attachments.length > 0 ? 1 : 0;
  if (attachments.length + envelopeSlot + (text.trim() ? 1 : 0) > 64) return t("agent.errors.inputTooManyBlocks");
  if (new TextEncoder().encode(text).byteLength > INPUT_TEXT_BYTES) return t("agent.errors.inputTextTooLarge");
  const images = attachments.filter((item) => item.type === "image").reduce((sum, item) => sum + item.size, 0);
  if (images > INPUT_IMAGE_BYTES) return t("agent.errors.combinedImageSizeExceeded");
  if (attachments.reduce((sum, item) => sum + item.size, 0) > INPUT_ATTACHMENT_BYTES) {
    return t("agent.errors.inputAttachmentsTooLarge");
  }
  return "";
}

/** Matches backend thread.ImageMIME: only raster formats accepted as LLM image blocks. */
export function isRunImageMime(mimeType: string): boolean {
  const normalized = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalized === "image/png" || normalized === "image/jpeg" || normalized === "image/webp";
}

export function createPendingFileDraft(file: File):
  | {
      readonly ok: true;
      readonly id: string;
      readonly attachment: {
        readonly id: string;
        readonly name: string;
        readonly mimeType?: string;
        readonly sizeBytes?: number;
        readonly type: "image" | "file";
        readonly status: "pending";
        readonly previewUrl?: string;
        readonly videoPreviewUrl?: string;
        readonly pastedText?: string;
      };
    }
  | { readonly ok: false; readonly limitMiB: number } {
  const image = isRunImageMime(file.type);
  const limitMiB = image ? DRAFT_IMAGE_LIMIT_MIB : DRAFT_FILE_LIMIT_MIB;
  if (file.size > limitMiB * 1024 * 1024) return { ok: false, limitMiB };
  const id = crypto.randomUUID();
  const video = !image && isPreviewableVideoAttachment(file.name, file.type);
  const pastedText = pastedTextOf(file);
  return {
    ok: true,
    id,
    attachment: {
      id,
      name: file.name,
      ...(file.type ? { mimeType: file.type } : {}),
      ...(file.size > 0 ? { sizeBytes: file.size } : {}),
      type: image ? "image" : "file",
      status: "pending",
      ...(image ? { previewUrl: URL.createObjectURL(file) } : {}),
      ...(video ? { videoPreviewUrl: URL.createObjectURL(file) } : {}),
      ...(pastedText ? { pastedText } : {}),
    },
  };
}

export function revokeDraftAttachmentUrls(
  attachment: { readonly previewUrl?: string; readonly videoPreviewUrl?: string },
  preserved?: ReadonlySet<string>,
): void {
  if (attachment.previewUrl?.startsWith("blob:") && !preserved?.has(attachment.previewUrl)) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
  if (attachment.videoPreviewUrl?.startsWith("blob:") && !preserved?.has(attachment.videoPreviewUrl)) {
    URL.revokeObjectURL(attachment.videoPreviewUrl);
  }
}
