import type { KeyboardEvent } from "react";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import { useDokodI18n } from "../../i18n";
import { resolveDriveFileIconKey } from "../../modules/drive/contract";
import { WorkbenchError } from "../WorkbenchError";
import { ConversationImageContextMenu } from "./ConversationMessages";
import { resolveUserAttachmentTypeLabel } from "./userAttachmentPresentation";

export interface UserFileAttachmentCardProps {
  readonly attachmentId?: string;
  readonly name: string;
  readonly mimeType?: string;
  readonly status?: "ready" | "uploading" | "loading" | "error";
  readonly error?: string;
  readonly onWarm?: (priority: "high" | "intent") => void;
  readonly onPreview?: (opener: HTMLElement | null) => void;
  readonly onDownload?: () => void;
  readonly onRetry?: () => void;
}

/**
 * Shared horizontal file card for user-uploaded attachments across optimistic
 * (uploading / accepted) and canonical historical messages. Clicking opens
 * preview; download and save to Drive live in the context menu.
 */
export function UserFileAttachmentCard({
  attachmentId,
  name,
  mimeType,
  status = "ready",
  error,
  onWarm,
  onPreview,
  onDownload,
  onRetry,
}: UserFileAttachmentCardProps) {
  const { t } = useDokodI18n();
  const iconKey = resolveDriveFileIconKey(name, mimeType);
  const typeLabel = resolveUserAttachmentTypeLabel(
    name,
    mimeType,
    t("agent.conversation.fileFallbackName"),
  );
  const isUploading = status === "uploading";
  const isLoading = status === "loading";
  const isError = !isLoading && (status === "error" || Boolean(error));
  const uploadingLabel = t("agent.composer.uploading");
  const uploadingMeta = `${uploadingLabel}, ${typeLabel}`;
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < name.length - 1;
  const hasMenu = Boolean(attachmentId || onDownload);

  // macOS browsers have no key that opens a context menu, so Shift+F10 is handled here.
  const openMenuFromKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!hasMenu || event.key !== "F10" || !event.shiftKey) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left,
        clientY: rect.bottom,
      }),
    );
  };

  const cardBody = (
    <>
      <span className="dokod-historical-attachment__icon" aria-hidden="true">
        <img
          alt=""
          draggable={false}
          src={bootstrapArtifactIconUrls[iconKey]}
          className="size-full object-contain"
        />
      </span>
      <span className="dokod-historical-attachment__body">
        <strong className="dokod-historical-attachment__name flex">
          <span className="truncate">
            {hasExtension ? name.slice(0, dot) : name}
          </span>
          {hasExtension && (
            <bdi className="max-w-[calc(100%-1em)] shrink-0 truncate" dir="ltr">
              {name.slice(dot)}
            </bdi>
          )}
        </strong>
        {isError ? null : (
          <small className="dokod-historical-attachment__meta">
            {isUploading ? (
              <>
                <Spinner size={10} className="shrink-0" aria-hidden />
                <span className="truncate">{uploadingMeta}</span>
              </>
            ) : (
              <span className="truncate">{typeLabel}</span>
            )}
          </small>
        )}
      </span>
    </>
  );

  return (
    <ConversationImageContextMenu
      attachmentId={attachmentId}
      onDownload={onDownload}
      downloadLabel={t("drive.preview.downloadFile")}
      disabled={!hasMenu}
      asChild
    >
      <div
        className="dokod-historical-attachment"
        data-uploading={isUploading ? "true" : undefined}
        data-error={isError ? "true" : undefined}
        data-previewable={onPreview ? "true" : undefined}
        data-agent-annotation-exclude="true"
        onKeyDown={openMenuFromKeyboard}
      >
        <OverflowTooltip
          label={name}
          targetSelector=".dokod-historical-attachment__name > span.truncate"
        >
          {onPreview ? (
            <button
              type="button"
              className="dokod-historical-attachment__preview"
              aria-label={t("agent.historicalInput.previewAria", { name })}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") onWarm?.("intent");
              }}
              onPointerDown={(event) => {
                if (event.pointerType === "mouse" && event.button !== 0) return;
                onWarm?.("high");
              }}
              onFocus={() => onWarm?.("intent")}
              onClick={(event) => onPreview(event.currentTarget)}
            >
              {cardBody}
            </button>
          ) : (
            <div className="dokod-historical-attachment__preview dokod-historical-attachment__preview--static">
              {cardBody}
            </div>
          )}
        </OverflowTooltip>
        {isError ? (
          <WorkbenchError
            layout="compact"
            live="off"
            className="dokod-historical-attachment__failure"
            message={error || t("agent.composer.uploadFailed")}
            retryLabel={t("agent.historicalInput.retryFetch")}
            onRetry={onRetry}
          />
        ) : isLoading ? (
          <span className="dokod-historical-attachment__actions">
            <span className="dokod-historical-attachment__status" aria-hidden="true">
              <Spinner size={13} aria-hidden />
            </span>
          </span>
        ) : null}
      </div>
    </ConversationImageContextMenu>
  );
}
