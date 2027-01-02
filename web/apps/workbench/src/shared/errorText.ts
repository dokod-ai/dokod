const MASK = "***";

/** Names whose value is a secret. A plural such as `max_tokens` is a count, so the name has to end here. */
const secretName = String.raw`[\w.-]*(?:token|secret|password|passwd|pwd|passphrase|credentials?|api[_-]?key|access[_-]?key|private[_-]?key|session[_-]?(?:id|key)|signature)`;
const headerName = String.raw`(?:proxy-)?authorization|(?:set-)?cookie`;
const anyName = `(?:${headerName}|${secretName})`;
/** After a colon these say something about the secret instead of being one, as in "token: expired". */
const notValue = String.raw`(?!\*{3}|(?:expired|invalid|missing|required|revoked|denied|not|is|must|please|unknown|null|undefined|none|empty|true|false)\b)`;

/** Credentials that a raw error may echo back. They never reach the page or the clipboard. */
const credentials: readonly (readonly [RegExp, string])[] = [
  // "token": "…", and the same inside an escaped JSON string. A value cut off by a length limit runs to the end.
  [new RegExp(String.raw`((["'])${anyName}\2\s*[:=]\s*(["']))(?:\\[\s\S]|(?!\3)[^\\])*(\3|\\?$)`, "gi"), `$1${MASK}$4`],
  [new RegExp(String.raw`((\\+["'])${anyName}\2\s*[:=]\s*\2)[\s\S]*?(\2|$)`, "gi"), `$1${MASK}$3`],
  [new RegExp(String.raw`(\b${anyName}\\*["']?\s*[:=]\s*)\[[^\]]*(?:\]|$)`, "gi"), `$1[${MASK}]`],
  // token="a b"
  [new RegExp(String.raw`(\b${anyName}\s*[:=]\s*(["']))(?:\\[\s\S]|(?!\2)[^\\])*(\2|\\?$)`, "gi"), `$1${MASK}$3`],
  // A header holds spaces and several pairs, so the rest of its line goes. `(?!\s)` keeps the checks on the value itself.
  [new RegExp(String.raw`(\b(?:${headerName})\s*[:=]\s*)(?!\s)(?!["'\\[])${notValue}[^\r\n"'}\\]+`, "gi"), `$1${MASK}`],
  [new RegExp(String.raw`(\b${secretName}\\*["']?\s*[:=]\s*)(?!["'\\[{])${notValue}[^\s"'&,;}\])\\]+`, "gi"), `$1${MASK}`],
  [/\b((?:[Bb]earer|[Bb]asic|BEARER|BASIC)\s+)(?=\S*(?:\d|=|[a-z][A-Z]))[\w.~+/=-]{8,}/g, `$1${MASK}`],
  [/\b([a-z][\w+.-]*:\/\/)[^\s/@:"']*:[^\s/@"']+@/gi, `$1${MASK}@`],
  [/([?&](?:code|state|sig|key|x-amz-[\w-]+)=)[^\s"'&\\]+/gi, `$1${MASK}`],
  [/(?<!\d)\d{6,}:[\w-]{30,}/g, MASK],
  [/\b(?:sk|pk|rk|xox[a-z]|xapp|gh[opusr]|github_pat|glpat)[-_][\w-]{10,}/g, MASK],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, MASK],
];

export function redactCredentials(text: string): string {
  return credentials.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

const technicalPatterns = [
  /[{}]|^\s*at \S|\bat \S+:\d+|^\S*:\/\/\S*$|[\x21-\x7e]{72,}/,
  /\b(?:request|trace)[_ -]?id\b|\berrno\b/i,
  /\b[A-Z]{2,}(?:_[A-Z]+)+\b|\bE[A-Z]{5,}\b/,
];
/** "TypeError: …" or "rpc error: …". The name says nothing to a person, so it is never a title. */
const errorName = /^(?:uncaught\s+)?(rpc error|[\w.$]*(?:Error|Exception))\b\s*(?::\s*|$)/i;
/** One line or sentence with the space after it. */
const pieces = /[^\n]+?(?:[。！？；]+|[.!?;]+(?=\s)|(?=\n)|$)[^\S\n]*/g;
const adviceSplit = /^([^，]{2,40})，((?:请|可以)\S[\s\S]*)$/;
const labelledCause = /^([^:：\n]{2,60}?)\s*(?:[:：](?!\/\/)\s*\S|[(（](?:request|trace)[_ -]?id)/i;

const withoutPeriod = (text: string) => text.trim().replace(/(?<![.。])[.。]$/, "");

function isTechnical(text: string): boolean {
  return technicalPatterns.some((pattern) => pattern.test(text));
}

/** What a person can read of one line, and whether that is all of it. */
function readPiece(piece: string): { text: string; title: boolean; whole: boolean } {
  const name = errorName.exec(piece);
  if (name) {
    const rest = piece.slice(name[0].length);
    if (/^error$/i.test(name[1]!)) return rest ? readPiece(rest) : { text: "", title: false, whole: false };
    // gRPC keeps the server's own sentence after `desc =`.
    const described = /\bdesc = (.+)$/.exec(rest)?.[1] ?? "";
    return { text: described && !isTechnical(described) ? described : "", title: false, whole: false };
  }
  if (!isTechnical(piece)) return { text: piece, title: true, whole: true };
  const lead = labelledCause.exec(piece)?.[1] ?? "";
  const readable = /[\s\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(lead) && !isTechnical(lead);
  return { text: readable ? lead : "", title: readable, whole: false };
}

export interface ErrorText {
  /** Empty when the text names no failure a person can read. */
  readonly title: string;
  readonly reason: string;
  readonly detail: string;
}

/**
 * Splits one error string into a short title, a secondary reason and folded technical detail. Every sentence a
 * person can act on stays in the open; the whole text is folded in only when some of it could not.
 */
export function describeErrorText(message: string, heading = ""): ErrorText {
  const text = redactCredentials(message.trim());
  let title = withoutPeriod(redactCredentials(heading));
  let reason = "";
  let whole = true;
  for (const piece of text.match(pieces) ?? []) {
    const read = readPiece(piece.trimStart());
    whole &&= read.whole;
    if (!read.text) continue;
    if (reason.length + read.text.length > 240) {
      whole = false;
      continue;
    }
    if (!title && !reason && read.title && read.text.trim().length <= 90) {
      const [, lead, advice] = adviceSplit.exec(read.text) ?? [];
      title = withoutPeriod(lead ?? read.text);
      reason = advice ?? "";
    } else if (withoutPeriod(read.text) !== title) {
      const gap = reason && !/[\s。！？；]$/.test(reason) ? " " : "";
      reason += gap + read.text;
    }
  }
  return { title, reason: reason.trim(), detail: whole ? "" : text };
}

/** Joins technical texts, dropping one that another already holds. */
export function mergeErrorDetails(...details: readonly string[]): string {
  const texts = details.map((detail) => redactCredentials(detail.trim())).filter(Boolean);
  return texts
    .filter((text, index) => !texts.some((other, at) => at !== index && other.includes(text) && (other !== text || at < index)))
    .join("\n\n");
}
