import "./PortalDocumentLoader.css";
import { useEffect, useState, type CSSProperties } from "react";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { useDokodI18n } from "../i18n";
import { useDelayedLoading } from "./useDelayedLoading";

export type PreviewLoaderKind =
  | "document"
  | "website"
  | "image"
  | "pdf"
  | "spreadsheet"
  | "presentation"
  | "code"
  | "archive";

const IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|avif|svg|bmp|ico|heic|tiff?)$/iu;
const WEBSITE_EXT = /\.(?:html?|xhtml|mhtml)$/iu;
const PDF_EXT = /\.pdf$/iu;
const SPREADSHEET_EXT = /\.(?:xlsx?|csv|tsv|ods|numbers)$/iu;
const PRESENTATION_EXT = /\.(?:pptx?|key|odp)$/iu;
const ARCHIVE_EXT = /\.(?:zip|tar|gz|tgz|bz2|xz|7z|rar)$/iu;
const CODE_EXT =
  /\.(?:[cm]?[jt]sx?|jsonc?|ya?ml|toml|xml|css|scss|less|py|go|rs|java|kt|swift|rb|php|sh|bash|zsh|sql|graphql|proto|c|cc|cpp|h|hpp|cs|vue|svelte|dockerfile|env|ini|conf)$/iu;

export function resolvePreviewLoaderKind(
  fileName?: string,
  mimeType?: string,
): PreviewLoaderKind {
  const mime = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  const name = fileName?.trim() ?? "";

  if (mime.startsWith("image/") || IMAGE_EXT.test(name)) return "image";
  if (mime === "text/html" || mime === "application/xhtml+xml" || WEBSITE_EXT.test(name)) {
    return "website";
  }
  if (mime === "application/pdf" || PDF_EXT.test(name)) return "pdf";
  if (
    mime.includes("spreadsheet") ||
    mime.includes("excel") ||
    mime === "text/csv" ||
    mime === "text/tab-separated-values" ||
    SPREADSHEET_EXT.test(name)
  ) {
    return "spreadsheet";
  }
  if (
    mime.includes("presentation") ||
    mime.includes("powerpoint") ||
    PRESENTATION_EXT.test(name)
  ) {
    return "presentation";
  }
  if (
    mime.includes("zip") ||
    mime.includes("tar") ||
    mime.includes("gzip") ||
    mime.includes("7z") ||
    mime.includes("rar") ||
    ARCHIVE_EXT.test(name)
  ) {
    return "archive";
  }
  if (
    mime === "application/json" ||
    mime === "application/javascript" ||
    mime === "text/javascript" ||
    mime === "text/css" ||
    mime === "application/xml" ||
    mime === "text/xml" ||
    mime === "application/x-yaml" ||
    CODE_EXT.test(name)
  ) {
    return "code";
  }
  return "document";
}

const HANDOFF_GRACE_MS = 220;
let activeLoaderCount = 0;
let sequenceStartedAt = 0;
let sequenceResetTimer: number | null = null;

function acquireSequenceElapsedMs(): number {
  if (typeof performance === "undefined") return 0;
  if (sequenceResetTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(sequenceResetTimer);
    sequenceResetTimer = null;
  }
  const now = performance.now();
  if (sequenceStartedAt === 0) {
    sequenceStartedAt = now;
    return 0;
  }
  return Math.max(0, Math.round(now - sequenceStartedAt));
}

