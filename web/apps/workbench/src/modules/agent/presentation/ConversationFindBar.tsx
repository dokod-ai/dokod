import "./conversationFind.css";
import { useRef, type KeyboardEvent } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { ChevronDownIcon, ChevronUpIcon, CloseIcon } from "@dokod/ui-system/icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { useClearOfCompanionCover } from "../../../shared/companionCover";
import { useConversationFind, type ConversationFindInput } from "./useConversationFind";

export function ConversationFindBar({ locating, belowCorner, ...input }: ConversationFindInput & {
  readonly locating: boolean;
  /** Buttons already sit in the corner of this conversation. */
  readonly belowCorner: boolean;
}) {
  const { t } = useDokodI18n();
  const find = useConversationFind(input);
  const barRef = useRef<HTMLDivElement>(null);
  useClearOfCompanionCover(barRef, { property: "right", gap: 16 });
  const { phase, current, total, truncated } = find;
  const onKeyDown = (event: KeyboardEvent) => {
    if (isImeKeyboardEvent(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      find.close();
    } else if (event.key === "Enter" && event.target === input.inputRef.current) {
      event.preventDefault();
      event.stopPropagation();
      find.step(event.shiftKey ? "newer" : "older");
    }
  };
  const count =
    total > 0 &&
      t(truncated ? "agent.conversation.find.countNewest" : "agent.conversation.find.count", { current, total });
  return (
    <div
      ref={barRef}
      role="search"
      aria-label={t("agent.conversation.find.label")}
      className="conversation-find-bar"
      data-below-corner={belowCorner ? "true" : undefined}
      onKeyDown={onKeyDown}
    >
      <SearchInput
        ref={input.inputRef}
        value={find.query}
        onValueChange={find.type}
        onKeyDown={onKeyDown}
        size="sm"
        containerClassName="min-w-28 flex-1"
        aria-label={t("agent.conversation.find.placeholder")}
        placeholder={t("agent.conversation.find.placeholder")}
      />
      {phase === "searching" || locating ? <Spinner size={12} className="shrink-0" /> : null}
      {phase === "failed" ? (
        <span role="alert" className="flex shrink-0 items-center gap-1 type-meta text-[var(--text-secondary)]">
          {t("agent.conversation.find.failed")}
          <Button variant="ghost" size="xs" onClick={find.retry}>{t("agent.conversation.find.retry")}</Button>
        </span>
      ) : (
        <QuickTooltip label={truncated ? t("agent.conversation.find.newestOnly", { total }) : count || undefined}>
          <span
            role="status"
            className="shrink-0 type-meta tabular-nums text-[var(--text-tertiary)] empty:hidden"
          >
            {count ? (
              <>
                <span aria-hidden>{`${current}/${total}${truncated ? "+" : ""}`}</span>
                <span className="sr-only">{count}</span>
              </>
            ) : phase === "ready" ? t("agent.conversation.find.none") : null}
          </span>
        </QuickTooltip>
      )}
      <div className="flex shrink-0 items-center">
        {phase === "failed" ? null : (
          <>
            <BareIconButton aria-label={t("agent.conversation.find.older")} disabled={total === 0} onClick={() => find.step("older")}>
              <ChevronUpIcon size={14} aria-hidden />
            </BareIconButton>
            <BareIconButton aria-label={t("agent.conversation.find.newer")} disabled={total === 0} onClick={() => find.step("newer")}>
              <ChevronDownIcon size={14} aria-hidden />
            </BareIconButton>
          </>
        )}
        <BareIconButton aria-label={t("agent.conversation.find.close")} onClick={find.close}>
          <CloseIcon size={14} aria-hidden />
        </BareIconButton>
      </div>
    </div>
  );
}
