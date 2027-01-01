import type { ComponentProps } from "react";

import { cn } from "#lib/utils";

export type EmptyIlloVariant =
  | "file"
  | "search"
  | "folder"
  | "computer"
  | "chat"
  | "notification"
  | "agent"
  | "connector";

const EMPTY_ILLO_ASSETS: Record<EmptyIlloVariant, string> = {
  agent: new URL("../../icons/empty-illo/agent.svg", import.meta.url).href,
  chat: new URL("../../icons/empty-illo/chat.svg", import.meta.url).href,
  computer: new URL("../../icons/empty-illo/computer.svg", import.meta.url)
    .href,
  connector: new URL("../../icons/empty-illo/connector.svg", import.meta.url)
    .href,
  file: new URL("../../icons/empty-illo/file.svg", import.meta.url).href,
  folder: new URL("../../icons/empty-illo/folder.svg", import.meta.url).href,
  notification: new URL(
    "../../icons/empty-illo/notification.svg",
    import.meta.url
  ).href,
  search: new URL("../../icons/empty-illo/search.svg", import.meta.url).href
};

/**
 * Architectural empty-state illustration: 120×96 with a centered 64px flat
 * hairline housing backed strictly by semantic tokens (zero raw hex).
 */

export interface EmptyIlloProps extends Omit<
  ComponentProps<"div">,
  "children"
> {
  variant: EmptyIlloVariant;
}

export function EmptyIllo({ className, variant, ...props }: EmptyIlloProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative h-24 w-[120px] shrink-0 overflow-visible",
        className
      )}
      data-slot="empty-illo"
      data-variant={variant}
      {...props}
    >
      <div className="absolute left-7 top-4 flex size-16 items-center justify-center rounded-[var(--radius-card)] border border-[var(--card-edge)] bg-[var(--card)]">
        <div className="flex size-10 items-center justify-center rounded-[var(--radius-input)] bg-[var(--surface-quiet)]">
          {/* Masked, not drawn: the glyph's own ink is a single dark value and
              would vanish on a dark card. */}
          <span
            className="block size-5 bg-[var(--text-primary)] [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]"
            style={{
              maskImage: `url("${EMPTY_ILLO_ASSETS[variant]}")`,
              WebkitMaskImage: `url("${EMPTY_ILLO_ASSETS[variant]}")`
            }}
          />
        </div>
      </div>
    </div>
  );
}
