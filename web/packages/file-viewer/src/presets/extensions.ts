import type { WorkspaceFileViewerProbeInput } from "../core/index.ts";

const mimeByExtension: Readonly<Record<string, string>> = Object.freeze({
  aac: "audio/aac",
  avif: "image/avif",
  bmp: "image/bmp",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  html: "text/html",
  ico: "image/x-icon",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  json: "application/json",
  m4a: "audio/mp4",
  md: "text/markdown",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odt: "application/vnd.oasis.opendocument.text",
  pdf: "application/pdf",
  png: "image/png",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  rtf: "application/rtf",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
  txt: "text/plain",
  wav: "audio/wav",
  webm: "video/webm",
  webp: "image/webp",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml"
});

export function mimeTypesFromExtensions(
  extensions: readonly string[]
): readonly string[] {
  return [
    ...new Set(
      extensions
        .map((extension) => mimeByExtension[extension])
        .filter((value): value is string => value !== undefined)
    )
  ].sort();
}

const zipOfficeExtensions = new Set([
  "docm",
  "docx",
  "dotm",
  "dotx",
  "hwpx",
  "key",
  "numbers",
  "odp",
  "ods",
  "odt",
  "ofd",
  "pages",
  "potm",
  "potx",
  "ppsm",
  "ppsx",
  "pptm",
  "pptx",
  "xlam",
  "xlsb",
  "xlsm",
  "xltm",
  "xltx",
  "xlsx"
]);
const compoundOfficeExtensions = new Set([
  "doc",
  "dot",
  "hwp",
  "pot",
  "pps",
  "ppt",
  "xla",
  "xls",
  "xlt"
]);
const textExtensions = new Set([
  "bash",
  "c",
  "cc",
  "cjs",
  "cpp",
  "cs",
  "css",
  "csv",
  "cxx",
  "kts",
  "lua",
  "pl",
  "mdx",
  "xhtml",
  "diff",
  "fods",
  "go",
  "gv",
  "h",
  "hcl",
  "hpp",
  "htm",
  "html",
  "http",
  "ini",
  "ipynb",
  "java",
  "js",
  "json",
  "json5",
  "jsonc",
  "jsx",
  "kt",
  "log",
  "m3u8",
  "markdown",
  "md",
  "mjs",
  "patch",
  "php",
  "proto",
  "py",
  "rb",
  "react",
  "rs",
  "sh",
  "sql",
  "swift",
  "tex",
  "toml",
  "ts",
  "tsv",
  "tsx",
  "txt",
  "vue",
  "xml",
  "yaml",
  "yml"
]);

/**
 * Bounded preflight for the built-in presets. It deliberately checks only
 * signatures available in the first 64 KiB: enough to reject empty, corrupt,
 * mislabeled and encrypted OOXML files before a native window is created,
 * without duplicating the renderer's full parser.
 */
const extensionByMime: Readonly<Record<string, string>> = Object.freeze({
  "image/avif": "avif",
  "image/avif-sequence": "avif",
  "image/bmp": "bmp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heic-sequence": "heic",
  "image/heif": "heif",
  "image/heif-sequence": "heif",
  "image/jpeg": "jpeg",
  "image/jxl": "jxl",
  "image/png": "png",
  "image/svg+xml": "svg",
  "image/tif": "tiff",
  "image/tiff": "tiff",
  "image/vnd.microsoft.icon": "ico",
  "image/webp": "webp",
  "image/x-icon": "ico",
  "image/x-tiff": "tiff"
});

