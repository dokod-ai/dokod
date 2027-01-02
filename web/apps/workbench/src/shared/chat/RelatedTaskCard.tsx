import "./relatedTaskCard.css";
import type { ComponentProps } from "react";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { ArrowUpRightIcon, TaskIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../i18n";

/** The Task behind a question, as an inset card between the question and its options. */
export function RelatedTaskCard({
  title,
  onOpen,
  ...buttonProps
}: {
  readonly title: string;
  readonly onOpen: () => void;
} & Pick<ComponentProps<"button">, "onPointerEnter" | "onPointerLeave" | "onPointerCancel" | "onPointerDown">) {
  const { t } = useDokodI18n();
  return (
    <OverflowTooltip label={title} targetSelector=".dokod-related-task-card__title">
      <button
        type="button"
        className="dokod-related-task-card"
        {...buttonProps}
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        <span className="dokod-related-task-card__icon" aria-hidden="true">
          <TaskIcon size={16} />
        </span>
        <span className="dokod-related-task-card__copy">
          <span className="dokod-related-task-card__label">{t("assistant.needsYou.relatedTask")}</span>
          <span className="dokod-related-task-card__title">{title}</span>
        </span>
        <ArrowUpRightIcon aria-hidden size={14} className="dokod-related-task-card__arrow" />
      </button>
    </OverflowTooltip>
  );
}
