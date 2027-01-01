import { memo, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { Layers2LinedIcon } from "@dokod/ui-system/icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { MessageActionTooltip } from "../../../shared/chat/MessageActionTooltip";
import type {
  BubbleMatterAttributionValue,
  BubbleMatterRef,
  MatterLocateSource,
  TaskMatterSlots,
} from "../../../shared/chat/bubbleMatterContext";
import type { ConversationMatterAttribution, MattersStoreSnapshot } from "../contract";
import { resolveBubbleMatterRefs, resolveTaskMatterDisplay } from "../domain/bubbleMatter";
import "./assistantMatters.css";

const MAX_USER_INLINE_MATTERS = 1;
const MAX_ASSISTANT_INLINE_MATTERS = 2;

const BubbleMatterChips = memo(function BubbleMatterChips({
  matters,
  maxInline,
  locate,
  onOpenMatter,
}: {
  readonly matters: readonly BubbleMatterRef[];
  readonly maxInline: number;
  readonly locate?: MatterLocateSource;
  readonly onOpenMatter: (matterId: string, locate?: MatterLocateSource) => void;
}) {
  const { t } = useDokodI18n();
  if (!matters.length) return null;

  const visible = matters.slice(0, maxInline);
  const overflow = matters.slice(maxInline);
  const untitled = t("assistant.matters.untitled");

  return (
    <span className="dokod-bubble-matter-group">
      {visible.map((matter) => {
        const label = matter.title.trim() || untitled;
        const tooltip = t("assistant.matters.openMatter", { title: label });
        return (
          <MessageActionTooltip key={matter.id} label={tooltip}>
            <button
              type="button"
              className="dokod-bubble-matter-chip"
              aria-label={tooltip}
              onClick={(event) => {
                event.stopPropagation();
                playUiSound("tick", { event });
                onOpenMatter(matter.id, locate);
              }}
            >
              <Layers2LinedIcon size={12} aria-hidden className="dokod-bubble-matter-chip__icon" />
              <span className="dokod-bubble-matter-chip__label">{label}</span>
            </button>
          </MessageActionTooltip>
        );
      })}
      {overflow.length > 0 ? (
        <DropdownMenu modal={false}>
          <MessageActionTooltip label={t("assistant.matters.moreMatters", { count: overflow.length })}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="dokod-bubble-matter-chip dokod-bubble-matter-chip--more tabular-nums"
                aria-label={t("assistant.matters.moreMatters", { count: overflow.length })}
                onClick={(event) => event.stopPropagation()}
              >
                +{overflow.length}
              </button>
            </DropdownMenuTrigger>
          </MessageActionTooltip>
          <DropdownMenuContent align="start" side="top" sideOffset={6} className="min-w-[180px] max-w-[300px] p-1">
            {overflow.map((matter) => {
              const label = matter.title.trim() || untitled;
              return (
                <DropdownMenuItem
                  key={matter.id}
                  onSelect={() => {
                    playUiSound("tick");
                    onOpenMatter(matter.id, locate);
                  }}
                >
                  <Layers2LinedIcon size={13} aria-hidden className="shrink-0 opacity-70" />
                  <span className="truncate">{label}</span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </span>
  );
});

const TaskMatterBreadcrumb = memo(function TaskMatterBreadcrumb({
  matter,
  locate,
  onDismissPeek,
  onOpenMatter,
}: {
  readonly matter: BubbleMatterRef;
  readonly locate?: MatterLocateSource;
  readonly onDismissPeek: () => void;
  readonly onOpenMatter: (matterId: string, locate?: MatterLocateSource) => void;
}) {
  const { t } = useDokodI18n();
  const label = matter.title.trim() || t("assistant.matters.untitled");
  const tooltip = t("assistant.matters.openMatter", { title: label });
  return (
    <span
      className="dokod-task-matter-breadcrumb"
      data-task-actions
      onPointerEnter={onDismissPeek}
    >
      <QuickTooltip label={tooltip} side="top" disableHoverableContent>
        <button
          type="button"
          className="dokod-task-matter-crumb"
          aria-label={tooltip}
          onPointerDown={(event) => {
            event.stopPropagation();
            onDismissPeek();
          }}
          onClick={(event) => {
            event.stopPropagation();
            playUiSound("tick", { event });
            onDismissPeek();
            onOpenMatter(matter.id, locate);
          }}
        >
          <Layers2LinedIcon size={12} aria-hidden className="dokod-task-matter-crumb__icon" />
          <span className="dokod-task-matter-crumb__label">{label}</span>
        </button>
      </QuickTooltip>
      <span className="dokod-task-matter-sep" aria-hidden="true">/</span>
    </span>
  );
});

const TaskMatterIconButton = memo(function TaskMatterIconButton({
  matter,
  locate,
  onDismissPeek,
  onOpenMatter,
}: {
  readonly matter: BubbleMatterRef;
  readonly locate?: MatterLocateSource;
  readonly onDismissPeek: () => void;
  readonly onOpenMatter: (matterId: string, locate?: MatterLocateSource) => void;
}) {
  const { t } = useDokodI18n();
  const label = matter.title.trim() || t("assistant.matters.untitled");
  const tooltip = t("assistant.matters.openMatter", { title: label });
  return (
    <span
      className="dokod-task-matter-icon-wrap"
      data-task-actions
      onPointerEnter={onDismissPeek}
    >
      <QuickTooltip label={tooltip} side="top" disableHoverableContent>
        <button
          type="button"
          className="dokod-task-matter-icon-btn"
          aria-label={tooltip}
          onPointerDown={(event) => {
            event.stopPropagation();
            onDismissPeek();
          }}
          onClick={(event) => {
            event.stopPropagation();
            playUiSound("tick", { event });
            onDismissPeek();
            onOpenMatter(matter.id, locate);
          }}
        >
          <Layers2LinedIcon size={12} aria-hidden />
        </button>
      </QuickTooltip>
      <span className="dokod-task-matter-sep" aria-hidden="true">/</span>
    </span>
  );
});

function renderChips(
  matters: readonly BubbleMatterRef[],
  maxInline: number,
  locate: MatterLocateSource | undefined,
  onOpenMatter: (matterId: string, locate?: MatterLocateSource) => void,
): ReactNode {
  if (!matters.length) return null;
  return (
    <BubbleMatterChips
      matters={matters}
      maxInline={maxInline}
      locate={locate}
      onOpenMatter={onOpenMatter}
    />
  );
}

function renderTaskSlots(
  matter: BubbleMatterRef | null,
  taskTitle: string,
  locate: MatterLocateSource | undefined,
  onDismissPeek: () => void,
  onOpenMatter: (matterId: string, locate?: MatterLocateSource) => void,
): TaskMatterSlots | null {
  const display = resolveTaskMatterDisplay(matter, taskTitle);
  if (!display) return null;
  if (display.mode === "breadcrumb") {
    return {
      leading: (
        <TaskMatterBreadcrumb
          matter={display.matter}
          locate={locate}
          onDismissPeek={onDismissPeek}
          onOpenMatter={onOpenMatter}
        />
      ),
    };
  }
  return {
    leading: (
      <TaskMatterIconButton
        matter={display.matter}
        locate={locate}
        onDismissPeek={onDismissPeek}
        onOpenMatter={onOpenMatter}
      />
    ),
  };
}

export function createBubbleMatterAttribution(
  attribution: ConversationMatterAttribution | undefined,
  mattersOrTitles:
    | ReadonlyMap<string, string>
    | Pick<MattersStoreSnapshot, "active" | "recent" | "archived">,
  onOpenMatter: (matterId: string, locate?: MatterLocateSource) => void,
  excludeMatterId: string,
): BubbleMatterAttributionValue {
  let liveTitles: ReadonlyMap<string, string>;
  if ("active" in mattersOrTitles) {
    const built = new Map<string, string>();
    for (const m of mattersOrTitles.active) built.set(m.id, m.title);
    for (const m of mattersOrTitles.recent) built.set(m.id, m.title);
    for (const m of mattersOrTitles.archived) built.set(m.id, m.title);
    liveTitles = built;
  } else {
    liveTitles = mattersOrTitles;
  }
  const titleById = (id: string): string | undefined => {
    const live = liveTitles.get(id);
    if (live !== undefined) return live;
    const ref = attribution?.refsById[id];
    return ref ? ref.title : undefined;
  };
  return {
    renderInputMatters: ({ id, inputId, runId }) => {
      const key = inputId || id;
      const byInput = key ? attribution?.byInputId[key] : undefined;
      const ids = byInput?.length ? byInput : (runId ? attribution?.byRunId[runId] : undefined);
      return renderChips(
        resolveBubbleMatterRefs(ids, titleById, excludeMatterId),
        MAX_USER_INLINE_MATTERS,
        { messageId: id, inputId, runId },
        onOpenMatter,
      );
    },
    renderRunMatters: (runId, source) =>
      renderChips(
        resolveBubbleMatterRefs(attribution?.byRunId[runId], titleById, excludeMatterId),
        MAX_ASSISTANT_INLINE_MATTERS,
        { ...source, runId },
        onOpenMatter,
      ),
    renderTaskMatter: (taskThreadId, taskTitle, onDismissPeek, source) => {
      const mid = attribution?.byTaskThreadId[taskThreadId];
      if (!mid || mid === excludeMatterId) return null;
      const title = titleById(mid);
      if (title === undefined) return null;
      return renderTaskSlots(
        { id: mid, title },
        taskTitle,
        source && { ...source, taskThreadId },
        onDismissPeek,
        onOpenMatter,
      );
    },
  };
}
