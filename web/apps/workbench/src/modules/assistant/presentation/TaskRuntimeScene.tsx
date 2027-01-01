import { HOVER_OPEN_DELAY_MS, HOVER_OPEN_STYLE } from "@dokod/ui-system/hover-timing";
import { useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@dokod/ui-system/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import { FolderIcon, SwapIcon } from "@dokod/ui-system/icons/system-icons";
import { CloudRuntimeLinedIcon, LocalRuntimeLinedIcon } from "@dokod/ui-system/icons/runtime-location-icons";
import { useDokodI18n } from "../../../i18n";
import { useRepeatableActionPreview, type ShowActionPreview } from "../../../shared/actionPreview";
import { AgentAvatar } from "../../../shared/chat/ChatLayout";
import type { HomeTaskAgentMeta } from "./TaskPeekCard";

const CARD_CLOSE_DELAY_MS = 200;

/**
 * Explains a Task's computer or Agent tag with a small picture: which computer the Agent runs on
 * and which one holds the files it changes. `label` is the same in words, `note` why it is fixed.
 */
export function TaskRuntimeTooltip({ meta, label, note, children }: {
  meta: HomeTaskAgentMeta;
  label: string;
  note: string;
  children: ReactElement;
}) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        aria-label={label}
        variant="card"
        side="bottom"
        align="start"
        className="dokod-task-runtime-scene"
      >
        <div className="flex min-w-0 flex-col">
          <RuntimeScene meta={meta} />
          <p className="dokod-task-runtime-scene__line" data-tone="note">{note}</p>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The same explanation for a Task that can move, saying so and what the button does: it puts a
 * request in the composer for the owner to complete and send. The card opens while the pointer
 * rests on the tag or the card, and from the keyboard by the tag.
 */
export function TaskSwitchComputerCard({ meta, label, onSwitch, onPreview, children }: {
  /** Undefined when a computer is unknown: the card then says in words what is known. */
  meta?: HomeTaskAgentMeta;
  label: string;
  onSwitch(): void;
  onPreview?: ShowActionPreview;
  children: ReactElement;
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const tag = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  /** The pointer opened the card, so it closes with the pointer and never takes the focus. */
  const byPointer = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const preview = useRepeatableActionPreview(onPreview ?? null);
  const stopTimer = () => window.clearTimeout(timer.current);
  useEffect(() => stopTimer, []);

  const closeSoon = () => {
    stopTimer();
    if (!byPointer.current) return;
    timer.current = window.setTimeout(() => {
      // A leave can arrive after the pointer entered the other part: where it is now decides.
      if (!tag.current?.matches(":hover") && !card.current?.matches(":hover")) setOpen(false);
    }, CARD_CLOSE_DELAY_MS);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        stopTimer();
        setOpen(next);
      }}
    >
      <PopoverTrigger
        ref={tag}
        asChild
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse" || event.buttons !== 0) return;
          stopTimer();
          if (open) return;
          timer.current = window.setTimeout(() => {
            byPointer.current = true;
            setOpen(true);
          }, HOVER_OPEN_DELAY_MS);
        }}
        onPointerLeave={closeSoon}
        onClick={(event) => {
          // A click must not close what hovering just opened.
          event.preventDefault();
          stopTimer();
          byPointer.current = event.detail > 0;
          setOpen(true);
          if (!byPointer.current) action.current?.focus();
        }}
      >
        {children}
      </PopoverTrigger>
      <PopoverContent
        ref={card}
        aria-label={label}
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        mobilePresentation="anchored"
        className="dokod-task-runtime-scene dokod-task-runtime-scene--card"
        style={HOVER_OPEN_STYLE}
        onPointerEnter={stopTimer}
        onPointerLeave={closeSoon}
        onOpenAutoFocus={(event) => {
          if (byPointer.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (byPointer.current) event.preventDefault();
        }}
      >
        <div className="flex min-w-0 flex-col">
          {meta ? <RuntimeScene meta={meta} /> : <p className="dokod-task-runtime-scene__line">{label}</p>}
          <p className="dokod-task-runtime-scene__switch-hint" data-testid="task-detail-switch-computer-hint">
            <SwapIcon aria-hidden size={13} />
            <span>{t("assistant.tasksRail.computerSwitchHint")}</span>
          </p>
          <SwitchComputerButton
            ref={action}
            open={open}
            preview={preview}
            onClick={() => {
              // The composer takes the words, and the focus with them.
              byPointer.current = true;
              stopTimer();
              setOpen(false);
              onSwitch();
            }}
          >
            {t("assistant.tasksRail.computerSwitchTooltip")}
          </SwitchComputerButton>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SwitchComputerButton({ ref, open, preview, onClick, children }: {
  ref: RefObject<HTMLButtonElement | null>;
  open: boolean;
  preview: ReturnType<typeof useRepeatableActionPreview>;
  onClick(): void;
  children: ReactNode;
}) {
  const show = () => {
    if (open && ref.current) preview.showInCard(ref.current);
  };
  useEffect(() => {
    show();
    return preview.cancel;
  }, [open, preview]);
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      sound={false}
      className="dokod-task-runtime-scene__switch"
      data-testid="task-detail-switch-computer"
      onPointerEnter={show}
      onFocus={show}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function RuntimeScene({ meta }: { meta: HomeTaskAgentMeta }) {
  const { t } = useDokodI18n();
  const scene = "assistant.tasksRail.runtimeScene";
  const agent = meta.agentLabel || meta.agentKey;
  const computer = meta.workspaceLabel;
  const apart = meta.agentComputerId !== meta.workspaceComputerId;
  const agentMark = <AgentAvatar agentKey={meta.agentKey} label="" size={apart ? 30 : 26} />;
  const files = <FolderIcon aria-hidden size={32} className="dokod-task-runtime-scene__files" />;
  // A Mac has to be there for the work to go on; a Cloud Computer is woken when needed.
  const condition =
    meta.workspaceLocation === "local"
      ? t(meta.workspaceStatus?.positive === false ? `${scene}.offline` : `${scene}.keepOnline`, { computer })
      : meta.computerLocation === "local"
        ? t(`${scene}.keepOnline`, { computer: meta.computerLabel })
        : t(`${scene}.unattended`);
  return (
    <>
      <div className="dokod-task-runtime-scene__map" aria-hidden>
        <RuntimePlace location={apart ? meta.computerLocation : meta.workspaceLocation} label={apart ? meta.computerLabel : computer}>
          {agentMark}
          {apart ? null : files}
        </RuntimePlace>
        {apart ? (
          <>
            <svg className="dokod-task-runtime-scene__arrow" viewBox="0 0 110 48" width={110} height={48}>
              <path pathLength={1} d="M6 34Q57.3 5.3 104 30" />
              <path pathLength={1} d="M99 21.1Q100.6 26 104 30" />
              <path pathLength={1} d="M93.8 30.9Q98.8 29.7 104 30" />
            </svg>
            <RuntimePlace location={meta.workspaceLocation} label={computer}>{files}</RuntimePlace>
          </>
        ) : null}
      </div>
      <p className="dokod-task-runtime-scene__line">
        {apart
          ? t(`${scene}.apart`, { agent, agentComputer: meta.computerLabel, computer })
          : t(`${scene}.together`, { agent, computer })}
      </p>
      <p className="dokod-task-runtime-scene__line" data-tone="secondary">{condition}</p>
    </>
  );
}

function RuntimePlace({ location, label, children }: {
  location: "cloud" | "local";
  label: string;
  children: ReactNode;
}) {
  const Outline = location === "local" ? LocalRuntimeLinedIcon : CloudRuntimeLinedIcon;
  return (
    <div className="dokod-task-runtime-scene__place" data-location={location}>
      <Outline aria-hidden size={104} strokeWidth={0.4} className="dokod-task-runtime-scene__outline" />
      <span className="dokod-task-runtime-scene__inside">{children}</span>
      <span className="dokod-task-runtime-scene__name">{label}</span>
    </div>
  );
}
