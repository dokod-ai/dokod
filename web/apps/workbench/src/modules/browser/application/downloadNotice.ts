import { chooseDownload, savePickedFile } from "./downloads.ts";
import type { IDriveSaves } from "../../drive/contract";
import { toast } from "@dokod/ui-system/components/sonner";

import { ensureI18nNamespaces, t } from "../../../i18n";
import type { DesktopBrowserDownload, DesktopBrowserPanelBridge } from "../contract";
import { clearOfNativePage, nativePageRect } from "./nativePage";

/** Long enough to reach the button: the download may end while the user does something else. */
const NOTICE_MS = 10_000;

/** The user has to read two names and decide. */
const WRONG_FILE_MS = 30_000;

/** Lets the user pick the downloaded file again when they picked another one. */
function chooseFromNotice(saves: IDriveSaves, download: DesktopBrowserDownload): void {
  chooseDownload(saves, download, (result) => {
    if (typeof result === "string") return;
    const { file, reason } = result;
    toast.warning(t(`common.driveSave.wrongFile.${reason}`, { downloaded: download.filename, picked: file.name }), {
      duration: WRONG_FILE_MS,
      style: clearOfNativePage(nativePageRect(), window.innerWidth),
      cancel: { label: t("common.driveSave.uploadSeparately"), onClick: () => void savePickedFile(saves, file) },
      action: { label: t("common.driveSave.chooseAgain"), onClick: () => chooseFromNotice(saves, download) },
    });
  });
}

/** Says how a download ended that the user could not see. */
export async function showDownloadNotice(
  bridge: DesktopBrowserPanelBridge,
  download: DesktopBrowserDownload,
  openPanel: () => void,
  saves: IDriveSaves,
): Promise<void> {
  const { id, filename, state } = download;
  await ensureI18nNamespaces(["workspaces"]);
  const saved = state === "saved";
  const show = saved ? toast.success : toast.error;
  show(t(`workspaces.preview.desktopBrowserDownload.${saved ? "savedToast" : "failedToast"}`, { name: filename }), {
    duration: NOTICE_MS,
    cancel: saved ? { label: t("common.driveSave.choose"), onClick: () => chooseFromNotice(saves, download) } : undefined,
    style: clearOfNativePage(nativePageRect(), window.innerWidth),
    action: {
      label: t(`workspaces.preview.desktopBrowserDownload.${saved ? "reveal" : "retry"}`),
      onClick: () => {
        void bridge.downloadAction?.(id, saved ? "reveal" : "retry").then((done) => {
          if (done && !saved) openPanel();
        });
      },
    },
  });
}
