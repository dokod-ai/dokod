/** Keeps apart, in one text field, the words voice input wrote and the text that is the user's. */

interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** One utterance; its own range is what the recognizer may still rewrite, and words go there next. */
export interface Dictation extends TextRange {
  /** Recognized words around an edit of the user's: never rewritten, but cancelling takes them back. */
  readonly kept: readonly TextRange[];
  /** What the utterance had come to when it was last written. */
  readonly heard: string;
  /** How many letters of `heard`, marks aside, are not written again: the user edited them. */
  readonly settled: number;
  /** The user is typing right where the next words go; their caret stays with what they type. */
  readonly typing: boolean;
}

/** An utterance that is about to begin at `at`. */
export function beginDictation(at: number): Dictation {
  return { start: at, end: at, kept: [], heard: "", settled: 0, typing: false };
}

const SENTENCE_MARK = /^[，。？！、；：…,.?!;:]/u;
/** A mark next on the same line, also after spaces. */
const MARK_FOLLOWS = /^[^\S\r\n]*[，。？！、；：…,.?!;:]/u;
const CLOSING_MARKS = /[，。？！、；：…,.?!;:]+$/u;

/** Spaces and marks: later updates may still add, change or take these away between the words. */
function betweenWords(char: string): boolean {
  return /\s/u.test(char) || SENTENCE_MARK.test(char);
}

function lettersIn(text: string): number {
  return [...text].filter((char) => !betweenWords(char)).length;
}

/** Where the words after the first `letters` begin; a mark that closes those stays with them. */
function settledEnd(heard: string, letters: number): number {
  if (letters === 0) return 0;
  let left = letters;
  let at = 0;
  for (const char of heard) {
    if (left === 0 && (/\s/u.test(char) || !betweenWords(char))) break;
    if (!betweenWords(char)) left -= 1;
    at += char.length;
  }
  return at;
}

/** Follows an edit that replaced `from` to `to` with text now ending at `newTo`. */
export function followEdit(dictation: Dictation, from: number, to: number, newTo: number): Dictation {
  const { start, end } = dictation;
  const shift = newTo - to;
  const rest = (range: TextRange): TextRange[] => {
    if (range.start === range.end) return [];
    if (from >= range.end) return [range];
    if (to <= range.start) return [{ start: range.start + shift, end: range.end + shift }];
    return [
      { start: range.start, end: from },
      { start: newTo, end: range.end + shift },
    ].filter((part) => part.end > part.start);
  };
  const kept = dictation.kept.flatMap(rest);
  if (start === end) {
    if (from > start) return { ...dictation, kept };
    const at = to <= start ? start + shift : newTo;
    return { ...dictation, kept, start: at, end: at, typing: dictation.typing || to >= start };
  }
  if (from >= end) return { ...dictation, kept };
  if (to <= start) return { ...dictation, kept, start: start + shift, end: end + shift };
  const at = Math.max(to, end) + shift;
  return {
    ...dictation,
    kept: [...kept, ...rest(dictation)],
    start: at,
    end: at,
    settled: lettersIn(dictation.heard),
    typing: true,
  };
}

/**
 * The words the field should hold between `start` and `end` for what has been heard by now;
 * `following` is the text right behind them.
 */
export function dictatedText(dictation: Dictation, heard: string, atFieldStart: boolean, following = ""): string {
  let text = heard.slice(settledEnd(heard, dictation.settled));
  // The user closed the sentence themselves behind the words: their mark stays the only one.
  if (MARK_FOLLOWS.test(following)) text = text.replace(CLOSING_MARKS, "");
  return atFieldStart ? text.trimStart() : text;
}

/** Whether a caret at the end of the words moves along as they grow. */
export function caretFollows(dictation: Dictation): boolean {
  return dictation.start < dictation.end || !dictation.typing;
}

export function commonPrefix(left: string, right: string): number {
  const longest = Math.min(left.length, right.length);
  let length = 0;
  while (length < longest && left[length] === right[length]) length += 1;
  return length;
}

/** A function runs once everything pushed before it is in the field. */
type DictationUpdate = { readonly heard: string; readonly takeFocus: boolean } | "begin" | "end" | (() => void);

/**
 * Holds updates back while an input method composes: changing the text under it would break the
 * composition off. They are applied in order once it has ended.
 */
export class DictationQueue {
  private updates: DictationUpdate[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  private readonly composing: () => boolean;
  private readonly write: (update: Exclude<DictationUpdate, () => void>) => void;

  constructor(composing: () => boolean, write: (update: Exclude<DictationUpdate, () => void>) => void) {
    this.composing = composing;
    this.write = write;
  }

  private apply(update: DictationUpdate): void {
    if (typeof update === "function") update();
    else this.write(update);
  }

  push(update: DictationUpdate): void {
    const free = this.timer === null && !this.composing();
    // Even an unchanged transcript must wait for the input method before ending or sending.
    if (this.updates.length === 0 && free) {
      this.apply(update);
      return;
    }
    // Only the latest state of an utterance matters.
    if (typeof update === "object" && typeof this.updates.at(-1) === "object") this.updates.pop();
    this.updates.push(update);
  }

  /** The editor still reads the committed text from the page right after the composition. */
  compositionEnded(): void {
    this.dispose();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.composing()) return;
      for (const update of this.updates.splice(0)) this.apply(update);
    }, 50);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
