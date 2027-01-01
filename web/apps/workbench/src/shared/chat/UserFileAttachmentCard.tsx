import { DriveSaveAction } from "../../modules/drive/presentation";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import { RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../i18n";
import { resolveDriveFileIconKey } from "../../modules/drive/contract";
import { QuickTooltip } from "../QuickTooltip";
import { resolveUserAttachmentTypeLabel } from "./userAttachmentPresentation";

export interface UserFileAttachmentCardProps {
  readonly attachmentId?: string;
  readonly name: string;
  readonly mimeType?: string;
  readonly status?: "ready" | "uploading" | "loading" | "error";
  readonly error?: string;
  readonly onWarm?: (priority: "high" | "intent") => void;
  readonly onPreview?: (opener: HTMLElement | null) => void;
  readonly onRetry?: () => void;
}

/**
 * Shared horizontal file card for user-uploaded attachments across optimistic
 * (uploading / accepted) and canonical historical messages. Clicking opens
 * preview; download lives inside the preview panel / lightbox header.
 */
export function UserFileAttachmentCard({
  attachmentId,
  name,
  mimeType,
  status = "ready",
  error,
  onWarm,
  onPreview,
  onRetry,
}: UserFileAttachmentCardProps) {
  const { t } = useDokodI18n();
  const iconKey = resolveDriveFileIconKey(name, mimeType);
  const typeLabel = resolveUserAttachmentTypeLabel(
    name,
    mimeType,
    t("agent.conversation.fileFallbackName"),
  );
  const isError = status === "error" || Boolean(error);
  const isUploading = status === "uploading";
  const isLoading = status === "loading";
  const metaText = isError
    ? error || t("agent.composer.uploadFailed")
    : typeLabel;
  const uploadingLabel = t("agent.composer.uploading");
  const uploadingMeta = `${uploadingLabel}, ${typeLabel}`;
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < name.length - 1;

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
        <small className="dokod-historical-attachment__meta">
          {isUploading ? (
            <>
              <Spinner size={10} className="shrink-0" aria-hidden />
              <span className="truncate">{uploadingMeta}</span>
            </>
          ) : (
            <span className="truncate">{metaText}</span>
          )}
        </small>
      </span>
    </>
  );

  return (
    <div
      className="dokod-historical-attachment"
      data-uploading={isUploading ? "true" : undefined}
      data-error={isError ? "true" : undefined}
      data-previewable={onPreview ? "true" : undefined}
      data-agent-annotation-exclude="true"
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
      {attachmentId ? <DriveSaveAction input={{ kind: "attachment", id: attachmentId }} /> : null}
      {isError && onRetry ? (
        <span className="dokod-historical-attachment__actions">
          <QuickTooltip label={t("agent.historicalInput.retryFetch")}>
            <button
              type="button"
              className="dokod-historical-attachment__action"
              aria-label={t("agent.historicalInput.retryFetch")}
              onClick={onRetry}
            >
              <RetryLinedIcon size={14} aria-hidden />
            </button>
          </QuickTooltip>
        </span>
      ) : isLoading ? (
        <span className="dokod-historical-attachment__actions">
          <span className="dokod-historical-attachment__status" aria-hidden="true">
            <Spinner size={13} aria-hidden />
          </span>
        </span>
      ) : null}
    </div>
  );
}
