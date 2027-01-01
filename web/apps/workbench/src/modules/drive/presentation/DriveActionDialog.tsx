import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Input } from "@dokod/ui-system/components/input";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { FolderIcon } from "@dokod/ui-system/icons";
import {
  CheckIcon,
  CopyIcon,
  CreateFolderLinedIcon,
  DeleteIcon,
  LinkIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useComposedInputValue } from "@dokod/ui-react-hooks";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { type Snapshot } from "valtio";
import { useId, useRef } from "react";
import { useDokodI18n } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import type { DialogAction, DriveDialog, IDriveService } from "../contract";
import { normalizeLinkURL } from "../domain/links";
import { DriveItemIcon } from "./DriveItemIcon";

function isSameLinkURL(candidate: string, original: string): boolean {
  const trimmedCandidate = candidate.trim();
  const trimmedOriginal = original.trim();
  if (trimmedCandidate === trimmedOriginal) return true;
  try {
    return normalizeLinkURL(trimmedCandidate) === normalizeLinkURL(trimmedOriginal);
  } catch {
    return false;
  }
}

const titleKeyByAction: Record<DialogAction, string> = {
  create: "drive.dialog.titles.create",
  "create-link": "drive.dialog.titles.createLink",
  "edit-link": "drive.dialog.titles.editLink",
  rename: "drive.dialog.titles.rename",
  move: "drive.dialog.titles.move",
  copy: "drive.dialog.titles.copy",
  delete: "drive.dialog.titles.delete",
};
export function DriveActionDialog({ service }: { service: IDriveService }) {
  const { t } = useDokodI18n();
  const paneVisible = usePaneVisibility();
  const state = usePaneSnapshot(service.store);
  // Keep portal visibility strictly tied to pane visibility so a background
  // keep-alive Drive submission never leaves a modal backdrop/focus lock on
  // `document.body` while the user is on another page; DriveService still
  // completes the in-flight request and `usePaneSnapshot` resyncs on return.
  const dialog = paneVisible ? state.dialog : null;
  if (dialog?.action === "delete") {
    return (
      <ConfirmationDialog
        open
        onOpenChange={(open) => {
          if (!open && !dialog.busy) service.closeDialog();
        }}
        title={t(titleKeyByAction.delete)}
        description={
          dialog.item?.kind === "folder"
            ? t("drive.dialog.descriptions.deleteFolder")
            : t("drive.dialog.descriptions.deleteFile")
        }
        cancelLabel={t("common.actions.cancel")}
        confirmLabel={dialog.busy ? t("drive.dialog.working") : t(titleKeyByAction.delete)}
        confirmBusy={dialog.busy}
        tone="destructive"
        onConfirm={() => void service.submit()}
      >
        <div className="flex flex-col gap-3">
          {dialog.item ? (
            <div className="drive-action-summary">
              <DriveItemIcon item={dialog.item} />
              <span>{dialog.item.name}</span>
            </div>
          ) : null}
          {dialog.error ? (
            <p role="alert" className="drive-form-error m-0">
              {dialog.error}
            </p>
          ) : null}
        </div>
      </ConfirmationDialog>
    );
  }
  return (
    <Dialog
      open={!!dialog}
      onOpenChange={(open) => {
        if (!open) service.closeDialog();
      }}
    >
      {dialog && <DriveActionContent dialog={dialog} service={service} />}
    </Dialog>
  );
}

