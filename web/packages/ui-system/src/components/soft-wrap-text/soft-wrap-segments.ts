export interface SoftWrapOptions {
  /**
   * Insert a soft break opportunity between leading punctuation (such as `：`,
   * `（`, `，`) and an immediately following URL, slash path, or long technical
   * token so preceding prose is not dragged to the next line. Defaults to
   * `true`.
   */
  readonly breakAfterPunctuation?: boolean;
}

const TECHNICAL_PREFIX_BREAK_RE =
  /(?<=[：:（(「『【\[，,。；;、])(?!\/\/)(?=(?:https?:\/\/|\/[A-Za-z0-9._-]+|[A-Za-z0-9/\\_.:\-?&=+#~@%]{10,}))/gu;
const LONG_TECHNICAL_TOKEN_RE = /[A-Za-z0-9/\\_.:\-?&=+#~@%]{10,}/gu;
const TECHNICAL_DELIMITER_BREAK_RE =
  /(?<=[A-Za-z0-9])(?::\/\/|[\\/]+|[_.\-?&=:])(?=[A-Za-z0-9])/gu;
const CAMEL_CASE_BREAK_RE = /(?<=[a-z0-9])(?=[A-Z][a-z])/gu;
const OPAQUE_ALNUM_ID_RE = /^[A-Za-z0-9]{20,}$/u;
const OPAQUE_ALNUM_CHUNK_SIZE = 8;

function splitTechnicalPiece(piece: string): string[] {
  if (piece.length >= 12 && CAMEL_CASE_BREAK_RE.test(piece)) {
    CAMEL_CASE_BREAK_RE.lastIndex = 0;
    return piece.split(CAMEL_CASE_BREAK_RE).filter(Boolean);
  }
  CAMEL_CASE_BREAK_RE.lastIndex = 0;
  if (OPAQUE_ALNUM_ID_RE.test(piece) && /\d/u.test(piece)) {
    const chunks: string[] = [];
    for (let i = 0; i < piece.length; i += OPAQUE_ALNUM_CHUNK_SIZE) {
      chunks.push(piece.slice(i, i + OPAQUE_ALNUM_CHUNK_SIZE));
    }
    return chunks;
  }
  return [piece];
}

function splitTechnicalToken(token: string): string[] {
  TECHNICAL_DELIMITER_BREAK_RE.lastIndex = 0;
  const delimPieces: string[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = TECHNICAL_DELIMITER_BREAK_RE.exec(token)) !== null) {
    const splitAt = match.index + match[0].length;
    delimPieces.push(token.slice(cursor, splitAt));
    cursor = splitAt;
  }
  if (cursor < token.length) {
    delimPieces.push(token.slice(cursor));
  }
  const out: string[] = [];
  for (const piece of delimPieces) {
    out.push(...splitTechnicalPiece(piece));
  }
  return out;
}

function splitTechnicalTokensInPart(text: string): readonly string[] {
  if (!text) return [];
  LONG_TECHNICAL_TOKEN_RE.lastIndex = 0;
  const segments: string[] = [];
  let pending = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = LONG_TECHNICAL_TOKEN_RE.exec(text)) !== null) {
    const token = match[0];
    const pieces = splitTechnicalToken(token);
    if (pieces.length <= 1) continue;
    pending += text.slice(cursor, match.index) + pieces[0]!;
    segments.push(pending);
    for (let i = 1; i < pieces.length - 1; i += 1) {
      segments.push(pieces[i]!);
    }
    pending = pieces[pieces.length - 1]!;
    cursor = match.index + token.length;
  }
  if (segments.length === 0) {
    return [text];
  }
  pending += text.slice(cursor);
  if (pending) {
    segments.push(pending);
  }
  return segments;
}

/**
 * Splits text at soft line-break opportunities inside long technical tokens
 * (file paths, URLs, branch names, `snake_case`, `camelCase`, and opaque IDs)
 * and optionally right after leading punctuation before such tokens, so
 * multi-line `-webkit-line-clamp` containers fill the available line width
 * without breaking ordinary prose words or altering copied text.
 */
export function splitSoftWrapSegments(
  text: string,
  options?: SoftWrapOptions,
): readonly string[] {
  if (!text) return [];
  if (options?.breakAfterPunctuation === false) {
    return splitTechnicalTokensInPart(text);
  }
  const preSplit = text.split(TECHNICAL_PREFIX_BREAK_RE).filter((part) => part.length > 0);
  if (preSplit.length <= 1) {
    return splitTechnicalTokensInPart(text);
  }
  const out: string[] = [];
  for (const part of preSplit) {
    for (const seg of splitTechnicalTokensInPart(part)) {
      if (seg.length > 0) out.push(seg);
    }
  }
  return out.length > 0 ? out : [text];
}
