import { DokodServerError, dokodRequestTimeoutMs } from "@dokod/sdk";
import { toast } from "@dokod/ui-system/components/sonner";
import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage, localizeError } from "../../../shared/errors";
import { readExternalImage } from "../../../shared/fileDownload";
import {
  driveSaveKey, type DriveAttachmentSaveState, type DriveItem, type DriveSaveSource,
  type IDriveItemSummaryCatalog, type IDriveSaves,
} from "../contract";
import { DriveViewError, failure, matchesDriveFailure } from "../domain/models";
import type { DriveApi } from "../ports/drive";
import type { DriveUploadService } from "./drive-upload-service";

export class DriveSaveService implements IDriveSaves {
  declare readonly _serviceBrand: undefined;
  readonly store = proxy<Record<string, DriveAttachmentSaveState>>({});
  private readonly lifetime = new AbortController();

  constructor(
    private readonly api: DriveApi,
    private readonly uploads: Pick<DriveUploadService, "saveFile">,
    private readonly catalog: Pick<IDriveItemSummaryCatalog, "notifyItemSaved">,
  ) {}

  dispose() {
    this.lifetime.abort();
  }

  async forgetRemoved(removed: DriveItem): Promise<void> {
    await Promise.all(Object.entries(this.store).map(async ([key, { item }]) => {
      if (!item) return;
      if (item.id !== removed.id && (removed.kind !== "folder" || !(await this.isGone(item.id)))) return;
      if (this.store[key]?.item?.id === item.id) delete this.store[key];
    }));
  }

  /** Only the server knows where a file saved earlier is now; it may have been moved since. */
  private async isGone(id: string): Promise<boolean> {
    try {
      const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(dokodRequestTimeoutMs)]);
      return (await this.api.item(id, signal)).state !== "active";
    } catch (error) {
      return matchesDriveFailure(error, "DRIVE_ITEM_NOT_FOUND");
    }
  }

  async save(input: DriveSaveSource): Promise<DriveItem | null> {
    const key = driveSaveKey(input);
    if (!key || this.lifetime.signal.aborted) return null;
    const previous = this.store[key];
    if (previous?.status === "saving") return null;
    if (previous?.item) return previous.item;
    this.store[key] = { status: "saving", item: null, error: "" };
    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(input.kind === "attachment" || input.kind === "inbox" ? dokodRequestTimeoutMs : 300_000),
    ]);
    try {
      const { item, renamed } = await this.transfer(input, signal);
      if (this.lifetime.signal.aborted) return null;
      this.store[key] = { status: "saved", item, error: "" };
      this.catalog.notifyItemSaved(item);
      toast.success(t(renamed ? "drive.viewer.savedRenamed" : "drive.viewer.saved", { name: item.name }));
      return item;
    } catch (error) {
      if (this.lifetime.signal.aborted) return null;
      const message = error instanceof DokodServerError || error instanceof DriveViewError
        ? failure(error)
        : errorMessage(error, t("drive.viewer.saveFailed"));
      this.store[key] = { status: "error", item: null, error: message };
      toast.error(message);
      return null;
    }
  }

  private async transfer(input: DriveSaveSource, signal: AbortSignal): Promise<{ item: DriveItem; renamed?: boolean }> {
    switch (input.kind) {
      case "attachment":
        return this.api.saveAttachment(input.id, signal);
      case "inbox":
        return { item: await this.api.saveInboxAsset(input.itemId, input.assetId, signal) };
      case "workspace":
        return { item: await this.api.saveWorkspaceFile(input.computerId, input.path, signal) };
      case "external":
      case "file": {
        const file = input.kind === "file"
          ? await input.createFile()
          : await readExternalImage(input.url, input.name, signal).catch(() => {
              throw localizeError(new Error(), t("common.driveSave.imageUnavailable"));
            });
        signal.throwIfAborted();
        return { item: await this.uploads.saveFile(file, signal) };
      }
    }
  }
}
