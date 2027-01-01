import { Card } from "#components/card";
import { OverflowTooltip } from "#components/tooltip";
import {
  AudioFileIcon,
  FileCodeIcon,
  FileIcon,
  FileTextIcon,
  ImageFileIcon,
  PptFileIcon,
  SpreadsheetFileIcon,
  VideoFileIcon
} from "#icons/system-icons";
import { cn } from "#lib/utils";
import { FilePreviewSilhouette } from "./FilePreviewSilhouette";

export type FilePreviewLoadingKind =
  | "document"
  | "pdf"
  | "markdown"
  | "spreadsheet"
  | "presentation"
  | "code"
  | "website"
  | "image"
  | "video"
  | "audio"
  | "other";

export interface FilePreviewLoadingCardProps {
  readonly label: string;
  readonly fileName?: string;
  readonly kind?: FilePreviewLoadingKind;
  readonly hideMeta?: boolean;
  readonly className?: string;
}

const icons = {
  document: FileTextIcon,
  pdf: FileTextIcon,
  markdown: FileTextIcon,
  spreadsheet: SpreadsheetFileIcon,
  presentation: PptFileIcon,
  code: FileCodeIcon,
  website: FileCodeIcon,
  image: ImageFileIcon,
  video: VideoFileIcon,
  audio: AudioFileIcon,
  other: FileIcon
} as const;

/** Display only: callers own file classification, readiness, errors and retry. */
export function FilePreviewLoadingCard({
  label,
  fileName,
  kind = "other",
  hideMeta = false,
  className
}: FilePreviewLoadingCardProps): React.JSX.Element {
  const Icon = icons[kind];
  const extension = fileName?.match(/\.([^.]+)$/u)?.[1]?.toUpperCase();
  return (
    <Card
      asChild
      aria-busy="true"
      aria-label={fileName ? `${fileName} - ${label}` : label}
      role="status"
      className={cn("dokod-file-preview-loading-card", className)}
    >
      <span data-preview-kind={kind}>
        <span className="dokod-file-preview-loading-card__viewport" aria-hidden>
          <FilePreviewSilhouette kind={kind} />
        </span>
        {hideMeta ? null : (
          <span className="dokod-file-preview-loading-card__meta" aria-hidden>
            <Icon size={24} className="size-6 shrink-0 text-[var(--text-tertiary)]" />
            <span className="dokod-file-preview-loading-card__file">
              {fileName ? (
                <OverflowTooltip label={fileName}>
                  <span className="truncate type-meta">{fileName}</span>
                </OverflowTooltip>
              ) : (
                <span className="dokod-file-preview-loading-card__line dokod-file-preview-loading-card__name" />
              )}
              {extension ? (
                <span className="type-meta text-[var(--text-tertiary)]">
                  {extension}
                </span>
              ) : (
                <span className="dokod-file-preview-loading-card__line dokod-file-preview-loading-card__extension" />
              )}
            </span>
            <span className="dokod-file-preview-loading-card__status type-meta">
              <span className="dokod-file-preview-loading-card__dot" />
              <span>{label}</span>
            </span>
          </span>
        )}
      </span>
    </Card>
  );
}
