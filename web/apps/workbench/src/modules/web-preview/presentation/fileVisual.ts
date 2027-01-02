import {
  AudioFileIcon,
  FileArchiveIcon,
  FileCodeIcon,
  FileIcon,
  FileTextIcon,
  ImageFileIcon,
  PptFileIcon,
  SpreadsheetFileIcon,
  VideoFileIcon,
  WebIcon,
} from "@dokod/ui-system/icons/system-icons";

const HTML_EXTS = new Set(["html", "htm", "xhtml"]);
const STYLE_EXTS = new Set(["css", "scss", "sass", "less"]);
const CODE_EXTS = new Set([
  "js", "jsx", "mjs", "cjs", "ts", "tsx", "json", "jsonc", "yaml", "yml",
  "toml", "xml", "py", "go", "rs", "java", "c", "cc", "cpp", "h", "hpp",
  "cs", "rb", "php", "swift", "kt", "kts", "dart", "sh", "bash", "zsh",
  "sql", "graphql", "gql", "vue", "svelte",
]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif", "heic", "tiff"]);
const VIDEO_EXTS = new Set(["mp4", "mov", "webm", "mkv", "avi", "m4v"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "ogg", "flac", "aac", "opus"]);
const SPREADSHEET_EXTS = new Set(["xls", "xlsx", "csv", "tsv", "numbers", "ods"]);
const PRESENTATION_EXTS = new Set(["ppt", "pptx", "key", "odp"]);
const ARCHIVE_EXTS = new Set(["zip", "tar", "gz", "tgz", "rar", "7z", "bz2", "xz"]);
const DOCUMENT_EXTS = new Set(["doc", "docx", "md", "mdx", "markdown", "txt", "rtf", "pages", "log"]);

function extensionOf(name: string): string {
  const clean = name.split(/[?#]/u, 1)[0]?.trim() ?? "";
  const base = clean.split("/").pop() ?? clean;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export interface FileVisual {
  readonly Icon: typeof FileIcon;
  readonly badgeClass: string;
  /** Foreground color for bare tab icons, readable in both light and dark themes. */
  readonly iconClass: string;
}

export function isHtmlFileVisual(
  names: readonly (string | undefined)[],
  mimeType?: string,
): boolean {
  const ext = names.map((name) => extensionOf(name ?? "")).find(Boolean) ?? "";
  const mime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return HTML_EXTS.has(ext) || mime === "text/html" || mime === "application/xhtml+xml";
}

/** The icon and badge colors of a file, from the first name with an extension or its MIME type. */
export function resolveFileVisual(
  names: readonly (string | undefined)[],
  mimeType?: string,
): FileVisual {
  const ext = names.map((name) => extensionOf(name ?? "")).find(Boolean) ?? "";
  const mime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";

  if (isHtmlFileVisual(names, mimeType)) {
    return {
      Icon: WebIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--dokod-brand)_14%,transparent)] text-[var(--dokod-brand)]",
      iconClass: "text-[var(--brand-ink)]",
    };
  }
  if (STYLE_EXTS.has(ext) || mime === "text/css") {
    return {
      Icon: FileCodeIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-info-strong)_12%,transparent)] text-[var(--status-info-strong)]",
      iconClass: "text-[var(--status-info-strong)]",
    };
  }
  if (
    CODE_EXTS.has(ext) ||
    mime === "application/json" ||
    mime === "text/javascript" ||
    mime === "application/javascript" ||
    mime === "text/typescript"
  ) {
    return {
      Icon: FileCodeIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-info-strong)_12%,transparent)] text-[var(--status-info-strong)]",
      iconClass: "text-[var(--status-info-strong)]",
    };
  }
  if (IMAGE_EXTS.has(ext) || mime.startsWith("image/")) {
    return {
      Icon: ImageFileIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-warning-strong)_12%,transparent)] text-[var(--status-warning-strong)]",
      iconClass: "text-[var(--chroma-orchid-fg)]",
    };
  }
  if (VIDEO_EXTS.has(ext) || mime.startsWith("video/")) {
    return {
      Icon: VideoFileIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-danger-strong)_12%,transparent)] text-[var(--status-danger-strong)]",
      iconClass: "text-[var(--chroma-rose-fg)]",
    };
  }
  if (AUDIO_EXTS.has(ext) || mime.startsWith("audio/")) {
    return {
      Icon: AudioFileIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-info-strong)_12%,transparent)] text-[var(--status-info-strong)]",
      iconClass: "text-[var(--status-info-strong)]",
    };
  }
  if (
    SPREADSHEET_EXTS.has(ext) ||
    mime === "text/csv" ||
    mime === "application/vnd.ms-excel" ||
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return {
      Icon: SpreadsheetFileIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-success-strong)_12%,transparent)] text-[var(--status-success-strong)]",
      iconClass: "text-[var(--status-success-strong)]",
    };
  }
  if (
    PRESENTATION_EXTS.has(ext) ||
    mime === "application/vnd.ms-powerpoint" ||
    mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ) {
    return {
      Icon: PptFileIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--dokod-brand)_14%,transparent)] text-[var(--dokod-brand)]",
      iconClass: "text-[var(--brand-ink)]",
    };
  }
  if (ext === "pdf" || mime === "application/pdf") {
    return {
      Icon: FileTextIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-danger-strong)_12%,transparent)] text-[var(--status-danger-strong)]",
      iconClass: "text-[var(--status-danger-strong)]",
    };
  }
  if (DOCUMENT_EXTS.has(ext) || mime === "text/markdown" || mime === "text/plain") {
    return {
      Icon: FileTextIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-success-strong)_12%,transparent)] text-[var(--status-success-strong)]",
      iconClass: "text-[var(--status-success-strong)]",
    };
  }
  if (ARCHIVE_EXTS.has(ext) || mime === "application/zip") {
    return {
      Icon: FileArchiveIcon,
      badgeClass: "bg-[color-mix(in_srgb,var(--status-warning-strong)_12%,transparent)] text-[var(--status-warning-strong)]",
      iconClass: "text-[var(--chroma-teal-fg)]",
    };
  }
  return {
    Icon: FileIcon,
    badgeClass: "bg-[color-mix(in_srgb,var(--text-secondary)_12%,transparent)] text-[var(--text-secondary)]",
    iconClass: "text-[var(--text-secondary)]",
  };
}
