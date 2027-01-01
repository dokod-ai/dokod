import type { VoiceCallCaption } from "../contract";

/** At least as many as the lines of text there is room for, so dropping the oldest never moves the others. */
const KEPT_LINES = 8;
/** About how long doko takes to say one character, in milliseconds. */
const WIDE_MS = 210;
const NARROW_MS = 65;
const WIDE = /[\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/u;
const ENDS_WITHOUT_SPACE = /[\s\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]$/u;

/**
 * The lines said in a call. The text of an answer arrives far ahead of its sound, so doko's line
 * grows at the pace of speech.
 */
export class CaptionTrack {
  lines: readonly VoiceCallCaption[] = [];
  private lastId = 0;
  /** The sentence the user is saying, until its final transcript. */
  private heardId: number | null = null;
  /** What doko has yet to say. */
  private unsaid: string[] = [];
  /** What came of the current answer piece by piece. */
  private streamed = "";
  /** The pieces of an answer that was cut off. Its whole text may still follow. */
  private cut = "";
  private budget = 0;

  /** Whether `advance` still has something to show. */
  get pending(): boolean {
    return this.unsaid.length > 0;
  }

  /** The user's sentence as heard so far; `final` once it is over. */
  hear(text: string, final: boolean): void {
    const words = text.trim();
    if (this.heardId === null) {
      if (!words) return;
      this.showAll();
      this.heardId = this.append("user", words);
    } else {
      this.lines = words
        ? this.lines.map((line) => (line.id === this.heardId ? { ...line, text: words } : line))
        : this.lines.filter(({ id }) => id !== this.heardId);
    }
    if (final || !words) this.heardId = null;
  }

  /** The next piece of doko's answer. */
  say(piece: string): void {
    if (!piece) return;
    if (!this.streamed) this.separate();
    this.streamed += piece;
    this.unsaid.push(...piece);
  }

  /** doko's answer is complete. `text` is all of it, for an answer that did not come in pieces. */
  finishSaying(text: string): void {
    const late = this.cut !== "" && text.startsWith(this.cut);
    if (!this.streamed && !late && text.trim()) {
      this.separate();
      this.unsaid.push(...text.trim());
    }
    this.streamed = "";
    this.cut = "";
  }

  /** Shows what doko says in this many milliseconds. Returns whether that changed anything. */
  advance(ms: number): boolean {
    this.budget += ms;
    let count = 0;
    while (count < this.unsaid.length) {
      const cost = WIDE.test(this.unsaid[count]!) ? WIDE_MS : NARROW_MS;
      if (cost > this.budget) break;
      this.budget -= cost;
      count += 1;
    }
    if (count === this.unsaid.length) this.budget = 0;
    this.show(count);
    return count > 0;
  }

  showAll(): void {
    this.show(this.unsaid.length);
  }

  /** doko was cut off, so the rest is never said. */
  cutOff(): void {
    this.unsaid = [];
    this.cut = this.streamed;
    this.streamed = "";
  }

  /** The connection broke, and with it the sentences that were under way. */
  interrupt(): void {
    this.cutOff();
    if (this.heardId !== null) this.hear("", true);
  }

  clear(): void {
    this.cutOff();
    this.heardId = null;
    this.lines = [];
  }

  private separate(): void {
    const before = this.unsaid.at(-1) ?? (this.lines.at(-1)?.speaker === "doko" ? this.lines.at(-1)!.text : "");
    if (before && !ENDS_WITHOUT_SPACE.test(before)) this.unsaid.push(" ");
  }

  private show(count: number): void {
    if (count === 0) return;
    const text = this.unsaid.splice(0, count).join("");
    const last = this.lines.at(-1);
    if (last?.speaker === "doko") {
      this.lines = [...this.lines.slice(0, -1), { ...last, text: last.text + text }];
    } else {
      this.append("doko", text.trimStart());
    }
  }

  private append(speaker: VoiceCallCaption["speaker"], text: string): number {
    this.lastId += 1;
    this.lines = [...this.lines.slice(1 - KEPT_LINES), { id: this.lastId, speaker, text }];
    return this.lastId;
  }
}
