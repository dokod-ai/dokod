import { Button } from "@dokod/ui-system/components/button";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { ChevronRightIcon, ChevronsDownUpIcon, ChevronsUpDownIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import type { UnreadRecap, UnreadRecapKind } from "../contract";

const kinds: readonly { readonly kind: UnreadRecapKind; readonly tone: "amber" | "red" | "green"; readonly label: "needsYou" | "failed" | "done"; readonly labelClass: string }[] = [
  { kind: "needs_you", tone: "amber", label: "needsYou", labelClass: "mr-1.5 font-medium text-[var(--status-warning-strong)]" },
  { kind: "failed", tone: "red", label: "failed", labelClass: "mr-1.5 font-medium text-[var(--status-danger-strong)]" },
  { kind: "done", tone: "green", label: "done", labelClass: "sr-only" },
];

/** What the replies below came to, above the first one the owner has not seen. */
export function UnreadRecapCard({ recap, laterReplies, laterOverflowed, onOpen }: {
  readonly recap: UnreadRecap;
  /** Unread replies that arrived after the recap was written. */
  readonly laterReplies: number;
  readonly laterOverflowed: boolean;
  onOpen(messageId: string): void;
}) {
  const { t } = useDokodI18n();
  return (
    <section
      aria-label={t("assistant.unreadRecap.title")}
      className="mb-3 rounded-[12px] border border-[var(--border-1)] bg-[var(--card)] py-2"
      data-agent-annotation-exclude="true"
    >
      <p className="px-3.5 pb-0.5 type-small-strong text-[var(--text-primary)]">{t("assistant.unreadRecap.title")}</p>
      <ul className="m-0 list-none p-0">
        {kinds.flatMap(({ kind, tone, label, labelClass }) =>
          recap.items.filter((item) => item.kind === kind).map((item) => (
            <li key={`${item.messageId} ${item.text}`} className="px-1.5">
              <button
                type="button"
                className="group flex w-full items-start gap-2 rounded-[8px] px-2 py-1 text-left type-small text-[var(--text-primary)] hover:bg-[var(--transparency-hover)] data-[reply-open=true]:bg-[var(--transparency-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                data-recap-message-id={item.messageId}
                onClick={() => onOpen(item.messageId)}
              >
                <span className="flex h-[1lh] shrink-0 items-center">
                  <StatusDot tone={tone} size="xs" />
                </span>
                <span className="min-w-0 flex-1 break-words">
                  <span className={labelClass}>
                    {t(`assistant.unreadRecap.${label}`)}
                  </span>
                  <span data-recap-text>{item.text}</span>
                </span>
                <span className="flex h-[1lh] shrink-0 items-center text-[var(--text-tertiary)] group-hover:text-[var(--text-primary)]">
                  <ChevronRightIcon aria-hidden size={13} />
                </span>
              </button>
            </li>
          )),
        )}
      </ul>
      {laterReplies > 0 ? (
        <p className="mt-1 px-3.5 type-meta tabular-nums text-[var(--text-tertiary)]">
          {laterOverflowed
            ? t("assistant.unreadRecap.laterOverflow", { count: laterReplies })
            : t("assistant.unreadRecap.later", { count: laterReplies })}
        </p>
      ) : null}
    </section>
  );
}

/** Folds and unfolds the recap from the line above the first unread reply. */
export function UnreadRecapToggle({ open, onToggle }: { readonly open: boolean; onToggle(): void }) {
  const { t } = useDokodI18n();
  const Icon = open ? ChevronsDownUpIcon : ChevronsUpDownIcon;
  return (
    <Button type="button" variant="ghost" size="xs" className="text-[var(--brand-ink)] aria-expanded:not-hover:bg-transparent aria-expanded:text-[var(--brand-ink)]" aria-expanded={open} onClick={onToggle}>
      <Icon aria-hidden />
      {t(open ? "assistant.unreadRecap.collapse" : "assistant.unreadRecap.expand")}
    </Button>
  );
}
