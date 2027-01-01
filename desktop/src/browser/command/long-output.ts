// A reply that is too long for the Agent's context goes into files, by the same rules as in
// the cloud. @dokod/page-driver/scenarios/long-output.json has the cases for both.

const MAX_INLINE_BYTES = 16 * 1024;
/** The start of a reply that could not be saved. */
const MAX_UNSAVED_BYTES = 64 * 1024;
const MAX_TEXT_FILES = 5;
const MIN_TEXT_FILE_BYTES = 2048;
const MAX_SUMMARY_BYTES = 6 * 1024;
const MAX_PREVIEW_BYTES = 2048;
const MAX_INLINE_TEXT_BYTES = 400;
const MAX_TEXT_PREVIEW_BYTES = 240;
const MAX_KEYS = 24;
const MAX_DEPTH = 2;
const MAX_SAMPLE = 3;

/** Saves a file under a name that ends in this and returns its path. */
type Save = (name: string, text: string) => Promise<string>;

export async function boundOutput(value: Record<string, unknown>, save: Save): Promise<Record<string, unknown>> {
  const raw = JSON.stringify(value);
  const bytes = Buffer.byteLength(raw);
  if (bytes <= MAX_INLINE_BYTES) return value;
  let outputFile: string;
  const textFiles: { field: string; file: string; bytes: number; lines: number }[] = [];
  try {
    outputFile = await save("output.json", JSON.stringify(value, null, 2));
  } catch {
    if (bytes <= MAX_UNSAVED_BYTES) return value;
    return {
      spilled: false, truncated: true, bytes, format: "json", preview: startOf(raw, MAX_UNSAVED_BYTES),
      hint: "The output could not be saved, so this is only its start. The command itself finished: do not repeat one that changes something. Read the rest in smaller pieces.",
    };
  }
  for (const [index, { field, extension, text }] of longTexts(value).entries()) {
    const name = field.toLowerCase().replace(/[^a-z0-9_-]+/gu, "_").replace(/^_+|_+$/gu, "").slice(0, 32) || "text";
    // It is in the output file, too.
    const file = await save(`${index + 1}-${name}${extension}`, text).catch(() => undefined);
    if (file) textFiles.push({ field: startOf(field, 120), file, bytes: Buffer.byteLength(text), lines: linesOf(text) });
  }
  const summary = summarize(value, 0);
  return {
    spilled: true, output_file: outputFile, ...(textFiles.length > 0 ? { text_files: textFiles } : {}), bytes, format: "json",
    ...(Buffer.byteLength(JSON.stringify(summary)) <= MAX_SUMMARY_BYTES ? { summary } : { preview: startOf(raw, MAX_PREVIEW_BYTES) }),
    hint: `Do not read all of it at once. Find what you need with grep -n in ${outputFile}, then read only those lines.`
      + (textFiles.length > 0 ? " Search the long texts in text_files, where each has its own line breaks." : ""),
  };
}

/** The largest texts that would be one long line in the JSON: those with line breaks, and JSON inside a string. */
function longTexts(value: unknown): { field: string; extension: string; text: string }[] {
  const texts: { field: string; extension: string; text: string }[] = [];
  const walk = (field: string, item: unknown): void => {
    if (typeof item === "string") {
      if (Buffer.byteLength(item) <= MIN_TEXT_FILE_BYTES) return;
      const json = indented(item);
      if (json !== undefined) texts.push({ field, extension: ".json", text: json });
      else if (item.includes("\n")) texts.push({ field, extension: ".txt", text: item });
    } else if (Array.isArray(item)) {
      item.forEach((each, index) => walk(`${field}[${index}]`, each));
    } else if (item && typeof item === "object") {
      for (const [key, each] of Object.entries(item)) walk(field ? `${field}.${key}` : key, each);
    }
  };
  walk("", value);
  return texts.sort((a, b) => Buffer.byteLength(b.text) - Buffer.byteLength(a.text)).slice(0, MAX_TEXT_FILES);
}

function indented(text: string): string | undefined {
  if (!/^\s*[[{]/u.test(text)) return undefined;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return undefined;
  }
}

function summarize(value: unknown, depth: number): unknown {
  if (typeof value === "string") {
    const bytes = Buffer.byteLength(value);
    return bytes <= MAX_INLINE_TEXT_BYTES ? value
      : { _type: "string", _bytes: bytes, _lines: linesOf(value), preview: startOf(value, MAX_TEXT_PREVIEW_BYTES) };
  }
  if (!value || typeof value !== "object") return value;
  const bytes = () => Buffer.byteLength(JSON.stringify(value));
  if (Array.isArray(value)) {
    return { _type: "array", _len: value.length, _bytes: bytes(),
      ...(value.length > 0 && depth < MAX_DEPTH ? { sample: value.slice(0, MAX_SAMPLE).map((each) => summarize(each, depth + 1)) } : {}) };
  }
  const keys = Object.keys(value);
  const omitted = keys.length > MAX_KEYS ? { _omitted_keys: keys.length - MAX_KEYS } : {};
  const shown = keys.slice(0, MAX_KEYS);
  return depth >= MAX_DEPTH ? { _type: "object", _bytes: bytes(), _keys: shown, ...omitted }
    : { ...Object.fromEntries(shown.map((key) => [key, summarize((value as Record<string, unknown>)[key], depth + 1)])), ...omitted };
}

const linesOf = (text: string) => text.replace(/\n$/u, "").split("\n").length;

function startOf(text: string, maxBytes: number): string {
  const all = Buffer.from(text);
  if (all.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (all[end]! & 0xc0) === 0x80) end--;
  return `${all.toString("utf8", 0, end)}…`;
}
