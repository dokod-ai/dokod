import { t } from "../../../../i18n";
import type { WebsiteImageComment } from "../../contract";

/** Annotates the saved bitmap only; this never opens or reads the live website. */
export async function annotateWebsiteComment(comment: WebsiteImageComment, source: Blob, number: number, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(source);
  try {
    signal.throwIfAborted();
    if (bitmap.width !== comment.content.width || bitmap.height !== comment.content.height || bitmap.width * bitmap.height > 8_000_000)
      throw new Error(t("agent.errors.commentScreenshotDimensionsInvalid"));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(t("agent.errors.browserCanvasUnavailable"));
    context.drawImage(bitmap, 0, 0);
    const rect = comment.source.selection.rect;
    const viewport = comment.source.viewport;
    const scaleX = bitmap.width / viewport.width;
    const scaleY = bitmap.height / viewport.height;
    const x = (rect.x - viewport.scrollX) * scaleX;
    const y = (rect.y - viewport.scrollY) * scaleY;
    const width = rect.width * scaleX;
    const height = rect.height * scaleY;
    context.strokeStyle = "#b84835";
    context.lineWidth = 3;
    context.strokeRect(x, y, width, height);
    context.font = "bold 18px sans-serif";
    const label = `#${number}`;
    const labelWidth = context.measureText(label).width + 12;
    const labelX = Math.max(0, Math.min(x, canvas.width - labelWidth));
    const labelY = Math.max(0, Math.min(y, canvas.height - 28));
    context.fillStyle = "#b84835";
    context.fillRect(labelX, labelY, labelWidth, 28);
    context.fillStyle = "white";
    context.fillText(label, labelX + 6, labelY + 20);
    const result = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(t("agent.errors.commentScreenshotEncodeFailed"))), "image/png"));
    signal.throwIfAborted();
    return result;
  } finally {
    bitmap.close();
  }
}
