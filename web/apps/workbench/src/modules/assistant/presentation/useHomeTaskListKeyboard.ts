import { useCallback, useEffect, type RefObject } from "react";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { playUiSound } from "@dokod/ui-system/sound";
import { useShortcuts } from "../../../shared/useShortcuts";
import { useDetachedCallback } from "../../../shared/useDetachedCallback";
import type { ArchiveUndoHistory } from "../domain/archiveUndo";
import { canQuickArchiveHomeTask } from "../domain/homeTasksOrder";
import type { ArchivePress } from "./ArchivedRows";
import type { HomeTaskEntry } from "./homeTaskRailShared";
import type { useTaskArchive } from "./useTaskArchive";

interface HomeTaskListKeyboardOptions {
  /** The rows the arrow keys walk, top to bottom: Needs You rows, then the rows of each unfolded section. */
  readonly visibleTaskIds: readonly string[];
  readonly entries: readonly HomeTaskEntry[];
  readonly needsYouTaskIds?: ReadonlySet<string>;
  /** Shared with the panel, which cancels a pending focus frame when it unmounts. */
  readonly pendingFocusRafRef: RefObject<number | null>;
  readonly scrollElRef: RefObject<HTMLDivElement | null>;
  readonly selectedThreadIdRef: RefObject<string | null>;
  readonly inbox: { readonly archiveUndo: Pick<ArchiveUndoHistory, "undoLast"> };
  /** Not read here; it stays in the key handler's dependency list as it was in the panel. */
  readonly taskArchive: ReturnType<typeof useTaskArchive>["actions"];
  readonly handleToggleArchive: (threadId: string, currentlyArchived: boolean, press?: ArchivePress) => boolean;
}

/** Keyboard handling of the Home task list: arrow keys between rows, the archive shortcut and undo. */
export function useHomeTaskListKeyboard({
  visibleTaskIds,
  entries,
  needsYouTaskIds,
  pendingFocusRafRef,
  scrollElRef,
  selectedThreadIdRef,
  inbox,
  taskArchive,
  handleToggleArchive,
}: HomeTaskListKeyboardOptions) {
  const focusTaskCardById = useCallback((id: string) => {
    if (pendingFocusRafRef.current !== null) {
      window.cancelAnimationFrame(pendingFocusRafRef.current);
      pendingFocusRafRef.current = null;
    }
    if (!id) return;
    const escaped = CSS.escape(id);
    const tryFocus = () => {
      const scrollEl = scrollElRef.current;
      if (!scrollEl) return false;
      const card = scrollEl.querySelector<HTMLElement>(
        `:scope > :not([data-hidden="true"]) [data-home-task-id="${escaped}"]`,
      );
      if (!card || card.closest('[data-height-state="entering"]')) return false;
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: "nearest" });
      return true;
    };
    if (tryFocus()) return;
    let remainingFrames = 4;
    const step = () => {
      pendingFocusRafRef.current = null;
      if (tryFocus() || remainingFrames <= 1) return;
      remainingFrames -= 1;
      pendingFocusRafRef.current = window.requestAnimationFrame(step);
    };
    pendingFocusRafRef.current = window.requestAnimationFrame(step);
  }, []);

  const shortcuts = useShortcuts();
  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || shortcuts.action(event) !== "undoAction") return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          Boolean(
            target.closest(
              '[contenteditable="true"], [contenteditable=""], [role="textbox"], [role="dialog"]',
            ),
          ))
      ) {
        return;
      }
      if (inbox.archiveUndo.undoLast()) {
        event.preventDefault();
        playUiSound("tick");
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [inbox, shortcuts]);

  const handleTasksListKeyDown = useDetachedCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          Boolean(
            target.closest(
              '[contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="menu"], [role="listbox"], [role="dialog"], [data-slot="popover-content"]',
            ),
          ))
      ) {
        return;
      }

      const action = shortcuts.action(event);
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (action === "undoAction") {
        if (inbox.archiveUndo.undoLast()) {
          event.preventDefault();
          playUiSound("tick");
        }
        return;
      }
      if (visibleTaskIds.length === 0) return;

      const focusedCard = target?.closest<HTMLElement>("[data-home-task-id]");
      const currentId = focusedCard?.dataset.homeTaskId ?? selectedThreadIdRef.current ?? "";
      const currentIndex = currentId ? visibleTaskIds.indexOf(currentId) : -1;

      if (action === "archiveItem" && currentId) {
        const currentEntry = entries.find((entry) => entry.thread.id === currentId);
        const isArchived = currentEntry?.archived ?? false;
        const waitingLater = Boolean(
          currentEntry && currentEntry.status === "waiting" && !needsYouTaskIds?.has(currentEntry.thread.id),
        );
        if (
          !currentEntry ||
          !canQuickArchiveHomeTask(currentEntry.thread, currentEntry.status, isArchived, { waitingLater })
        ) {
          return;
        }
        event.preventDefault();
        const nextFocusId =
          visibleTaskIds[currentIndex + 1] ?? visibleTaskIds[currentIndex - 1] ?? "";
        handleToggleArchive(currentId, isArchived);
        if (!isArchived && nextFocusId) {
          requestAnimationFrame(() => focusTaskCardById(nextFocusId));
        }
        return;
      }

      if (plain && event.key === "ArrowDown") {
        event.preventDefault();
        const nextIndex =
          currentIndex < 0 ? 0 : Math.min(visibleTaskIds.length - 1, currentIndex + 1);
        const nextId = visibleTaskIds[nextIndex];
        if (nextId) focusTaskCardById(nextId);
        return;
      }

      if (plain && event.key === "ArrowUp") {
        event.preventDefault();
        const prevIndex = currentIndex <= 0 ? 0 : currentIndex - 1;
        const prevId = visibleTaskIds[prevIndex];
        if (prevId) focusTaskCardById(prevId);
      }
    },
    [
      shortcuts,
      entries,
      focusTaskCardById,
      handleToggleArchive,
      needsYouTaskIds,
      taskArchive,
      visibleTaskIds,
    ],
  );

  return handleTasksListKeyDown;
}