export function probePresetContent(
  input: WorkspaceFileViewerProbeInput
): boolean {
  const bytes = input.bytes;
  const cleanName = input.fileName.trim().split(/[\\/]/u).at(-1) ?? "";
  const dot = cleanName.lastIndexOf(".");
  const rawExtension =
    dot > 0 && dot < cleanName.length - 1
      ? cleanName.slice(dot + 1).toLowerCase()
      : "";
  const normalizedMime = input.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const extension = rawExtension || extensionByMime[normalizedMime] || "";
  if (!bytes) return true;
  if (bytes.byteLength === 0) return textExtensions.has(extension);

  if (zipOfficeExtensions.has(extension)) {
    return isPlausibleOfficeZipPrefix(bytes, extension);
  }
  if (compoundOfficeExtensions.has(extension)) {
    return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  }
  if (textExtensions.has(extension)) {
    const sample =
      bytes.byteLength > KNOWN_TEXT_NUL_SCAN_BYTES
        ? bytes.subarray(0, KNOWN_TEXT_NUL_SCAN_BYTES)
        : bytes;
    return !sample.includes(0);
  }
  switch (extension) {
    case "pdf":
      return (
        asciiIndex(bytes, "%PDF-", 1024) >= 0 &&
        asciiIndex(bytes, "/Encrypt", bytes.byteLength) < 0
      );
    case "png":
      return startsWith(
        bytes,
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
      );
    case "jpg":
    case "jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "gif":
      return (
        startsWithAscii(bytes, "GIF87a") || startsWithAscii(bytes, "GIF89a")
      );
    case "webp":
      return startsWithAscii(bytes, "RIFF") && asciiAt(bytes, 8, "WEBP");
    case "avif":
    case "heic":
    case "heif":
      return asciiAt(bytes, 4, "ftyp");
    case "ico":
      return startsWith(bytes, [0, 0, 1, 0]) || startsWith(bytes, [0, 0, 2, 0]);
    case "tif":
    case "tiff":
      return (
        startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
        startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]) ||
        startsWith(bytes, [0x49, 0x49, 0x2b, 0x00]) ||
        startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2b])
      );
    case "wav":
      return startsWithAscii(bytes, "RIFF") && asciiAt(bytes, 8, "WAVE");
    case "avi":
      return startsWithAscii(bytes, "RIFF") && asciiAt(bytes, 8, "AVI ");
    case "mp4":
    case "m4a":
    case "m4v":
    case "mov":
      return asciiAt(bytes, 4, "ftyp");
    case "webm":
    case "weba":
    case "mkv":
      return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
    case "mp3":
      return (
        startsWithAscii(bytes, "ID3") ||
        (bytes[0] === 0xff && (bytes[1] ?? 0) >= 0xe0)
      );
    case "ogg":
    case "oga":
      return startsWithAscii(bytes, "OggS");
    case "opus":
      return (
        startsWithAscii(bytes, "OggS") &&
        asciiIndex(bytes, "OpusHead", 128) >= 0
      );
    case "flac":
      return startsWithAscii(bytes, "fLaC");
    case "aac":
      return bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0;
    case "flv":
      return startsWithAscii(bytes, "FLV");
    case "mid":
    case "midi":
      return startsWithAscii(bytes, "MThd");
    case "mpeg":
      return (
        startsWith(bytes, [0x00, 0x00, 0x01]) ||
        (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)
      );
    case "bmp":
      return startsWithAscii(bytes, "BM");
    case "jxl":
      return (
        startsWith(bytes, [0xff, 0x0a]) ||
        startsWith(bytes, [0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20])
      );
    case "dbf":
      return dbfVersionBytes.has(bytes[0] ?? -1);
    case "wp":
    case "wp5":
    case "wp6":
    case "wpd":
      return startsWith(bytes, [0xff, 0x57, 0x50, 0x43]);
    case "svg":
      return decodedText(bytes).includes("<" + "svg");
    case "rtf":
      return startsWithAscii(bytes, "{\\rtf");
    default:
      return isPlausibleText(bytes);
  }
}

function isPlausibleOfficeZipPrefix(
  bytes: Uint8Array,
  extension: string
): boolean {
  if (!startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || bytes.byteLength < 30) {
    return false;
  }
  const flags = ((bytes[7] ?? 0) << 8) | (bytes[6] ?? 0);
  if ((flags & 0x01) !== 0) return false;
  const fileNameLength = ((bytes[27] ?? 0) << 8) | (bytes[26] ?? 0);
  const extraLength = ((bytes[29] ?? 0) << 8) | (bytes[28] ?? 0);
  if (
    fileNameLength === 0 ||
    30 + fileNameLength + extraLength > bytes.length
  ) {
    return false;
  }
  const prefix = decodedText(bytes);
  const expectedMarkers = officeZipMarkers[extension] ?? [
    "[content_types].xml"
  ];
  return expectedMarkers.every((marker) => prefix.includes(marker));
}

