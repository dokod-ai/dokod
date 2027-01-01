import { DriveSaveAction } from "../../drive/presentation";
import { memo, useCallback, useMemo, useState } from "react";
import { dokodRequestTimeoutMs } from "@dokod/sdk";
import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import { Badge } from "@dokod/ui-system/components/badge";
import { Button } from "@dokod/ui-system/components/button";
import { toast } from "@dokod/ui-system/components/sonner";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import {
  CloudRuntimeLinedIcon,
  CodeXmlIcon,
  ConnectorLinedIcon,
  DownloadIcon,
  FileTextIcon,
  GitBranchIcon,
  GitHubBrandIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  ImageFileIcon,
  LarkBrandIcon,
  LocalRuntimeLinedIcon,
  LocateCrosshairLinedIcon,
  OpenLinkLinedIcon,
  DiscordColorBrandIcon,
  SlackBrandIcon,
  TaskIcon,
  TelegramBrandIcon,
  WebIcon,
} from "@dokod/ui-system/icons";
import { formatLocaleDateTime, useDokodI18n } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { downloadFileFromUrl } from "../../../shared/fileDownload";
import { formatFileSize } from "../../../shared/formatFileSize";
import {
  formatRelativeOutputTime,
  outputKindLabelKey,
} from "../../../shared/outputSearchPresentation";
import {
  buildOutputLocateTarget,
  type PaletteOutputItem,
} from "../domain/paletteOutputs";
import type { PaletteSourceIconKind, PaletteSourceItem } from "../domain/paletteSources";
import type { PaletteDisplayItem } from "../domain/paletteViewModel";
import {
  canResolveOutputPreview,
  OutputContentPreview,
  resolveOutputPreviewTarget,
  type OutputPreviewAttachmentsPort,
  type OutputPreviewDrivePort,
  type OutputPreviewTarget,
} from "./OutputContentPreview";

export { formatRelativeOutputTime, outputKindLabelKey };

export const OutputItemIcon = memo(function OutputItemIcon({
  item,
  size = 15,
}: {
  readonly item: PaletteOutputItem;
  readonly size?: number;
}) {
  if (item.kind === "pull-request") {
    if (item.prState === "merged") return <GitMergeIcon aria-hidden size={size} />;
    if (item.prState === "draft") return <GitPullRequestDraftIcon aria-hidden size={size} />;
    if (item.prState === "closed") return <GitPullRequestClosedIcon aria-hidden size={size} />;
    return <GitPullRequestIcon aria-hidden size={size} />;
  }
  if (item.kind === "image") return <ImageFileIcon aria-hidden size={size} />;
  if (item.kind === "html") return <CodeXmlIcon aria-hidden size={size} />;
  if (item.kind === "web-preview") return <WebIcon aria-hidden size={size} />;
  return <FileTextIcon aria-hidden size={size} />;
});

export const SourceItemIcon = memo(function SourceItemIcon({
  kind,
  size = 15,
}: {
  readonly kind: PaletteSourceIconKind;
  readonly size?: number;
}) {
  switch (kind) {
    case "cloud":
      return <CloudRuntimeLinedIcon aria-hidden size={size} />;
    case "local":
      return <LocalRuntimeLinedIcon aria-hidden size={size} />;
    case "repo":
      return <GitBranchIcon aria-hidden size={size} />;
    case "github":
      return <GitHubBrandIcon aria-hidden size={size} />;
    case "feishu":
      return <LarkBrandIcon aria-hidden size={size} />;
    case "slack":
      return <SlackBrandIcon aria-hidden size={size} />;
    case "telegram":
      return <TelegramBrandIcon aria-hidden size={size} />;
    case "discord":
      return <DiscordColorBrandIcon aria-hidden size={size} />;
    default:
      return <ConnectorLinedIcon aria-hidden size={size} />;
  }
});

export function prStatusTone(
  prState: PaletteOutputItem["prState"],
): "ok" | "info" | "warn" | "err" | "idle" {
  switch (prState) {
    case "open":
      return "ok";
    case "merged":
      return "info";
    case "closed":
      return "err";
    case "draft":
    default:
      return "idle";
  }
}

