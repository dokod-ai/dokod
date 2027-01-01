import { useEffect } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@dokod/ui-system/components/dialog";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { DownloadIcon } from "@dokod/ui-system/icons/system-icons";
import { finishBootLoader } from "../../host/bootLoader";
import { useDokodI18n } from "../../i18n";
import { MAC_APP_DOWNLOAD_URL } from "../../shared/desktopShell";
import { desktopUpdaterBridge, IDesktopUpdate } from "./contract";

/** Nothing closes it: only Server admitting this window again takes it away. */
export function DesktopUpgradeDialog() {
  const { t } = useDokodI18n();
  useEffect(() => finishBootLoader({ immediate: true }), []);
  return (
    <Dialog open>
      <DialogContent showCloseButton={false} data-testid="desktop-upgrade">
        <DialogHeader className="pr-0">
          <DialogTitle>{t("common.desktopUpdate.requiredTitle")}</DialogTitle>
          <DialogDescription>{t("common.desktopUpdate.requiredDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3">
          {desktopUpdaterBridge() ? <RequiredUpdate /> : <InstallerDownload />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RequiredUpdate() {
  const service = useService(IDesktopUpdate);
  const { state, pending, looked } = useSnapshot(service.store);
  const { t } = useDokodI18n();
  useEffect(() => void service.check(), [service]);
  // The updater has answered and has nothing to install: it does not run in this copy of the app, or found no release.
  if (state.status === "idle" && looked) return <InstallerDownload />;
  const label = state.status === "idle" ? t("common.desktopUpdate.checking") : t(`common.desktopUpdate.${state.status}`, {
    version: state.version,
    percent: Math.floor(state.status === "downloading" ? state.percent : 0),
  });
  if (state.status === "available" || state.status === "ready" || state.status === "error") {
    return (
      <>
        <div className="flex w-full items-center justify-between gap-3">
          <p role="status" className="m-0 min-w-0 text-[12px] text-[var(--text-tertiary)]">{label}</p>
          <Button type="button" className="shrink-0" disabled={pending} onClick={() => void service.activate()}>
            {t(state.status === "ready" ? "common.desktopUpdate.readyAction" : "common.desktopUpdate.availableAction")}
          </Button>
        </div>
        {state.status === "error" && <InstallerDownload />}
      </>
    );
  }
  return (
    <p role="status" className="m-0 inline-flex w-full items-center gap-2 text-[13px] text-[var(--text-secondary)] tabular-nums">
      <Spinner size={14} />
      {label}
    </p>
  );
}

function InstallerDownload() {
  const { t } = useDokodI18n();
  return (
    <Button asChild variant="outline">
      <a href={MAC_APP_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
        <DownloadIcon aria-hidden="true" size={14} />
        {t("common.desktopUpdate.downloadInstaller")}
      </a>
    </Button>
  );
}
