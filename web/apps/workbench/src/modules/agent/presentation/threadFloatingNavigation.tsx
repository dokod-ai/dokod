import type { ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  CloseIcon,
  UndoIcon,
} from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import type { DownControl } from "../domain/conversationNavigation";
import type { OffScreenChoices } from "./useUnseenChoices";

interface Action {
  readonly label: string;
  readonly onPress: () => void;
}

interface ChoicesAction extends Action {
  readonly side: OffScreenChoices["side"];
  readonly onDismiss?: () => void;
  readonly dismissLabel?: string;
}

const PILL_CLASS =
  "chat-jump-bottom chat-navigation-pill-btn rounded-full bg-[var(--background-fronted)] shadow-[var(--shadow-soft)] backdrop-blur-md";
/** New replies and new choices: a tighter, stronger shadow, a slightly see-through fill and a softer arrow. */
const NEW_PILL_CLASS =
  "chat-jump-bottom chat-navigation-pill-btn rounded-full bg-[color-mix(in_srgb,var(--background-fronted)_92%,transparent)] shadow-[0_2px_10px_color-mix(in_srgb,var(--ink-solid)_22%,transparent)] backdrop-blur-md [&_svg]:opacity-80";
const NEW_PILL_GROUP_CLASS =
  "chat-jump-bottom chat-navigation-pill-group rounded-full border border-[var(--control-border)] bg-[color-mix(in_srgb,var(--background-fronted)_92%,transparent)] shadow-[0_2px_10px_color-mix(in_srgb,var(--ink-solid)_22%,transparent)] backdrop-blur-md";
const ROUND_CLASS =
  "chat-jump-bottom rounded-full bg-[var(--background-fronted)] shadow-[var(--shadow-soft)] backdrop-blur-md";

/**
 * Where the reader can go from here, on one row: down on the right, then unseen choices, what needs them, and back.
 * None hides another. Back shrinks to its icon beside a worded pill.
 * Return null when empty so the viewport can release its floating layout observer.
 */
export function threadFloatingNavigation({
  down,
  choices,
  needsYou,
  back,
}: {
  down: (Pick<DownControl, "kind"> & Action) | null;
  choices: ChoicesAction | null;
  needsYou: Action | null;
  back: Action | null;
}) {
  if (!down && !choices && !needsYou && !back) return null;
  const downIsRound = down?.kind === "end";
  const ChoicesArrow = choices?.side === "below" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <div className="chat-floating-nav" data-stays-at-end={Boolean(choices || needsYou) || undefined}>
      {back ? (
        <NavButton
          action={back}
          round={Boolean(choices || needsYou || (down && !downIsRound))}
          icon={<UndoIcon size={14} className="size-3.5 opacity-85" aria-hidden />}
        >
          <UndoIcon size={12} aria-hidden />
          <span>{back.label}</span>
        </NavButton>
      ) : null}
      {needsYou ? (
        <NavButton action={needsYou} tone="needs-you">
          <span aria-hidden className="chat-jump-bottom__live-dot" />
          <span role="status">{needsYou.label}</span>
        </NavButton>
      ) : null}
      {choices ? (
        choices.onDismiss ? (
          <div
            className={NEW_PILL_GROUP_CLASS}
            data-visible="true"
            data-has-new="true"
          >
            <button
              type="button"
              className="chat-navigation-pill-group__main type-meta-strong"
              onClick={() => {
                playUiSound("tick");
                choices.onPress();
              }}
            >
              <span aria-hidden className="chat-jump-bottom__live-dot" />
              <span role="status">{choices.label}</span>
              <ChoicesArrow size={12} aria-hidden className="size-3 shrink-0 opacity-80" />
            </button>
            <button
              type="button"
              className="chat-navigation-pill-group__dismiss"
              aria-label={choices.dismissLabel}
              onClick={() => {
                playUiSound("tick");
                choices.onDismiss?.();
              }}
            >
              <CloseIcon size={12} aria-hidden className="size-3 shrink-0" />
            </button>
          </div>
        ) : (
          <NavButton action={choices} hasNew>
            <span aria-hidden className="chat-jump-bottom__live-dot" />
            <span role="status">{choices.label}</span>
            <ChoicesArrow size={12} aria-hidden />
          </NavButton>
        )
      ) : null}
      {down ? (
        <NavButton
          action={down}
          round={downIsRound}
          hasNew={down.kind === "new-replies"}
          icon={<ArrowDownIcon size={14} className="size-3.5 opacity-85" aria-hidden />}
        >
          {down.kind === "sent" ? (
            <CheckIcon size={12} aria-hidden />
          ) : (
            <span aria-hidden className="chat-jump-bottom__live-dot" />
          )}
          <span role="status">{down.label}</span>
          <ArrowDownIcon size={12} aria-hidden />
        </NavButton>
      ) : null}
    </div>
  );
}

/** Stays one mounted Button whether round or worded, so keyboard focus is preserved. */
function NavButton({
  action,
  round = false,
  hasNew = false,
  tone,
  icon,
  children,
}: {
  action: Action;
  /** Shows only `icon`, with the label in a tooltip. */
  round?: boolean;
  hasNew?: boolean;
  tone?: "needs-you";
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <QuickTooltip label={action.label} side="top" disabled={!round}>
      <Button
        type="button"
        variant="outline"
        size={round ? "icon-sm" : "xs"}
        sound="tick"
        data-visible="true"
        data-has-new={hasNew || undefined}
        data-tone={tone}
        aria-label={round ? action.label : undefined}
        onClick={action.onPress}
        className={round ? ROUND_CLASS : hasNew ? NEW_PILL_CLASS : PILL_CLASS}
      >
        {round ? icon : children}
      </Button>
    </QuickTooltip>
  );
}
