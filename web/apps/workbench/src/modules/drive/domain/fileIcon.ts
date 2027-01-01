import type { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";

export type DriveFileIconKey = keyof typeof bootstrapArtifactIconUrls;

const EXTENSION_ICON_MAP: Record<string, DriveFileIconKey> = {
  // Archive
  zip: "archive",
  "7z": "archive",
  bz2: "archive",
  gz: "archive",
  rar: "archive",
  tar: "archive",
  tgz: "archive",
  xz: "archive",
  // Word / Document
  doc: "word",
  docm: "word",
  docx: "word",
  odt: "word",
  log: "document",
  pages: "document",
  rtf: "document",
  txt: "document",
  // PDF
  pdf: "pdf",
  // Spreadsheet
  csv: "spreadsheet",
  numbers: "spreadsheet",
  ods: "spreadsheet",
  tsv: "spreadsheet",
  xls: "spreadsheet",
  xlsm: "spreadsheet",
  xlsx: "spreadsheet",
  // Presentation
  key: "presentation",
  odp: "presentation",
  ppt: "presentation",
  pptm: "presentation",
  pptx: "presentation",
  // Markdown
  markdown: "markdown",
  md: "markdown",
  mdx: "markdown",
  // HTML
  htm: "html",
  html: "html",
  xhtml: "html",
  // Image
  avif: "image",
  bmp: "image",
  gif: "image",
  heic: "image",
  heif: "image",
  ico: "image",
  jpeg: "image",
  jpg: "image",
  png: "image",
  svg: "image",
  tif: "image",
  tiff: "image",
  webp: "image",
  // Video
  "3gp": "video",
  avi: "video",
  flv: "video",
  m4v: "video",
  mkv: "video",
  mov: "video",
  mp4: "video",
  mpeg: "video",
  mpg: "video",
  webm: "video",
  wmv: "video",
  // Audio
  aac: "audio",
  flac: "audio",
  m4a: "audio",
  mp3: "audio",
  oga: "audio",
  ogg: "audio",
  opus: "audio",
  wav: "audio",
  wma: "audio",
  // Code
  bash: "code",
  c: "code",
  cc: "code",
  cjs: "code",
  cpp: "code",
  cs: "code",
  css: "code",
  cxx: "code",
  go: "code",
  h: "code",
  hpp: "code",
  java: "code",
  js: "code",
  json: "code",
  jsx: "code",
  kt: "code",
  kts: "code",
  less: "code",
  lua: "code",
  mjs: "code",
  php: "code",
  pl: "code",
  proto: "code",
  py: "code",
  rb: "code",
  rs: "code",
  scss: "code",
  sh: "code",
  sql: "code",
  swift: "code",
  toml: "code",
  ts: "code",
  tsx: "code",
  vue: "code",
  xml: "code",
  yaml: "code",
  yml: "code",
  zsh: "code",
};

export function resolveDriveFileIconKey(
  name: string,
  mimeType?: string,
): DriveFileIconKey {
  const normalizedName = name.split("/").at(-1)?.trim().toLowerCase() ?? "";
  const dotIndex = normalizedName.lastIndexOf(".");
  if (dotIndex > 0 && dotIndex < normalizedName.length - 1) {
    const ext = normalizedName.slice(dotIndex + 1);
    const mapped = EXTENSION_ICON_MAP[ext];
    if (mapped) return mapped;
  }
  const mime = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  if (mime === "text/markdown") return "markdown";
  if (mime === "text/html") return "html";
  if (
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime === "application/vnd.ms-excel" ||
    mime === "application/vnd.oasis.opendocument.spreadsheet" ||
    mime === "text/csv"
  ) {
    return "spreadsheet";
  }
  if (
    mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    mime === "application/vnd.ms-powerpoint" ||
    mime === "application/vnd.oasis.opendocument.presentation"
  ) {
    return "presentation";
  }
  if (
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    mime === "application/msword" ||
    mime === "application/vnd.oasis.opendocument.text"
  ) {
    return "word";
  }
  if (
    mime === "application/zip" ||
    mime === "application/x-tar" ||
    mime === "application/gzip" ||
    mime === "application/x-7z-compressed" ||
    mime === "application/vnd.rar"
  ) {
    return "archive";
  }
  if (
    mime === "application/json" ||
    mime.startsWith("text/javascript") ||
    mime === "application/javascript" ||
    mime === "text/css" ||
    mime === "application/xml" ||
    mime === "text/xml"
  ) {
    return "code";
  }
  return "document";
}
