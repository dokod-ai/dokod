import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { Progress } from "@dokod/ui-system/components/progress";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { Spinner } from "@dokod/ui-system/components/spinner";
import "./driveUploads.css";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@dokod/ui-system/components/popover";
import {
  AudioFileIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  FileArchiveIcon,
  FileCodeIcon,
  FileTextIcon,
  FolderIcon,
  ImageFileIcon,
  LoadingIcon as UploadProgressIcon,
  RetryLinedIcon,
  SpreadsheetFileIcon,
  UploadIcon,
  VideoFileIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { IDriveUploads, type UploadTask } from "../contract";
import { uploadPhaseLabel } from "../application/drive-upload-service";

function isActivePhase(phase: UploadTask["phase"]): boolean {
  return phase !== "completed" && phase !== "failed" && phase !== "canceled";
}

function isCancelableTask(task: UploadTask): boolean {
  if (task.kind === "folder") return isActivePhase(task.phase);
  return (
    task.phase === "queued" ||
    task.phase === "preparing" ||
    task.phase === "uploading" ||
    task.phase === "verifying"
  );
}

function resolveUploadIcon(task: Pick<UploadTask, "kind" | "name">) {
  if (task.kind === "folder") return [FolderIcon, "folder"] as const;
  if (/\.(png|jpe?g|gif|webp|svg|bmp|ico|tiff?|avif|heic)$/i.test(task.name)) {
    return [ImageFileIcon, "image"] as const;
  }
  if (/\.(mp3|wav|m4a|flac|ogg|aac)$/i.test(task.name)) {
    return [AudioFileIcon, "audio"] as const;
  }
  if (/\.(mp4|mov|webm|mkv|avi)$/i.test(task.name)) {
    return [VideoFileIcon, "video"] as const;
  }
  if (/\.(zip|tar|gz|7z|rar)$/i.test(task.name)) {
    return [FileArchiveIcon, "archive"] as const;
  }
  if (/\.(csv|xlsx?|ods|tsv)$/i.test(task.name)) {
    return [SpreadsheetFileIcon, "sheet"] as const;
  }
  if (/\.(json|tsx?|jsx?|py|go|css|html|md|sh|ya?ml|toml|rs|java|c|cpp)$/i.test(task.name)) {
    return [FileCodeIcon, "code"] as const;
  }
  return [FileTextIcon, "doc"] as const;
}

export function DriveUploads() {
  const { t } = useDokodI18n();
  const service = useService(IDriveUploads),
    state = useSnapshot(service.store);
  if (!state.tasks.length) return null;
  const activeTasks = state.tasks.filter((task) => isActivePhase(task.phase));
  const active = activeTasks.length;
  const failed = state.tasks.filter((task) => task.phase === "failed").length;
  const completed = state.tasks.filter((task) => task.phase === "completed").length;
  const finished = state.tasks.filter((task) => !isActivePhase(task.phase)).length;
  const hasFolderTask = state.tasks.some((task) => task.kind === "folder");
  const hasActiveFolder = activeTasks.some((task) => task.kind === "folder");
  const activeProgress = activeTasks.length
    ? activeTasks.reduce(
        (total, task) => total + Math.max(0, Math.min(100, task.progress)),
        0,
      ) /
      (activeTasks.length * 100)
    : null;
  const activePercent =
    activeProgress !== null ? Math.floor(activeProgress * 100) : 0;
  const indicatorTone = active
    ? "active"
    : failed
      ? "failed"
      : completed
        ? "completed"
        : "idle";

  function renderStatusCopy(task: UploadTask): string {
    if (task.kind === "folder" && task.folder) {
      const folder = task.folder;
      if (task.phase === "preparing") {
        return t("drive.uploads.folderPreparing", {
          created: folder.createdFolders,
          total: folder.totalFolders,
        });
      }
      if (task.phase === "uploading") {
        return t("drive.uploads.folderUploading", {
          progress: Math.floor(task.progress),
          completed: folder.completedFiles,
          total: folder.totalFiles,
        });
      }
      if (task.phase === "completed") {
        return folder.totalFiles === 0
          ? t("drive.uploads.folderCompletedEmpty")
          : t("drive.uploads.folderCompleted", { count: folder.totalFiles });
      }
      if (task.phase === "failed") {
        const failedCount =
          folder.failedFiles > 0 ? folder.failedFiles : folder.failedFolders;
        return folder.totalFiles === 0
          ? t("drive.uploads.folderFailedEmpty", { failed: failedCount })
          : t("drive.uploads.folderFailed", {
              failed: failedCount,
              completed: folder.completedFiles,
              total: folder.totalFiles,
            });
      }
      if (task.phase === "canceled") {
        return folder.completedFiles > 0 && folder.totalFiles > 0
          ? t("drive.uploads.folderCanceledProgress", {
              completed: folder.completedFiles,
              total: folder.totalFiles,
            })
          : uploadPhaseLabel(task.phase);
      }
    }
    return (
      uploadPhaseLabel(task.phase) +
      (task.phase === "uploading" ? " " + Math.floor(task.progress) + "%" : "")
    );
  }

  return (
    <Popover
      modal={false}
      open={state.open}
      onOpenChange={(open) => service.setOpen(open)}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="drive-upload-indicator"
          data-bottom-clearance=""
          data-tone={indicatorTone}
          data-failed={!active && failed > 0 ? "true" : undefined}
          aria-label={t("drive.uploads.indicatorAria", { active, failed })}
        >
          <span className="drive-upload-indicator-icon" aria-hidden="true">
            {active ? (
              <UploadProgressIcon size={15} progress={activeProgress} />
            ) : failed ? (
              <WarningLinedIcon size={15} />
            ) : completed ? (
              <CheckIcon size={15} />
            ) : (
              <UploadIcon size={15} />
            )}
          </span>
          <span className="drive-upload-indicator-label">
            <RollingText
              identityKey={indicatorTone}
              text={
                active
                  ? hasActiveFolder
                    ? t("drive.uploads.indicatorActiveProgress", {
                        count: active,
                        progress: activePercent,
                      })
                    : t("drive.uploads.indicatorActive", { count: active })
                  : failed
                    ? t("drive.uploads.indicatorFailed", { count: failed })
                    : t("drive.uploads.title")
              }
            />
          </span>
          <ChevronUpIcon
            size={14}
            className="drive-upload-indicator-chevron"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="drive-upload-panel"
        side="top"
        align="end"
        sideOffset={8}
        aria-labelledby="drive-upload-title"
        aria-describedby="drive-upload-description"
      >
        <header className="drive-upload-header">
          <div className="drive-upload-header-copy">
            <h2 id="drive-upload-title">{t("drive.uploads.title")}</h2>
            <p
              id="drive-upload-description"
              className="drive-upload-description"
              data-tone={indicatorTone}
            >
              <RollingText
                identityKey={indicatorTone}
                text={
                  active
                    ? hasActiveFolder
                      ? t("drive.uploads.descriptionActiveItems", { count: active })
                      : t("drive.uploads.descriptionActive", { count: active })
                    : failed
                      ? hasFolderTask
                        ? t("drive.uploads.descriptionFailedItems", { count: failed })
                        : t("drive.uploads.descriptionFailed", { count: failed })
                      : completed
                        ? hasFolderTask
                          ? t("drive.uploads.descriptionCompletedItems", { count: completed })
                          : t("drive.uploads.descriptionCompleted", { count: completed })
                        : t("drive.uploads.descriptionIdle")
                }
              />
            </p>
          </div>
          <div className="drive-upload-header-actions">
            {active > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => service.cancelAll()}
              >
                {t("drive.uploads.cancelAll")}
              </Button>
            ) : null}
            {finished > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => service.clearFinished()}
              >
                {t("common.actions.clear")}
              </Button>
            ) : null}
            <QuickTooltip label={t("drive.uploads.collapseAria")}>
              <PopoverClose asChild>
                <BareIconButton
                  size="md"
                  aria-label={t("drive.uploads.collapseAria")}
                >
                  <ChevronDownIcon size={15} />
                </BareIconButton>
              </PopoverClose>
            </QuickTooltip>
          </div>
        </header>
        <div className="drive-upload-list">
          {state.tasks.map((task) => {
            const working = [
              "preparing",
              "uploading",
              "verifying",
              "saving",
            ].includes(task.phase);
            const cancelable = isCancelableTask(task);
            const dismissible = !isActivePhase(task.phase);
            const showCurrentFile =
              task.kind === "folder" &&
              task.phase === "uploading" &&
              Boolean(task.folder?.currentFileName);
            const inlineFileError =
              task.kind === "file" &&
              task.phase === "failed" &&
              Boolean(task.error);
            const [TaskIcon, iconTone] = resolveUploadIcon(task);
            return (
              <div
                className="drive-upload-task"
                data-phase={task.phase}
                key={task.id}
              >
                <span
                  className="drive-upload-icon"
                  data-tone={iconTone}
                  aria-hidden="true"
                >
                  <TaskIcon size={16} />
                </span>
                <div className="drive-upload-body">
                  <OverflowTooltip label={task.name}>
                    <span className="drive-upload-name">{task.name}</span>
                  </OverflowTooltip>
                  {inlineFileError ? (
                    <p role="alert" className="drive-upload-error-inline">
                      <WarningLinedIcon size={12} aria-hidden="true" />
                      <span>{task.error}</span>
                    </p>
                  ) : (
                    <>
                      <span
                        className="drive-upload-status"
                        data-phase={task.phase}
                      >
                        {working ? (
                          <Spinner size={11} />
                        ) : task.phase === "completed" ? (
                          <CheckIcon size={12} aria-hidden="true" />
                        ) : task.phase === "failed" ? (
                          <WarningLinedIcon size={12} aria-hidden="true" />
                        ) : null}
                        <RollingText
                          identityKey={`${task.id}:${task.kind}:${task.phase}`}
                          text={renderStatusCopy(task)}
                        />
                      </span>
                      {showCurrentFile && task.folder ? (
                        <OverflowTooltip label={task.folder.currentFileName}>
                          <span className="drive-upload-substatus">
                            {t("drive.uploads.folderUploadingFile", {
                              name: task.folder.currentFileName,
                            })}
                          </span>
                        </OverflowTooltip>
                      ) : null}
                      {task.error ? (
                        <p role="alert" className="drive-upload-error">
                          {task.error}
                        </p>
                      ) : null}
                    </>
                  )}
                  {working ? (
                    <Progress
                      tone="brand"
                      className="drive-upload-progress"
                      value={task.progress}
                      aria-label={t("drive.uploads.progressAria", {
                        name: task.name,
                      })}
                    />
                  ) : null}
                </div>
                {(cancelable || dismissible) ? (
                  <div className="drive-upload-actions">
                    {task.phase === "failed" ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="drive-upload-retry"
                        onClick={() => service.retry(task.id)}
                      >
                        <RetryLinedIcon size={12} aria-hidden="true" />
                        {t("common.actions.retry")}
                      </Button>
                    ) : null}
                    {cancelable ? (
                      <QuickTooltip label={t("common.actions.cancel")}>
                        <BareIconButton
                          size="md"
                          className="drive-upload-dismiss"
                          aria-label={t("common.actions.cancel")}
                          onClick={() => service.cancel(task.id)}
                        >
                          <CloseIcon size={14} />
                        </BareIconButton>
                      </QuickTooltip>
                    ) : (
                      <QuickTooltip label={t("common.actions.close")}>
                        <BareIconButton
                          size="md"
                          className="drive-upload-dismiss"
                          aria-label={t("common.actions.close")}
                          onClick={() => service.dismiss(task.id)}
                        >
                          <CloseIcon size={14} />
                        </BareIconButton>
                      </QuickTooltip>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
