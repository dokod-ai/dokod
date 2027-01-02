import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { IDriveSaves, IDriveItemViewer } from "../../drive/contract";
import { useEffect, useRef, useState } from "react";

import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@dokod/ui-system/components/empty";
import { Progress } from "@dokod/ui-system/components/progress";
import { CloseIcon } from "@dokod/ui-system/icons/system-icons";

import { formatLocaleNumber, useDokodI18n } from "../../../i18n";
import { formatBytes } from "../../workspaces/contract";
import { chooseDownload, downloadPercent, roughTime, savePickedFile, type WrongDownload } from "../application/downloads";
import type { DesktopBrowserDownload, DesktopBrowserDownloadAction } from "../contract";
import { DownloadStateIcon } from "./DownloadStateIcon";

interface DownloadProps {
  readonly download: DesktopBrowserDownload;
  readonly act: (id: string, action: DesktopBrowserDownloadAction) => void;
}

function formatTimeLeft(seconds: number): string {
  const { value, unit } = roughTime(seconds);
  return formatLocaleNumber(value, { style: "unit", unit, unitDisplay: "short" });
}

function DownloadStatus({ download }: { readonly download: DesktopBrowserDownload }) {
  const { t } = useDokodI18n();
  const { state, receivedBytes, totalBytes, secondsLeft } = download;
  if (state !== "saving") {
    return (
      <span
        key={state}
        role={state === "failed" ? "alert" : "status"}
        className={state === "failed" ? "text-[var(--state-danger)]" : undefined}
      >
        {t(`workspaces.preview.desktopBrowserDownload.${state}`)}
      </span>
    );
  }
  const received = formatBytes(receivedBytes);
  return (
    <span className="flex flex-wrap gap-x-2 tabular-nums">
      <span>
        {totalBytes > 0
          ? `${received} / ${formatBytes(totalBytes)}`
          : t("workspaces.preview.desktopBrowserDownload.received", { received })}
      </span>
      {secondsLeft === undefined ? null : (
        <span>
          {t("workspaces.preview.desktopBrowserDownload.timeLeft", { time: formatTimeLeft(secondsLeft) })}
        </span>
      )}
    </span>
  );
}

function DownloadProgress({ download }: { readonly download: DesktopBrowserDownload }) {
  const { t } = useDokodI18n();
  const percent = downloadPercent(download);
  if (download.state !== "saving" || percent === null) return null;
  return (
    <Progress aria-label={t("workspaces.preview.desktopBrowserDownload.aria")} value={percent} tone="brand" />
  );
}

function useMainAction({ state }: DesktopBrowserDownload) {
  const { t } = useDokodI18n();
  if (state === "saving") return { action: "cancel", label: t("common.actions.cancel") } as const;
  const action = state === "saved" ? "reveal" : "retry";
  return { action, label: t(`workspaces.preview.desktopBrowserDownload.${action}`) } as const;
}

/** The upload of a saved download to Drive: the file that the user picks may be another one. */
function useDownloadSave(download: DesktopBrowserDownload) {
  const { t } = useDokodI18n();
  const saves = useService(IDriveSaves);
  const viewer = useService(IDriveItemViewer);
  const [choosing, setChoosing] = useState(false);
  const [wrong, setWrong] = useState<WrongDownload | null>(null);
  const [uploading, setUploading] = useState(false);
  const state = useSnapshot(saves.store)["file:desktop:" + download.id];
  const item = state?.item;
  const saving = state?.status === "saving";
  // Downloading it again keeps the id, but a file picked for the last one says nothing about this one.
  const downloading = download.state === "saving";
  useEffect(() => {
    if (downloading) setWrong(null);
  }, [downloading]);
  const choose = () => {
    setChoosing(true);
    chooseDownload(saves, download, (result) => {
      setChoosing(false);
      if (result !== "cancelled") setWrong(result === "uploading" ? null : result);
    });
  };
  const uploadSeparately = (picked: WrongDownload) => {
    setUploading(true);
    void savePickedFile(saves, picked.file).finally(() => {
      setUploading(false);
      // The file may have been downloaded again meanwhile, and another wrong one picked for it.
      setWrong((current) => (current === picked ? null : current));
    });
  };
  if (download.state !== "saved") return { busy: false, button: null, notice: null };
  return {
    /** The user is in the middle of it, so the line has to stay. */
    busy: choosing || wrong !== null,
    button: wrong ? null : (
      <Button type="button" variant="outline" size="xs" disabled={saving}
        onClick={() => item ? viewer.openById(item.id) : choose()}>
        {item ? t("agent.deliverables.viewSavedInDrive") : saving ? t("drive.preview.savingToDrive") : t("common.driveSave.choose")}
      </Button>
    ),
    notice: wrong ? (
      <div role="alert" data-slot="desktop-browser-download-wrong-file" className="flex flex-col gap-1.5">
        <span className="[overflow-wrap:anywhere] text-[var(--status-warning-strong)]">
          {t(`common.driveSave.wrongFile.${wrong.reason}`, { downloaded: download.filename, picked: wrong.file.name })}
        </span>
        <span className="flex flex-wrap gap-2">
          <Button type="button" size="xs" disabled={uploading} onClick={choose}>
            {t("common.driveSave.chooseAgain")}
          </Button>
          <Button type="button" size="xs" variant="outline" disabled={uploading} onClick={() => uploadSeparately(wrong)}>
            {uploading ? t("drive.preview.savingToDrive") : t("common.driveSave.uploadSeparately")}
          </Button>
        </span>
      </div>
    ) : null,
  };
}

