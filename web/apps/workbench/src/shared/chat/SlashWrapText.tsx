/** The scheme and host of a URL stay together; every other part ends with its slash. */
const PARTS = /^[a-z][a-z\d+.-]*:\/\/[^/]*\/?|[^/]*\/+|[^/]+/gi;

/**
 * Shows an unclamped path or URL that wraps cleanly after its slashes so each
 * path segment drops whole onto the next line; a part breaks inside only when
 * it is longer than a line by itself. No characters are added, so selected text
 * copies unchanged.
 *
 * Boundary vs `SoftWrapText` (`@dokod/ui-system/components/soft-wrap-text`):
 * nested `inline-block` spans break `-webkit-line-clamp` ellipsis calculation.
 * Never place `SlashWrapText` inside a clamped container (`.dokod-clamp-text` /
 * `line-clamp-*`); use `SoftWrapText` there instead.
 */
export function SlashWrapText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className}>
      {(text.match(PARTS) ?? []).map((part, index) => (
        <span key={index} className="inline-block max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]">
          {part}
        </span>
      ))}
    </span>
  );
}
