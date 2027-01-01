import { Fragment } from "react";
import { splitSoftWrapSegments, type SoftWrapOptions } from "./soft-wrap-segments";

export interface SoftWrapTextProps extends SoftWrapOptions {
  readonly text: string;
  /**
   * Split on explicit `\n` line breaks first so each line receives independent
   * `<wbr />` hints while preserving newline nodes (for `white-space: pre-line`
   * or `pre-wrap` containers).
   */
  readonly preserveNewlines?: boolean;
}

function renderSegments(
  text: string,
  baseOffset: number,
  options: SoftWrapOptions,
) {
  const segments = splitSoftWrapSegments(text, options);
  if (segments.length <= 1) {
    return <>{text}</>;
  }
  let offset = baseOffset;
  return (
    <>
      {segments.map((segment) => {
        const segOffset = offset;
        offset += segment.length;
        return (
          <Fragment key={segOffset}>
            {segOffset > baseOffset ? <wbr /> : null}
            {segment}
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * Renders plain text with zero-width `<wbr />` break hints inside long
 * technical tokens (paths, URLs, branch names, identifiers) so multi-line
 * clamped containers (such as `.dokod-clamp-text` / `-webkit-line-clamp`) fill
 * the available line width without breaking normal words, altering copied text,
 * or disrupting ellipsis calculation.
 *
 * Boundary vs `SlashWrapText`: use `SoftWrapText` for clamped multi-line titles
 * and summaries; use `SlashWrapText` only for unclamped paths/URLs where whole
 * slash-delimited segments should drop cleanly onto the next line.
 */
export function SoftWrapText({
  text,
  preserveNewlines = false,
  breakAfterPunctuation = true,
}: SoftWrapTextProps) {
  const options: SoftWrapOptions = { breakAfterPunctuation };
  if (!preserveNewlines || !text.includes("\n")) {
    return renderSegments(text, 0, options);
  }
  const lines = text.split("\n");
  let offset = 0;
  return (
    <>
      {lines.map((line) => {
        const lineOffset = offset;
        offset += line.length + 1;
        return (
          <Fragment key={lineOffset}>
            {lineOffset > 0 ? "\n" : null}
            {renderSegments(line, lineOffset, options)}
          </Fragment>
        );
      })}
    </>
  );
}
