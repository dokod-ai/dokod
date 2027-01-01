import {
  buildOutputLocateTarget,
  type AuxOutputItem,
  type AuxOutputKind,
  type OutputConversationLocateTarget,
} from "../../../shared/outputSearchItems";

export type HomeOutputKind = AuxOutputKind;
export type HomeOutputLocateTarget = OutputConversationLocateTarget;

export type HomeOutputItem = AuxOutputItem;

/**
 * Puts a fresh first page over the loaded list. Items older than that page stay as loaded; a newer one missing from
 * it is gone. The fresh page stands alone when it is the whole list or does not reach back to what was loaded.
 */
export function mergeLatestOutputs(
  latest: readonly HomeOutputItem[],
  loaded: readonly HomeOutputItem[],
  hasMore: boolean,
): { readonly items: HomeOutputItem[]; readonly keptOlder: boolean } {
  const oldest = latest.at(-1);
  const newestLoaded = loaded[0];
  if (!hasMore || !oldest || !newestLoaded || oldest.timestampMs > newestLoaded.timestampMs) {
    return { items: [...latest], keptOlder: false };
  }
  const ids = new Set(latest.map((item) => item.id));
  const older = loaded.filter(
    (item) =>
      !ids.has(item.id) &&
      (item.timestampMs < oldest.timestampMs ||
        (item.timestampMs === oldest.timestampMs && item.id > oldest.id)),
  );
  return { items: [...latest, ...older], keptOlder: older.length > 0 };
}

export const buildHomeOutputLocateTarget = buildOutputLocateTarget;

const COMPOUND_FILE_EXT_RE = /\.(?:tar\.(?:gz|bz2|xz|zst)|d\.ts)$/i;
const SIMPLE_FILE_EXT_RE = /\.[^\s./\\]{1,16}$/;

/** Returns true for image and file output rows (excluding pull requests and web preview links). */
export function isHomeOutputFileKind(kind: HomeOutputKind): boolean {
  return kind === "image" || kind === "html" || kind === "file" || kind === "drive";
}

/**
 * Splits a filename into `{ head, tail }` for pure-CSS middle-ellipsis display
 * that always preserves the full extension (and a few trailing stem characters
 * when the stem is long enough), while rendering short names unmodified.
 */
export function splitMiddleEllipsisFilename(
  name: string,
): { readonly head: string; readonly tail: string } | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  const match =
    COMPOUND_FILE_EXT_RE.exec(trimmed) ?? SIMPLE_FILE_EXT_RE.exec(trimmed);
  if (!match || match.index <= 0) return null;
  const ext = match[0];
  const stem = trimmed.slice(0, match.index);
  const stemChars = Array.from(stem);
  if (stemChars.length < 2) return null;
  if (stemChars.length >= 8 && ext.length <= 8) {
    const keepTailChars = 3;
    return {
      head: stemChars.slice(0, -keepTailChars).join(""),
      tail: `${stemChars.slice(-keepTailChars).join("")}${ext}`,
    };
  }
  return { head: stem, tail: ext };
}