const officeZipMarkers: Readonly<Record<string, readonly string[]>> = {
  docm: ["[content_types].xml", "word/"],
  docx: ["[content_types].xml", "word/"],
  dotm: ["[content_types].xml", "word/"],
  dotx: ["[content_types].xml", "word/"],
  hwpx: ["mimetype", "contents/"],
  key: ["index/", ".iwa"],
  numbers: ["index/", ".iwa"],
  odp: ["mimetype", "content.xml"],
  ods: ["mimetype", "content.xml"],
  odt: ["mimetype", "content.xml"],
  ofd: ["ofd.xml", "doc_0/"],
  pages: ["index/", ".iwa"],
  potm: ["[content_types].xml", "ppt/"],
  potx: ["[content_types].xml", "ppt/"],
  ppsm: ["[content_types].xml", "ppt/"],
  ppsx: ["[content_types].xml", "ppt/"],
  pptm: ["[content_types].xml", "ppt/"],
  pptx: ["[content_types].xml", "ppt/"],
  xlam: ["[content_types].xml", "xl/"],
  xlsb: ["[content_types].xml", "xl/"],
  xlsm: ["[content_types].xml", "xl/"],
  xlsx: ["[content_types].xml", "xl/"],
  xltm: ["[content_types].xml", "xl/"],
  xltx: ["[content_types].xml", "xl/"]
};

const dbfVersionBytes = new Set([
  0x02, 0x03, 0x04, 0x30, 0x31, 0x32, 0x43, 0x63, 0x83, 0x8b, 0xcb, 0xf5, 0xfb
]);

const PROBE_PREFIX_BYTES = 64 * 1024;
const KNOWN_TEXT_NUL_SCAN_BYTES = 8 * 1024;
const utf8Decoder = new TextDecoder();

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

function startsWithAscii(bytes: Uint8Array, signature: string): boolean {
  return asciiAt(bytes, 0, signature);
}

function asciiAt(bytes: Uint8Array, offset: number, value: string): boolean {
  if (bytes.byteLength < offset + value.length) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (bytes[offset + index] !== value.charCodeAt(index)) return false;
  }
  return true;
}

function utf8PrefixSlice(bytes: Uint8Array, maxBytes: number): Uint8Array {
  if (bytes.byteLength <= maxBytes) return bytes;
  let end = maxBytes;
  // Back off past a truncated trailing UTF-8 sequence so decoding does not emit U+FFFD.
  let back = 0;
  while (end > 0 && back < 3 && ((bytes[end - 1] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
    back += 1;
  }
  if (end > 0 && ((bytes[end - 1] ?? 0) & 0xc0) === 0xc0) {
    end -= 1;
  }
  return bytes.subarray(0, end > 0 ? end : maxBytes);
}

function decodedText(bytes: Uint8Array): string {
  return utf8Decoder
    .decode(utf8PrefixSlice(bytes, PROBE_PREFIX_BYTES))
    .toLowerCase();
}

function isPlausibleText(bytes: Uint8Array): boolean {
  const sample = utf8PrefixSlice(bytes, PROBE_PREFIX_BYTES);
  if (sample.includes(0)) return false;
  const text = utf8Decoder.decode(sample);
  if (text.length === 0) return false;
  const maxReplacements = Math.max(2, text.length / 100);
  let replacements = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 0xfffd) {
      replacements += 1;
      if (replacements > maxReplacements) return false;
    }
  }
  return true;
}

function asciiIndex(bytes: Uint8Array, value: string, limit: number): number {
  const end = Math.min(bytes.byteLength - value.length, limit);
  for (let offset = 0; offset <= end; offset += 1) {
    if (asciiAt(bytes, offset, value)) return offset;
  }
  return -1;
}
