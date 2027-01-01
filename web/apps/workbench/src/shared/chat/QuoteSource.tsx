import type { ComponentPropsWithRef } from "react";

/**
 * Marks its content as a quote source: selected text becomes a quote of `sourceId`,
 * and a quote's jump back lands here. Messages and cards both use it.
 */
export function QuoteSource({
  sourceId,
  role,
  selectable = true,
  ...props
}: Omit<ComponentPropsWithRef<"div">, "role"> & {
  /** Stable message or card ID; without one the content cannot be quoted. */
  sourceId?: string;
  /** Who said it; only `user` and `assistant` content can be quoted. */
  role: string;
  /** False while the content is truncated or collapsed. */
  selectable?: boolean;
}) {
  return (
    <div
      {...props}
      data-agent-quote-selectable={sourceId && selectable ? "true" : undefined}
      data-agent-quote-source-message={sourceId || undefined}
      data-agent-quote-role={role}
    />
  );
}
