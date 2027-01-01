import { downloadFileContent } from "@dokod/sdk/transfers";
import { dokodRequestTimeoutMs, type DriveClient } from "@dokod/sdk";
import {
  HtmlPreviewError,
  resolveHtmlPreviewEndpoint,
} from "../../../../shared/htmlPreview";
import type { DrivePreviewPort } from "../../ports/preview";
import { DriveViewError } from "../../domain/models";
export function createDrivePreviewPort(
  drive: DriveClient,
  supports: DrivePreviewPort["supports"],
  fetcher: typeof fetch = fetch,
): DrivePreviewPort {
  return {
    supports,
    open: drive.preview,
    resource: drive.previewResource,
    async htmlEndpoint(signal) {
      try {
        return await resolveHtmlPreviewEndpoint(signal, fetcher);
      } catch (error) {
        if (error instanceof HtmlPreviewError) {
          throw new DriveViewError("DRIVE_PREVIEW_UNAVAILABLE");
        }
        throw error;
      }
    },
    async readText(url, signal, maxBytes) {
      const response = await downloadFileContent(url, {
        fetch: fetcher,
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(dokodRequestTimeoutMs),
        ]),
      });
      if (!response.ok)
        throw new DriveViewError("DRIVE_STORAGE_UNAVAILABLE");
      const reader = response.body?.getReader();
      if (!reader)
        throw new DriveViewError("INVALID_RESPONSE");
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let size = 0,
        text = "";
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > maxBytes)
            throw new DriveViewError("DRIVE_PREVIEW_BUDGET_EXCEEDED");
          text += decoder.decode(chunk.value, { stream: true });
        }
        return text + decoder.decode();
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    },
  };
}