function DriveActionContent({
  dialog,
  service,
}: {
  dialog: Snapshot<DriveDialog>;
  service: IDriveService;
}) {
  const { t } = useDokodI18n();
  const showUrlSkeleton = useDelayedLoading(dialog.loading, 120);
  const showDestinationSkeleton = useDelayedLoading(dialog.destinationLoading, 120);
  const nameId = useId(),
    urlId = useId(),
    hintId = useId(),
    errorId = useId();
  const nameInput = useComposedInputValue({
    value: dialog.name,
    onCommit: (value) => service.setName(value),
  });
  const urlInput = useComposedInputValue({
    value: dialog.url,
    onCommit: (value) => service.setURL(value),
  });
  const composing = useRef(false);
  const compositionEnter = useRef(false);
  const destinationPathLabel =
    t("drive.page.myFiles") +
    dialog.destinationPath.map((c) => " / " + c.name).join("");
  const destinationText = t("drive.dialog.destinationPrefix", {
    path: destinationPathLabel,
  });
  const trimmedName = nameInput.value.trim();
  const trimmedUrl = urlInput.value.trim();
  const renameUnchanged =
    dialog.action === "rename" &&
    nameInput.value.normalize("NFC").trim() ===
      (dialog.item?.name ?? "").normalize("NFC").trim();
  const editLinkUnchanged =
    dialog.action === "edit-link" &&
    Boolean(dialog.originalURL) &&
    isSameLinkURL(urlInput.value, dialog.originalURL);
  const submitDisabled =
    dialog.busy ||
    dialog.loading ||
    dialog.destinationLoading ||
    !!dialog.destinationError ||
    (dialog.action === "create" && !trimmedName) ||
    (dialog.action === "create-link" && (!trimmedUrl || (dialog.nameEdited && !trimmedName))) ||
    (dialog.action === "rename" && (!trimmedName || renameUnchanged)) ||
    (dialog.action === "edit-link" &&
      (!dialog.originalURL || !trimmedUrl || editLinkUnchanged));

  return (
    <DialogContent
      closeLabel={t("common.actions.close")}
      className="dokod-dialog drive-dialog drive-action-dialog"
    >
      <DialogHeader>
        <DialogTitle>{t(titleKeyByAction[dialog.action])}</DialogTitle>
        {dialog.action === "create" || dialog.action === "rename" ? (
          <DialogDescription className="sr-only">
            {t(titleKeyByAction[dialog.action])}
          </DialogDescription>
        ) : (
          <DialogDescription>
            {dialog.action === "delete"
              ? dialog.item?.kind === "folder"
                ? t("drive.dialog.descriptions.deleteFolder")
                : t("drive.dialog.descriptions.deleteFile")
              : ["move", "copy"].includes(dialog.action)
                ? t("drive.dialog.descriptions.chooseDestination")
                : dialog.action === "create-link"
                  ? t("drive.dialog.descriptions.createLink")
                  : t("drive.dialog.descriptions.editLink", { name: dialog.item?.name ?? "" })}
          </DialogDescription>
        )}
      </DialogHeader>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!submitDisabled && !composing.current && !compositionEnter.current)
            void service.submit();
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onKeyDown={(event) => {
          // Suppress the submit without canceling the input method's confirmation key.
          if (event.key === "Enter")
            compositionEnter.current =
              composing.current || isImeKeyboardEvent(event);
        }}
        onKeyUp={(event) => {
          if (event.key === "Enter") compositionEnter.current = false;
        }}
        onBlur={() => {
          compositionEnter.current = false;
        }}
      >
        {["create-link", "edit-link"].includes(dialog.action) && <>
          <label className="drive-field-label" htmlFor={urlId}>{t("drive.dialog.urlLabel")}</label>
          <Input
            autoFocus
            id={urlId}
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={dialog.error ? errorId : undefined}
            placeholder="https://example.com"
            value={urlInput.value}
            disabled={dialog.busy || dialog.loading || (dialog.action === "edit-link" && !dialog.originalURL)}
            onChange={urlInput.onChange}
            onCompositionStart={urlInput.onCompositionStart}
            onCompositionEnd={urlInput.onCompositionEnd}
            onBlur={urlInput.onBlur}
          />
          {showUrlSkeleton && <div role="status" aria-label={t("drive.dialog.urlLoading")} className="drive-field-hint"><Skeleton className="inline-block h-3 w-32 align-middle" /></div>}
          <p className="drive-field-hint">{t("drive.dialog.urlHint")}</p>
          {dialog.action === "edit-link" && !dialog.loading && !dialog.originalURL && <Button type="button" variant="ghost" onClick={() => service.reloadLink()}>{t("drive.dialog.reloadUrl")}</Button>}
        </>}
        {["create", "create-link", "rename"].includes(dialog.action) && (
          <>
            <label className="drive-field-label" htmlFor={nameId}>
              {t("drive.dialog.nameLabel")}
            </label>
            <Input
              autoFocus={dialog.action !== "create-link"}
              id={nameId}
              aria-label={t("drive.dialog.nameLabel")}
              aria-describedby={dialog.error ? errorId : hintId}
              placeholder={
                dialog.action === "create"
                  ? t("drive.dialog.createNamePlaceholder")
                  : t("drive.dialog.renamePlaceholder")
              }
              value={nameInput.value}
              disabled={dialog.busy}
              onChange={nameInput.onChange}
              onCompositionStart={nameInput.onCompositionStart}
              onCompositionEnd={nameInput.onCompositionEnd}
              onBlur={nameInput.onBlur}
            />
            <p id={hintId} className="drive-field-hint">
              {t("drive.dialog.nameHint")}
            </p>
          </>
        )}
        {dialog.action === "delete" &&
          dialog.item && (
            <div className="drive-action-summary">
              <DriveItemIcon item={dialog.item} />
              <span>{dialog.item.name}</span>
            </div>
          )}
        {["move", "copy"].includes(dialog.action) && (
          <div className="drive-destination">
            <nav aria-label={t("drive.dialog.destinationPathAria")}>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="shrink-0"
                disabled={dialog.busy}
                onClick={() => service.browseDestination("root")}
              >
                {t("drive.page.myFiles")}
              </Button>
              {dialog.destinationPath.map((crumb) => (
                <span className="drive-destination-crumb" key={crumb.id}>
                  <span className="drive-crumb-separator" aria-hidden="true">
                    /
                  </span>
                  <OverflowTooltip
                    label={<span className="drive-tooltip-text">{crumb.name}</span>}
                    targetSelector=".truncate"
                    side="top"
                    align="start"
                  >
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="drive-destination-crumb-button min-w-0 shrink overflow-hidden"
                      disabled={dialog.busy}
                      onClick={() => service.browseDestination(crumb.id)}
                    >
                      <span className="min-w-0 truncate text-left">
                        {crumb.name}
                      </span>
                    </Button>
                  </OverflowTooltip>
                </span>
              ))}
            </nav>
            {dialog.destinationLoading ? (
              showDestinationSkeleton ? (
                <div role="status" aria-busy="true" aria-label={t("drive.dialog.loadingDestination")} className="grid gap-2"><Skeleton className="h-4 w-2/5" /><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-4/5" /></div>
              ) : null
            ) : (
              dialog.destinationItems.map((item) => (
                <OverflowTooltip
                  key={item.id}
                  label={<span className="drive-tooltip-text">{item.name}</span>}
                  targetSelector=".truncate"
                  side="top"
                  align="start"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    className="flex w-full min-w-0 shrink justify-start gap-2 overflow-hidden active:scale-100"
                    disabled={dialog.busy}
                    onClick={() => service.browseDestination(item.id)}
                  >
                    <FolderIcon size={16} aria-hidden className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-left">
                      {item.name}
                    </span>
                  </Button>
                </OverflowTooltip>
              ))
            )}
            {dialog.destinationCursor && !dialog.destinationLoading && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => service.loadDestinationMore()}
              >
                {t("drive.dialog.loadMoreFolders")}
              </Button>
            )}
            {!dialog.destinationLoading &&
              !dialog.destinationError &&
              !dialog.destinationItems.length && (
                <p className="drive-tree-empty">
                  {t("drive.dialog.noSubfolders")}
                </p>
              )}
            {dialog.destinationError && (
              <p role="alert">
                {dialog.destinationError}
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() =>
                    service.browseDestination(dialog.destinationId)
                  }
                >
                  {t("common.actions.retry")}
                </Button>
              </p>
            )}
            <OverflowTooltip
              label={<span className="drive-tooltip-text">{destinationText}</span>}
              side="top"
              align="start"
            >
              <p className="drive-destination-target drive-muted type-meta">
                {destinationText}
              </p>
            </OverflowTooltip>
          </div>
        )}
        {dialog.error && (
          <p id={errorId} role="alert" className="drive-form-error">
            {dialog.error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={dialog.busy}
            onClick={() => service.closeDialog()}
          >
            {t("common.actions.cancel")}
          </Button>
          <Button
            type="submit"
            variant="default"
            disabled={submitDisabled}
          >
            {dialog.busy ? (
              <Spinner size={14} />
            ) : dialog.action === "create" ? (
              <CreateFolderLinedIcon aria-hidden size={14} />
            ) : dialog.action === "create-link" || dialog.action === "edit-link" ? (
              <LinkIcon aria-hidden size={14} />
            ) : dialog.action === "copy" ? (
              <CopyIcon aria-hidden size={14} />
            ) : dialog.action === "delete" ? (
              <DeleteIcon aria-hidden size={14} />
            ) : (
              <CheckIcon aria-hidden size={14} />
            )}
            {dialog.busy
              ? t("drive.dialog.working")
              : dialog.action === "create"
                ? t("drive.dialog.submit.create")
                : dialog.action === "create-link"
                  ? t("drive.dialog.submit.createLink")
                : dialog.action === "edit-link"
                  ? t("drive.dialog.submit.editLink")
                : dialog.action === "rename"
                  ? t("drive.dialog.submit.rename")
                  : dialog.action === "move"
                    ? t("drive.dialog.submit.move")
                    : dialog.action === "copy"
                      ? t("drive.dialog.submit.copy")
                      : t(titleKeyByAction[dialog.action])}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
