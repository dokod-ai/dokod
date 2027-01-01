import { chooseDownload } from "./downloads.ts";
import type { IDriveSaves } from "../../drive/contract";
import { toast } from "@dokod/ui-system/components/sonner";

import { ensureI18nNamespaces, t } from "../../../i18n";
import type { DesktopBrowserDownload, DesktopBrowserPanelBridge } from "../contract";
import { clearOfNativePage, nativePageRect } from "./nativePage";

/** Long enough to reach the button: the download may end while the user does something else. */
const NOTICE_MS = 10_000;

/** Says how a download ended that the user could not see. */
export async function showDownloadNotice(
  bridge: DesktopBrowserPanelBridge,
  { id, filename, state }: DesktopBrowserDownload,
  openPanel: () => void,
  saves: IDriveSaves,
): Promise<void> {
  await ensureI18nNamespaces(["workspaces"]);
  const saved = state === "saved";
  const show = saved ? toast.success : toast.error;
  show(t(`workspaces.preview.desktopBrowserDownload.${saved ? "savedToast" : "failedToast"}`, { name: filename }), {
    duration: NOTICE_MS,
    cancel: saved ? { label: t("common.driveSave.choose"), onClick: () => chooseDownload(saves, id) } : undefined,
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
