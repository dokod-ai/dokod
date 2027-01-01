import { FileIcon, ImageFileIcon, PlayIcon } from "#icons/system-icons";
import type { FilePreviewLoadingKind } from "./FilePreviewLoadingCard";

const waveform = {
  a: 10,
  b: 20,
  c: 30,
  d: 18,
  e: 38,
  f: 27,
  g: 15,
  h: 34,
  i: 42,
  j: 22,
  k: 31,
  l: 16,
  m: 38,
  n: 24,
  o: 12,
  p: 29,
  q: 36,
  r: 17,
  s: 25,
  t: 10,
  u: 18,
  v: 30,
  w: 14,
  x: 22,
  y: 8
};

/** Decorative outlines match the content geometry without implying progress. */
export function FilePreviewSilhouette({
  kind
}: {
  readonly kind: FilePreviewLoadingKind;
}): React.JSX.Element {
  switch (kind) {
    case "spreadsheet":
      return <span className="dokod-file-preview-loading-card__grid" />;
    case "presentation":
      return (
        <span className="dokod-file-preview-loading-card__slide">
          <span className="dokod-file-preview-loading-card__line dokod-file-preview-loading-card__heading" />
          <span className="dokod-file-preview-loading-card__columns">
            <span className="dokod-file-preview-loading-card__paragraph">
              <span className="dokod-file-preview-loading-card__line" />
              <span className="dokod-file-preview-loading-card__line" />
              <span className="dokod-file-preview-loading-card__line" />
            </span>
            <span className="dokod-file-preview-loading-card__chart">
              <span />
              <span />
              <span />
            </span>
          </span>
        </span>
      );
    case "code":
    case "website":
      return (
        <span className="dokod-file-preview-loading-card__code">
          <span className="dokod-file-preview-loading-card__line" />
          <span className="dokod-file-preview-loading-card__line" />
          <span className="dokod-file-preview-loading-card__line" />
          <span className="dokod-file-preview-loading-card__line" />
          <span className="dokod-file-preview-loading-card__line" />
        </span>
      );
    case "image":
    case "video": {
      const Icon = kind === "video" ? PlayIcon : ImageFileIcon;
      return (
        <span className="dokod-file-preview-loading-card__picture">
          <Icon size={36} className="size-9 opacity-50" />
        </span>
      );
    }
    case "audio":
      return (
        <span className="dokod-file-preview-loading-card__sound">
          <span className="dokod-file-preview-loading-card__wave">
            {Object.entries(waveform).map(([id, height]) => (
              <span key={id} style={{ height }} />
            ))}
          </span>
          <span className="dokod-file-preview-loading-card__track" />
        </span>
      );
    case "document":
    case "pdf":
    case "markdown":
      return (
        <span className="dokod-file-preview-loading-card__page">
          <span className="dokod-file-preview-loading-card__line dokod-file-preview-loading-card__heading" />
          <span className="dokod-file-preview-loading-card__line" />
          <span className="dokod-file-preview-loading-card__line" />
          <span className="dokod-file-preview-loading-card__line" />
          <span className="dokod-file-preview-loading-card__line" />
          {kind !== "markdown" ? (
            <span className="dokod-file-preview-loading-card__block" />
          ) : null}
          <span className="dokod-file-preview-loading-card__line" />
        </span>
      );
    case "other":
      return <FileIcon size={36} className="size-9 opacity-50" />;
  }
}
