import { useEffect, useRef } from "react";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@dokod/ui-system/components/empty";
import {
  DeleteIcon,
  FolderOpenLinedIcon,
  LinkIcon,
  SearchIcon,
  UploadIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import type { IDriveService } from "../contract";
import { searchQueryTooLong } from "../domain/models";

const driveStates = {
  root: {
    Icon: FolderOpenLinedIcon,
    title: "drive.state.rootEmptyTitle",
  },
  folder: {
    Icon: FolderOpenLinedIcon,
    title: "drive.state.folderEmptyTitle",
    description: "drive.state.folderEmptyDescription",
  },
  trash: {
    Icon: DeleteIcon,
    title: "drive.state.trashEmptyTitle",
    description: "drive.state.trashEmptyDescription",
  },
  search: { Icon: SearchIcon, title: "common.commandPalette.noResults" },
  error: { Icon: WarningLinedIcon, title: "drive.state.errorTitle" },
} as const;

export function DriveState({
  kind,
  error,
  service,
  onUploadFiles,
  onClearSearch,
}: {
  kind: keyof typeof driveStates;
  error?: string;
  service: IDriveService;
  onUploadFiles?(): void;
  onClearSearch?(): void;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store);
  const paneVisible = usePaneVisibility();
  const linkTrigger = useRef<HTMLButtonElement | null>(null);
  const addingLink = state.dialog?.action === "create-link";
  // The dialog also opens from Quick Add. Only restore this button when it opened the dialog.
  useEffect(() => {
    if (paneVisible && addingLink) return;
    const trigger = linkTrigger.current;
    linkTrigger.current = null;
    if (paneVisible && trigger?.isConnected && document.activeElement === document.body) {
      trigger.focus({ preventScroll: true });
    }
  }, [addingLink, paneVisible]);

  const content = driveStates[kind];
  const invalidQuery = kind === "error" && state.searchActive && searchQueryTooLong(state.searchQuery.trim());
  const description = "description" in content ? t(content.description) : error;
  const clearSearch = onClearSearch ? (
    <Button type="button" variant="outline" size="sm" onClick={onClearSearch}>
      {t("common.commandPalette.clearAriaLabel")}
    </Button>
  ) : null;

  if (kind === "error" && !invalidQuery) {
    return (
      <WorkbenchError
        layout="block"
        className="drive-state dokod-page-empty"
        title={t(content.title)}
        message={error}
        retryLabel={t("common.actions.reload")}
        onRetry={() => service.refresh()}
      >
        {onClearSearch ? (
          <ErrorStateAction onClick={onClearSearch}>
            {t("common.commandPalette.clearAriaLabel")}
          </ErrorStateAction>
        ) : state.folderId !== "root" ? (
          <ErrorStateAction onClick={() => service.openFolder("root")}>
            {t("drive.state.backToMyFiles")}
          </ErrorStateAction>
        ) : null}
      </WorkbenchError>
    );
  }

  return (
    <Empty
      variant="boxed"
      className="drive-state dokod-page-empty gap-5 bg-[var(--surface-card)]"
      role={invalidQuery ? "alert" : kind === "search" ? "status" : undefined}
    >
      <EmptyHeader className="w-full max-w-md">
        <EmptyMedia variant="icon" aria-hidden>
          <content.Icon
            size={20}
            className={kind === "error" ? "text-[var(--status-warning-strong)]" : undefined}
          />
        </EmptyMedia>
        <EmptyTitle asChild>
          <h2>{invalidQuery ? t(error ?? "") : t(content.title)}</h2>
        </EmptyTitle>
        {description && !invalidQuery ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {kind === "search" || invalidQuery ? (
        <EmptyContent>{clearSearch}</EmptyContent>
      ) : kind === "root" && state.canAdd ? (
        <EmptyContent className="drive-state-actions" data-testid="drive-root-empty-actions">
          {onUploadFiles ? (
            <Button type="button" variant="default" size="sm" onClick={onUploadFiles}>
              <UploadIcon size={14} aria-hidden />
              {t("drive.page.uploadFiles")}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-haspopup="dialog"
            onClick={(event) => {
              linkTrigger.current = event.currentTarget;
              service.beginAction("create-link");
            }}
          >
            <LinkIcon size={14} aria-hidden />
            {t("drive.page.addLink")}
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