/** A download in a tab that has no page, where the page would be. */
export function DownloadCard({ download, act }: DownloadProps) {
  const { t } = useDokodI18n();
  const { action, label } = useMainAction(download);
  const save = useDownloadSave(download);
  return (
    <Empty
      className="text-[var(--text-primary)]"
      role="region"
      aria-label={t("workspaces.preview.desktopBrowserDownload.aria")}
      data-slot="desktop-browser-download"
      data-state={download.state}
    >
      <EmptyHeader className="w-full">
        <EmptyMedia variant="icon">
          <DownloadStateIcon download={download} size={20} />
        </EmptyMedia>
        <EmptyTitle className="max-w-full [overflow-wrap:anywhere]">{download.filename}</EmptyTitle>
        <EmptyDescription className="flex justify-center">
          <DownloadStatus download={download} />
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="gap-4">
        <DownloadProgress download={download} />
        {save.notice}
        {save.button}
        <Button
          type="button"
          size="sm"
          variant={action === "cancel" ? "outline" : "default"}
          onClick={() => act(download.id, action)}
        >
          {label}
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** How long the line of a saved file stays on screen. */
const SAVED_LINE_MS = 10_000;

/**
 * The downloads of a tab that has a page, under the address bar. The line of a saved file leaves by
 * itself, but not while the panel is collapsed (`visible`), or while the pointer is on any line:
 * the buttons under it would move.
 */
export function DownloadLines({
  downloads,
  act,
  visible,
}: Pick<DownloadProps, "act"> & {
  readonly downloads: readonly DesktopBrowserDownload[];
  readonly visible: boolean;
}) {
  const [pointed, setPointed] = useState(false);
  return (
    <div className="shrink-0" onPointerEnter={() => setPointed(true)} onPointerLeave={() => setPointed(false)}>
      {downloads.map((download) => (
        <DownloadLine key={download.id} download={download} act={act} mayLeave={visible && !pointed} />
      ))}
    </div>
  );
}

function DownloadLine({ download, act, mayLeave }: DownloadProps & { readonly mayLeave: boolean }) {
  const { t } = useDokodI18n();
  const { action, label } = useMainAction(download);
  const leave = useRef(() => {});
  leave.current = () => act(download.id, "dismiss");
  const save = useDownloadSave(download);
  const leaves = download.state === "saved" && mayLeave && !save.busy;
  useEffect(() => {
    if (!leaves) return undefined;
    const timer = setTimeout(() => leave.current(), SAVED_LINE_MS);
    return () => clearTimeout(timer);
  }, [leaves]);
  return (
    <section
      aria-label={t("workspaces.preview.desktopBrowserDownload.aria")}
      data-slot="desktop-browser-download"
      data-state={download.state}
      className="flex items-center gap-2.5 border-b border-[var(--border-1)] px-3 py-1.5 type-meta"
    >
      <DownloadStateIcon download={download} size={15} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap gap-x-2 text-[var(--text-secondary)]">
          <span className="max-w-full truncate font-medium text-[var(--text-primary)]">{download.filename}</span>
          <DownloadStatus download={download} />
        </div>
        <DownloadProgress download={download} />
        {save.notice}
      </div>
      {save.button}
      <Button type="button" size="xs" variant="ghost" onClick={() => act(download.id, action)}>
        {label}
      </Button>
      {download.state === "saving" ? null : (
        <BareIconButton
          size="sm"
          className="size-6 shrink-0"
          aria-label={t("workspaces.preview.desktopBrowserDownload.dismiss")}
          title=""
          onClick={() => act(download.id, "dismiss")}
        >
          <CloseIcon aria-hidden size={13} />
        </BareIconButton>
      )}
    </section>
  );
}