function PreviewSkeletonGlyph({ kind }: { kind: PreviewLoaderKind }) {
  switch (kind) {
    case "website":
      return (
        <div className="dokod-preview-card dokod-preview-card--website" aria-hidden="true">
          <div className="dokod-preview-card__chrome">
            <span className="dokod-preview-card__dots">
              <i />
              <i />
              <i />
            </span>
            <span className="dokod-preview-card__url" />
          </div>
          <div className="dokod-preview-card__web-body">
            <div className="dokod-preview-card__web-hero" />
            <div className="dokod-preview-card__web-cols">
              <span />
              <span />
            </div>
          </div>
        </div>
      );

    case "image":
      return (
        <div className="dokod-preview-card dokod-preview-card--image" aria-hidden="true">
          <div className="dokod-preview-card__photo-frame">
            <svg viewBox="0 0 76 54" fill="none" className="dokod-preview-card__photo-svg">
              <circle cx="22" cy="18" r="6" className="dokod-preview-card__photo-sun" />
              <path
                d="M4 48L24 27L39 40L52 24L72 48H4Z"
                className="dokod-preview-card__photo-ridge-back"
              />
              <path
                d="M18 48L37 31L54 48H18Z"
                className="dokod-preview-card__photo-ridge-front"
              />
            </svg>
          </div>
        </div>
      );

    case "pdf":
      return (
        <div className="dokod-preview-card dokod-preview-card--pdf" aria-hidden="true">
          <div className="dokod-preview-card__pdf-top">
            <span className="dokod-preview-card__accent-bar" />
            <span className="dokod-preview-card__badge">PDF</span>
          </div>
          <span className="dokod-preview-card__line dokod-preview-card__line--1" />
          <span className="dokod-preview-card__line dokod-preview-card__line--2" />
          <span className="dokod-preview-card__line dokod-preview-card__line--3" />
          <span className="dokod-preview-card__line dokod-preview-card__line--4" />
        </div>
      );

    case "spreadsheet":
      return (
        <div className="dokod-preview-card dokod-preview-card--spreadsheet" aria-hidden="true">
          <div className="dokod-preview-card__sheet-head">
            <span />
            <span />
            <span />
          </div>
          <div className="dokod-preview-card__sheet-grid">
            <span />
            <span />
            <span />
            <span />
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
        </div>
      );

    case "presentation":
      return (
        <div className="dokod-preview-card dokod-preview-card--presentation" aria-hidden="true">
          <span className="dokod-preview-card__slide-title" />
          <div className="dokod-preview-card__slide-body">
            <div className="dokod-preview-card__slide-media" />
            <div className="dokod-preview-card__slide-bullets">
              <span />
              <span />
              <span />
            </div>
          </div>
          <div className="dokod-preview-card__slide-dots">
            <i />
            <i />
            <i />
          </div>
        </div>
      );

    case "code":
      return (
        <div className="dokod-preview-card dokod-preview-card--code" aria-hidden="true">
          <div className="dokod-preview-card__code-row">
            <span className="dokod-preview-card__code-tok dokod-preview-card__code-tok--accent" style={{ width: "34%" }} />
            <span className="dokod-preview-card__code-tok" style={{ width: "42%" }} />
          </div>
          <div className="dokod-preview-card__code-row dokod-preview-card__code-row--i1">
            <span className="dokod-preview-card__code-tok" style={{ width: "68%" }} />
          </div>
          <div className="dokod-preview-card__code-row dokod-preview-card__code-row--i2">
            <span className="dokod-preview-card__code-tok dokod-preview-card__code-tok--accent" style={{ width: "28%" }} />
            <span className="dokod-preview-card__code-tok" style={{ width: "52%" }} />
          </div>
          <div className="dokod-preview-card__code-row dokod-preview-card__code-row--i1">
            <span className="dokod-preview-card__code-tok" style={{ width: "50%" }} />
          </div>
          <div className="dokod-preview-card__code-row">
            <span className="dokod-preview-card__code-tok" style={{ width: "26%" }} />
          </div>
        </div>
      );

    case "archive":
      return (
        <div className="dokod-preview-card dokod-preview-card--archive" aria-hidden="true">
          <div className="dokod-preview-card__archive-tab" />
          <div className="dokod-preview-card__archive-row">
            <i />
            <span style={{ width: "74%" }} />
          </div>
          <div className="dokod-preview-card__archive-row">
            <i />
            <span style={{ width: "58%" }} />
          </div>
          <div className="dokod-preview-card__archive-row">
            <i />
            <span style={{ width: "66%" }} />
          </div>
        </div>
      );

    case "document":
    default:
      return (
        <div className="dokod-preview-card dokod-preview-card--document" aria-hidden="true">
          <span className="dokod-preview-card__accent-bar" />
          <span className="dokod-preview-card__line dokod-preview-card__line--1" />
          <span className="dokod-preview-card__line dokod-preview-card__line--2" />
          <span className="dokod-preview-card__line dokod-preview-card__line--3" />
          <span className="dokod-preview-card__line dokod-preview-card__line--4" />
        </div>
      );
  }
}

/**
 * Type-aware miniature shimmer-card loader for the right preview sidebar and
 * Drive previews. Distinguishes documents, websites/HTML, images, PDFs,
 * spreadsheets, presentations, code, and archives with a unified visual language.
 */
export function PortalDocumentLoader({
  label,
  fileName,
  mimeType,
  kind,
  className = "",
}: {
  label?: string;
  fileName?: string;
  mimeType?: string;
  kind?: PreviewLoaderKind;
  className?: string;
}) {
  const { t } = useDokodI18n();
  const [elapsedMs] = useState(acquireSequenceElapsedMs);
  const resolvedKind = kind ?? resolvePreviewLoaderKind(fileName, mimeType);
  const resolvedLabel = label ?? t(`workspaces.preview.loadingByKind.${resolvedKind}`);

  useEffect(() => {
    if (sequenceResetTimer !== null) {
      window.clearTimeout(sequenceResetTimer);
      sequenceResetTimer = null;
    }
    if (sequenceStartedAt === 0 && typeof performance !== "undefined") {
      sequenceStartedAt = performance.now() - elapsedMs;
    }
    activeLoaderCount += 1;
    return () => {
      activeLoaderCount = Math.max(0, activeLoaderCount - 1);
      if (activeLoaderCount === 0) {
        sequenceResetTimer = window.setTimeout(() => {
          sequenceResetTimer = null;
          if (activeLoaderCount === 0) {
            sequenceStartedAt = 0;
          }
        }, HANDOFF_GRACE_MS);
      }
    };
  }, [elapsedMs]);

  const style = elapsedMs > 0
    ? ({ "--loader-elapsed": `${elapsedMs}ms` } as CSSProperties)
    : undefined;

  return (
    <div
      className={`dokod-preview-loader ${className}`.trim()}
      data-preview-loader-kind={resolvedKind}
      style={style}
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={resolvedLabel}
    >
      <PreviewSkeletonGlyph kind={resolvedKind} />

      <div className="dokod-preview-loader__caption">
        <span className="dokod-preview-loader__status">{resolvedLabel}</span>
        {fileName ? (
          <OverflowTooltip label={fileName}>
            <span className="dokod-preview-loader__file">{fileName}</span>
          </OverflowTooltip>
        ) : null}
      </div>
    </div>
  );
}

const LOADER_DELAY_MS = 120;

/**
 * `PortalDocumentLoader` over a steady reading surface: a fast load shows only
 * the surface, and a loader taking over from another one appears at once.
 */
export function DelayedDocumentLoader({
  delayMs = LOADER_DELAY_MS,
  ...props
}: Parameters<typeof PortalDocumentLoader>[0] & { delayMs?: number }) {
  const [takesOver] = useState(() => sequenceStartedAt !== 0);
  const delayed = useDelayedLoading(!takesOver, delayMs);
  return (
    <div className="size-full bg-[var(--background-panel)]">
      {takesOver || delayed ? <PortalDocumentLoader {...props} /> : null}
    </div>
  );
}
