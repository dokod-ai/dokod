import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";

/** Placeholder passed to `t(..., { name: ENTITY_TITLE_SLOT })` so `TruncatedEntityTitle` truncates only the entity name while keeping localized verbs and quotes intact. */
export const ENTITY_TITLE_SLOT = "\uE000";

const LEADING_QUOTE_RE = /([「『“‘"«„'[(（][ \u00A0]*)$/u;
const TRAILING_QUOTE_RE = /^([ \u00A0]*[」』”’"»“'\])）](?:[ \u00A0]*[?？])?)/u;

export function splitEntityTitleTemplate(template: string): {
  readonly before: string;
  readonly leadingQuote: string;
  readonly trailingQuote: string;
  readonly after: string;
} | null {
  const index = template.indexOf(ENTITY_TITLE_SLOT);
  if (index < 0) return null;
  const rawBefore = template.slice(0, index);
  const rawAfter = template.slice(index + ENTITY_TITLE_SLOT.length);
  const leadingMatch = LEADING_QUOTE_RE.exec(rawBefore);
  const trailingMatch = TRAILING_QUOTE_RE.exec(rawAfter);
  const leadingQuote = leadingMatch?.[1] ?? "";
  const trailingQuote = trailingMatch?.[1] ?? "";
  return {
    before: leadingQuote ? rawBefore.slice(0, -leadingQuote.length) : rawBefore,
    leadingQuote,
    trailingQuote,
    after: trailingQuote ? rawAfter.slice(trailingQuote.length) : rawAfter,
  };
}

/**
 * Renders a localized dialog title whose interpolated entity name truncates with an
 * ellipsis while keeping immediately adjacent quotes attached (avoiding orphaned
 * opening quotes at line ends across locales) and leaving surrounding action wording
 * intact. Hovering reveals the full name via `OverflowTooltip`; screen readers read
 * the full DOM text directly via `aria-labelledby`.
 */
export function TruncatedEntityTitle({
  template,
  name,
}: {
  readonly template: string;
  readonly name: string;
}) {
  const parts = splitEntityTitleTemplate(template);
  if (!parts) return template;
  return (
    <>
      {parts.before}
      <span data-testid="truncated-entity-title-group" className="whitespace-nowrap">
        {parts.leadingQuote}
        <OverflowTooltip label={name}>
          <span
            data-testid="truncated-entity-title-name"
            className="inline-block max-w-[min(13rem,calc(100vw-8rem))] truncate align-bottom"
          >
            {name}
          </span>
        </OverflowTooltip>
        {parts.trailingQuote}
      </span>
      {parts.after}
    </>
  );
}
