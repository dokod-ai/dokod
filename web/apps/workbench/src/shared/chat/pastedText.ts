/** Characters from which a paste becomes a text attachment instead of draft text. */
export const LONG_PASTE_MIN_CHARS = 5_000;

export function isLongPaste(text: string): boolean {
  return text.trim().length >= LONG_PASTE_MIN_CHARS;
}

const pastedTexts = new WeakMap<File, string>();

/** Makes the file a long paste is sent as; its text stays readable through `pastedTextOf`. */
export function createPastedTextFile(text: string, takenNames: readonly string[]): File {
  const taken = new Set(takenNames);
  let name = "pasted-text.txt";
  for (let n = 2; taken.has(name); n += 1) name = `pasted-text-${n}.txt`;
  const file = new File([text], name, { type: "text/plain" });
  pastedTexts.set(file, text);
  return file;
}

/** The text a long paste put into `file`; undefined for files the user picked. */
export function pastedTextOf(file: File): string | undefined {
  return pastedTexts.get(file);
}
