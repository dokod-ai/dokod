import { t } from "../../../i18n";

const MAX_SINGLE_FILE_BYTES = 20 * 1024 * 1024;
const MAX_SINGLE_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_COMBINED_IMAGE_BYTES = 100 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;

/** Limits from dokod's published execution attachment contract. */
export function attachmentProblem(
  file: { size: number; type: string },
  existing: { bytes: number; images: number },
): string {
  if (!file.size) return t("automations.attachments.emptyFile");
  const isImage = ["image/png", "image/jpeg", "image/webp"].includes(file.type);
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml" && !isImage)
    return t("automations.attachments.unsupportedImage");
  if (isImage && file.size > MAX_SINGLE_IMAGE_BYTES)
    return t("automations.attachments.imageTooLarge");
  if (file.size > MAX_SINGLE_FILE_BYTES)
    return t("automations.attachments.singleTooLarge");
  if (isImage && existing.images + file.size > MAX_COMBINED_IMAGE_BYTES)
    return t("automations.attachments.imagesTooLarge");
  if (existing.bytes + file.size > MAX_TOTAL_BYTES)
    return t("automations.attachments.totalTooLarge");
  return "";
}