export function sourceStatusTone(
  live: boolean,
  statusLabel: string,
  t: ReturnType<typeof useDokodI18n>["t"],
): "ok" | "warn" | "idle" {
  if (live) return "ok";
  if (
    statusLabel === t("common.commandPalette.sources.needsAuth") ||
    statusLabel === t("common.commandPalette.sources.reauthRequired")
  ) {
    return "warn";
  }
  return "idle";
}

/** HTML previews show the rendered page only, so its source is offered as a download. */
function HtmlDownloadButton({
  target,
  attachments,
  driveViewer,
}: {
  readonly target: OutputPreviewTarget;
  readonly attachments?: OutputPreviewAttachmentsPort | null;
  readonly driveViewer?: OutputPreviewDrivePort | null;
}) {
  const { t } = useDokodI18n();
  const [downloading, setDownloading] = useState(false);
  const isHtml =
    target.source !== "screenshot" &&
    ((target.source === "attachment" && target.forceHtml) ||
      isWorkspaceHtmlFile(target.title, target.mimeType));
  const canDownload =
    target.source === "drive"
      ? driveViewer?.resolveItemPreview && driveViewer.download
      : attachments?.resolveDownload;
  if (!isHtml || !canDownload) return null;
  const download = async () => {
    setDownloading(true);
    try {
      const signal = AbortSignal.timeout(dokodRequestTimeoutMs);
      if (target.source === "drive") {
        const resolved = await driveViewer?.resolveItemPreview?.(target.itemId, signal);
        if (resolved) driveViewer?.download?.(resolved.item);
      } else {
        const file = await attachments?.resolveDownload?.(target.attachmentId, signal);
        if (file) await downloadFileFromUrl(file.url, file.fileName || target.title);
      }
    } catch (error) {
      toast.error(errorMessage(error, t("workspaces.preview.attachment.downloadFailedToast")));
    } finally {
      setDownloading(false);
    }
  };
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      data-testid="palette-html-download-btn"
      data-palette-action-btn=""
      disabled={downloading}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void download()}
    >
      <DownloadIcon aria-hidden size={13} />
      {t("workspaces.preview.attachment.downloadFile")}
    </Button>
  );
}

