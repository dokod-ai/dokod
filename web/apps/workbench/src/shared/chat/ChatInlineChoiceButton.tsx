import type { ComponentProps, CSSProperties, MouseEventHandler } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { PencilLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { ArrowRightIcon, CheckIcon, SendLinedIcon } from "@dokod/ui-system/icons/system-icons";

type ChoiceContainerEvents = Pick<
  ComponentProps<"div">,
  | "onMouseEnter"
  | "onMouseLeave"
  | "onPointerOver"
  | "onPointerEnter"
  | "onPointerMove"
  | "onPointerLeave"
  | "onFocus"
  | "onBlur"
  | "onPointerDown"
> & {
  "data-testid"?: string;
};

type ChatInlineChoiceButtonProps = ChoiceContainerEvents & {
  label: string;
  index: number;
  action?: "send" | "open";
  picked?: boolean;
  dismissed?: boolean;
  highlightLinked?: boolean;
  disabled?: boolean;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** When set (and `action === "send"`), the whole pill sends, and a pencil that shows on hover or focus edits in the composer. */
  onEditClick?: MouseEventHandler<HTMLButtonElement>;
  editAriaLabel?: string;
  editTitle?: string;
  sendAriaLabel?: string;
};

export function ChatInlineChoiceButton({
  label,
  index,
  action = "send",
  picked,
  dismissed,
  highlightLinked,
  disabled,
  onClick,
  onEditClick,
  editAriaLabel,
  editTitle,
  sendAriaLabel,
  onMouseEnter,
  onMouseLeave,
  onPointerOver,
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
  onFocus,
  onBlur,
  onPointerDown,
  "data-testid": testId,
}: ChatInlineChoiceButtonProps) {
  const Icon = picked ? CheckIcon : action === "open" ? ArrowRightIcon : SendLinedIcon;
  const isDisabled = Boolean(disabled || picked || dismissed);

  if (onEditClick && action === "send") {
    return (
      <div
        className="chat-inline-choices__option"
        style={{ "--choice-index": index } as CSSProperties}
        data-split="true"
        data-picked={picked || undefined}
        data-dismissed={dismissed || undefined}
        data-highlight-linked={highlightLinked || undefined}
        data-disabled={isDisabled || undefined}
        data-testid={testId}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onPointerOver={onPointerOver}
        onPointerEnter={onPointerEnter}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onFocus={onFocus}
        onBlur={onBlur}
        onPointerDown={onPointerDown}
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="chat-inline-choices__send"
          disabled={isDisabled}
          aria-label={sendAriaLabel || label}
          onClick={onClick}
        >
          <span className="chat-inline-choices__label">{label}</span>
          <Icon aria-hidden size={13} className="chat-inline-choices__icon" />
        </Button>
        <QuickTooltip
          label={editTitle}
          side="top"
          onceKey={false}
          disabled={isDisabled}
          disableHoverableContent
          contentClassName="chat-inline-choices__edit-tooltip"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="chat-inline-choices__edit"
            disabled={isDisabled}
            aria-label={editAriaLabel || editTitle || label}
            onClick={onEditClick}
          >
            <PencilLinedIcon aria-hidden size={13} className="chat-inline-choices__edit-icon" />
          </Button>
        </QuickTooltip>
      </div>
    );
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="chat-inline-choices__option"
      style={{ "--choice-index": index } as CSSProperties}
      data-picked={picked || undefined}
      data-dismissed={dismissed || undefined}
      data-highlight-linked={highlightLinked || undefined}
      data-testid={testId}
      disabled={isDisabled}
      onClick={onClick}
      onMouseEnter={onMouseEnter as MouseEventHandler<HTMLButtonElement> | undefined}
      onMouseLeave={onMouseLeave as MouseEventHandler<HTMLButtonElement> | undefined}
      onPointerOver={onPointerOver as ComponentProps<"button">["onPointerOver"]}
      onPointerEnter={onPointerEnter as ComponentProps<"button">["onPointerEnter"]}
      onPointerMove={onPointerMove as ComponentProps<"button">["onPointerMove"]}
      onPointerLeave={onPointerLeave as ComponentProps<"button">["onPointerLeave"]}
      onFocus={onFocus as ComponentProps<"button">["onFocus"]}
      onBlur={onBlur as ComponentProps<"button">["onBlur"]}
      onPointerDown={onPointerDown as ComponentProps<"button">["onPointerDown"]}
    >
      <span className="chat-inline-choices__label">{label}</span>
      <Icon aria-hidden size={13} className="chat-inline-choices__icon" />
    </Button>
  );
}