export function OutputPreviewPane({
  item,
  attachments,
  driveViewer,
  onOpen,
  onLocateConversation,
  onOpenTask,
}: {
  readonly item: PaletteOutputItem;
  readonly attachments?: OutputPreviewAttachmentsPort | null;
  readonly driveViewer?: OutputPreviewDrivePort | null;
  readonly onOpen: (item: PaletteOutputItem) => void;
  readonly onLocateConversation: (item: PaletteOutputItem) => void;
  readonly onOpenTask: (taskThreadId: string) => void;
}) {
  const { t, locale } = useDokodI18n();
  const [unsupportedTargetKey, setUnsupportedTargetKey] = useState("");
  const kindLabel = t(outputKindLabelKey(item.kind));
  const formattedTime = item.timestampMs
    ? formatLocaleDateTime(
        new Date(item.timestampMs),
        { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
        locale,
      )
    : "";
  const formattedSize = formatFileSize(item.sizeBytes);
  const canLocateConversation = Boolean(buildOutputLocateTarget(item));
  const canOpenDirect = Boolean(
    item.pullRequest || item.driveItemId || item.attachmentId || item.url,
  );
  const previewTarget = useMemo(() => resolveOutputPreviewTarget(item), [item]);
  const showContentPreview = Boolean(
    previewTarget &&
      unsupportedTargetKey !== previewTarget.key &&
      canResolveOutputPreview(previewTarget, attachments, driveViewer),
  );
  const handlePreviewUnsupported = useCallback(() => {
    if (previewTarget) {
      setUnsupportedTargetKey(previewTarget.key);
    }
  }, [previewTarget]);
  const handleOpenPreview = useCallback(() => {
    if (canOpenDirect) onOpen(item);
  }, [canOpenDirect, item, onOpen]);

  const compactMetaItems: Array<{ readonly key: string; readonly label: string; readonly value: string; readonly mono?: boolean }> = [];
  if (item.sourceConversationTitle) {
    compactMetaItems.push({
      key: "conversation",
      label: t("common.commandPalette.outputs.metaConversation"),
      value: item.sourceConversationTitle,
    });
  }
  if (item.taskTitle) {
    compactMetaItems.push({
      key: "task",
      label: t("common.commandPalette.outputs.metaTask"),
      value: item.taskTitle,
    });
  }
  if (formattedSize) {
    compactMetaItems.push({
      key: "size",
      label: t("common.commandPalette.outputs.metaSize"),
      value: formattedSize,
      mono: true,
    });
  }
  if (formattedTime) {
    compactMetaItems.push({
      key: "updated",
      label: t("common.commandPalette.outputs.metaUpdated"),
      value: formattedTime,
      mono: true,
    });
  }

  const metaRows: Array<{ readonly label: string; readonly value: string; readonly mono?: boolean }> = [];
  if (item.pullRequest?.repository) {
    metaRows.push({
      label: t("common.commandPalette.outputs.metaRepository"),
      value: item.pullRequest.repository,
      mono: true,
    });
  } else {
    metaRows.push({
      label: t("common.commandPalette.outputs.metaType"),
      value: kindLabel,
    });
  }
  if (item.sourceConversationTitle) {
    metaRows.push({
      label: t("common.commandPalette.outputs.metaConversation"),
      value: item.sourceConversationTitle,
    });
  }
  if (item.taskTitle) {
    metaRows.push({
      label: t("common.commandPalette.outputs.metaTask"),
      value: item.taskTitle,
    });
  }
  if (item.mimeType) {
    metaRows.push({
      label: t("common.commandPalette.outputs.metaFormat"),
      value: item.mimeType,
      mono: true,
    });
  }
  if (formattedSize) {
    metaRows.push({
      label: t("common.commandPalette.outputs.metaSize"),
      value: formattedSize,
      mono: true,
    });
  }
  if (item.url) {
    metaRows.push({
      label: t("common.commandPalette.outputs.metaLink"),
      value: item.url,
      mono: true,
    });
  }
  if (formattedTime) {
    metaRows.push({
      label: t("common.commandPalette.outputs.metaUpdated"),
      value: formattedTime,
      mono: true,
    });
  }

  return (
    <section
      role="region"
      aria-label={t("common.commandPalette.outputs.previewAria")}
      className="dokod-search-preview"
      data-testid="palette-output-preview"
    >
      <div className="dokod-search-preview__head dokod-search-preview__head--split">
        <span className="inline-flex min-w-0 items-center gap-2">
          <span className="dokod-search-preview__icon" aria-hidden="true">
            <OutputItemIcon item={item} size={14} />
          </span>
          <span className="truncate type-small-strong">{item.title}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
          {item.prState ? (
            <StatusBadge
              size="sm"
              tone={prStatusTone(item.prState)}
              label={t(`assistant.inbox.cards.pullRequest.badges.${item.prState}`)}
            />
          ) : (
            <Badge variant="outline">{kindLabel}</Badge>
          )}
        </span>
      </div>

      <div
        className={
          showContentPreview
            ? "dokod-search-detail-body dokod-search-detail-body--with-preview"
            : "dokod-search-detail-body"
        }
      >
        {showContentPreview && previewTarget ? (
          <>
            <OutputContentPreview
              key={previewTarget.key}
              target={previewTarget}
              attachments={attachments}
              driveViewer={driveViewer}
              onOpen={canOpenDirect ? handleOpenPreview : undefined}
              onUnsupported={handlePreviewUnsupported}
            />
            {compactMetaItems.length > 0 ? (
              <dl className="dokod-search-output-meta">
                {compactMetaItems.map((entry) => (
                  <div key={entry.key} className="dokod-search-output-meta__item">
                    <dt className="dokod-search-output-meta__label">{entry.label}</dt>
                    <dd
                      className={
                        entry.mono
                          ? "dokod-search-output-meta__value dokod-search-output-meta__value--mono"
                          : "dokod-search-output-meta__value"
                      }
                    >
                      {entry.value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </>
        ) : (
          <>
            {item.pullRequest &&
            ((item.pullRequest.additions ?? 0) > 0 || (item.pullRequest.deletions ?? 0) > 0) ? (
              <div className="dokod-search-detail-diff tabular-nums">
                {(item.pullRequest.additions ?? 0) > 0 ? (
                  <Badge variant="success" size="sm" className="font-mono tabular-nums">
                    +{item.pullRequest.additions}
                  </Badge>
                ) : null}
                {(item.pullRequest.deletions ?? 0) > 0 ? (
                  <Badge variant="destructive" size="sm" className="font-mono tabular-nums">
                    -{item.pullRequest.deletions}
                  </Badge>
                ) : null}
              </div>
            ) : null}

            {metaRows.length > 0 ? (
              <dl className="dokod-search-detail-kv">
                {metaRows.map((row) => (
                  <div key={row.label} className="dokod-search-detail-kv__row">
                    <dt className="dokod-search-detail-kv__label">{row.label}</dt>
                    <dd
                      className={
                        row.mono
                          ? "dokod-search-detail-kv__value dokod-search-detail-kv__value--mono"
                          : "dokod-search-detail-kv__value"
                      }
                    >
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </>
        )}

        <div className="dokod-search-detail-actions">
          {item.attachmentId && !item.driveItemId ? (
            <DriveSaveAction
              variant="button"
              data-palette-action-btn=""
              onMouseDown={(event) => event.preventDefault()}
              input={{ kind: "attachment", id: item.attachmentId }}
            />
          ) : null}
          {canOpenDirect ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="palette-output-open-btn"
              data-palette-action-btn=""
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onOpen(item)}
            >
              <OpenLinkLinedIcon aria-hidden size={13} />
              {t("common.commandPalette.outputs.openAction")}
            </Button>
          ) : null}
          {showContentPreview && previewTarget ? (
            <HtmlDownloadButton
              target={previewTarget}
              attachments={attachments}
              driveViewer={driveViewer}
            />
          ) : null}
          {canLocateConversation ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="palette-output-locate-btn"
              data-palette-action-btn=""
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onLocateConversation(item)}
            >
              <LocateCrosshairLinedIcon aria-hidden size={13} />
              {t("common.commandPalette.outputs.locateConversation")}
            </Button>
          ) : null}
          {item.taskThreadId ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="palette-output-task-btn"
              data-palette-action-btn=""
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onOpenTask(item.taskThreadId!)}
            >
              <TaskIcon aria-hidden size={13} />
              {t("common.commandPalette.outputs.openTask")}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export function SourcePreviewPane({
  item,
  onActivate,
}: {
  readonly item: PaletteSourceItem;
  readonly onActivate: (item: PaletteSourceItem) => void;
}) {
  const { t } = useDokodI18n();
  const noteText = item.noteKind
    ? t(`common.commandPalette.sources.notes.${item.noteKind}`)
    : "";

  const actionLabel =
    item.kind === "workspace"
      ? t("common.commandPalette.sources.openWorkspaces")
      : item.kind === "connector"
        ? t("common.commandPalette.sources.openConnectors")
        : item.kind === "channel"
          ? t("common.commandPalette.sources.openChannels")
          : t("common.commandPalette.sources.openWorkspaces");

  const statusTone = sourceStatusTone(item.live, item.statusLabel, t);

  return (
    <section
      role="region"
      aria-label={t("common.commandPalette.sources.previewAria")}
      className="dokod-search-preview"
      data-testid="palette-source-preview"
    >
      <div className="dokod-search-preview__head dokod-search-preview__head--split">
        <span className="inline-flex min-w-0 items-center gap-2">
          <span className="dokod-search-preview__icon" aria-hidden="true">
            <SourceItemIcon kind={item.iconKind} size={14} />
          </span>
          <span className="truncate type-small-strong">{item.name}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
          <StatusBadge size="sm" tone={statusTone} label={item.statusLabel} />
        </span>
      </div>

      <div className="dokod-search-detail-body">
        {noteText ? <p className="dokod-search-detail-note">{noteText}</p> : null}

        {item.details.length > 0 ? (
          <dl className="dokod-search-detail-kv">
            {item.details.map((entry) => (
              <div key={`${item.id}:${entry.labelKey}`} className="dokod-search-detail-kv__row">
                <dt className="dokod-search-detail-kv__label">
                  {t(`common.commandPalette.sources.detailLabels.${entry.labelKey}`)}
                </dt>
                <dd className="dokod-search-detail-kv__value dokod-search-detail-kv__value--mono">
                  {entry.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        <div className="dokod-search-detail-actions">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="palette-source-action-btn"
            data-palette-action-btn=""
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onActivate(item)}
          >
            <OpenLinkLinedIcon aria-hidden size={13} />
            {actionLabel}
          </Button>
        </div>
      </div>
    </section>
  );
}

export function GenericItemPreviewPane({
  item,
  driveViewer,
  onActivate,
}: {
  readonly item: PaletteDisplayItem | null;
  readonly driveViewer?: OutputPreviewDrivePort | null;
  readonly onActivate?: (item: PaletteDisplayItem) => void;
}) {
  const { t } = useDokodI18n();
  const [unsupportedTargetKey, setUnsupportedTargetKey] = useState("");
  const fileTarget = useMemo<OutputPreviewTarget | null>(() => {
    if (!item || item.kind !== "file" || item.link) return null;
    return {
      source: "drive",
      key: `drive:${item.itemId}`,
      itemId: item.itemId,
      title: item.name,
      mimeType: item.contentType,
    };
  }, [item]);
  const showFilePreview = Boolean(
    fileTarget &&
      unsupportedTargetKey !== fileTarget.key &&
      canResolveOutputPreview(fileTarget, null, driveViewer),
  );
  const handleFileUnsupported = useCallback(() => {
    if (fileTarget) setUnsupportedTargetKey(fileTarget.key);
  }, [fileTarget]);

  if (!item || item.kind === "thread" || item.kind === "output" || item.kind === "source") {
    return (
      <section
        role="region"
        aria-label={t("common.commandPalette.previewRegionAriaLabel")}
        className="dokod-search-preview"
      >
        <div className="flex flex-1 items-center justify-center px-6 py-10 text-center type-small text-[var(--text-tertiary)]">
          {t("common.commandPalette.previewIdleHint")}
        </div>
      </section>
    );
  }

  const title =
    item.kind === "action"
      ? item.action.label
      : item.kind === "file"
        ? item.name
        : item.kind === "archived"
          ? item.archived.title
          : item.label;
  const description =
    item.kind === "action"
      ? item.action.hint || ""
      : item.kind === "file"
        ? item.path
        : item.kind === "archived"
          ? ""
          : item.prompt;

  return (
    <section
      role="region"
      aria-label={t("common.commandPalette.previewRegionAriaLabel")}
      className="dokod-search-preview"
    >
      <div className="dokod-search-preview__head">
        <span className="truncate type-small-strong">{title}</span>
      </div>
      <div
        className={
          showFilePreview
            ? "dokod-search-detail-body dokod-search-detail-body--with-preview"
            : "dokod-search-detail-body"
        }
      >
        {showFilePreview && fileTarget ? (
          <OutputContentPreview
            key={fileTarget.key}
            target={fileTarget}
            driveViewer={driveViewer}
            onOpen={onActivate ? () => onActivate(item) : undefined}
            onUnsupported={handleFileUnsupported}
          />
        ) : null}
        {description ? <p className="dokod-search-detail-note">{description}</p> : null}
        {onActivate ? (
          <div className="dokod-search-detail-actions">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-palette-action-btn=""
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onActivate(item)}
            >
              {item.kind === "file"
                ? t("common.commandPalette.outputs.openAction")
                : t("common.commandPalette.hintSelect")}
            </Button>
            {showFilePreview && fileTarget ? (
              <HtmlDownloadButton target={fileTarget} driveViewer={driveViewer} />
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function SourceStatusPill({
  live,
  label,
}: {
  readonly live: boolean;
  readonly label: string;
}) {
  const { t } = useDokodI18n();
  return (
    <StatusBadge
      size="sm"
      tone={sourceStatusTone(live, label, t)}
      label={label}
    />
  );
}
