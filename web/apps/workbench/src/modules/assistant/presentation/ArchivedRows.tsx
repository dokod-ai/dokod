import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { useDokodI18n } from "../../../i18n";
import { ARCHIVE_UNDO_MS, type ArchiveUndoPrompt } from "../domain/archiveUndo";

/** Between Undo and where the archive button was. */
const BUTTON_GAP_PX = 6;
/** Above the collapse of a leaving row in either list, including the 260ms fallback of the Tasks list. */
const ROW_LEAVE_MS = 320;

/** The button an archive was made with, and the title of what it archived. */
export interface ArchivePress {
  readonly button?: HTMLElement;
  readonly title: string;
}

/** A row archived with the mouse. It keeps its place in the list, so nothing moves under the pointer. */
export interface ArchivedRow<T> {
  readonly id: string;
  readonly item: T;
  readonly title: string;
  readonly height: number;
  /** From the archive button to the end of the row; Undo stays clear of it, so a double click cannot reach it. */
  readonly clearEnd: number;
  /** What came before and after it, to find its place once the list no longer has it. */
  readonly precedingIds: ReadonlySet<string>;
  readonly followingIds: ReadonlySet<string>;
  /**
   * `notice` offers Undo. `blank` only holds the space above a later archive, whose row would otherwise slide away
   * from the pointer and put the next one's archive button there. `leaving` closes up.
   */
  readonly phase: "notice" | "blank" | "leaving";
  readonly undo: () => void;
}

function lastMatchingIndex<T>(items: readonly T[], ids: ReadonlySet<string>, getId: (item: T) => string): number {
  if (ids.size === 0) return -1;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (ids.has(getId(items[i]!))) return i;
  }
  return -1;
}

/** `items` with the archived rows it no longer has, each in its former place. */
export function withArchivedRows<T>(
  items: readonly T[],
  rows: readonly ArchivedRow<T>[],
  getId: (item: T) => string,
): readonly T[] {
  const liveIds = new Set(items.map(getId));
  const remaining = rows.filter((row) => !liveIds.has(row.id));
  if (remaining.length === 0) return items;
  const next = [...items];
  while (remaining.length > 0) {
    // Prefer rows anchored by a neighbor already in `next` (latest first so an earlier archive
    // settles right before a later one, preserving their relative order).
    let placed = false;
    for (let i = remaining.length - 1; i >= 0; i -= 1) {
      const row = remaining[i]!;
      const beforeFollowing =
        row.followingIds.size > 0 ? next.findIndex((item) => row.followingIds.has(getId(item))) : -1;
      if (beforeFollowing >= 0) {
        next.splice(beforeFollowing, 0, row.item);
        remaining.splice(i, 1);
        placed = true;
        break;
      }
      const afterPreceding = lastMatchingIndex(next, row.precedingIds, getId);
      if (afterPreceding >= 0) {
        next.splice(afterPreceding + 1, 0, row.item);
        remaining.splice(i, 1);
        placed = true;
        break;
      }
    }
    if (placed) continue;
    // No remaining row has a live neighbor in `next` (for example, the whole first page was
    // archived before page 2 loaded). Place the earliest-ordered remaining row at the front so
    // later rows can anchor right after it on the next pass.
    const headIdx = remaining.findIndex(
      (candidate) => !remaining.some((other) => other !== candidate && candidate.precedingIds.has(other.id)),
    );
    const pick = headIdx >= 0 ? headIdx : 0;
    const [row] = remaining.splice(pick, 1);
    next.splice(0, 0, row!.item);
  }
  return next;
}

export function useArchivedRows<T>(): {
  readonly rows: readonly ArchivedRow<T>[];
  /** `orderedIds` is the list as shown when the button was pressed. */
  readonly show: (
    press: ArchivePress,
    archived: { readonly id: string; readonly item: T; readonly orderedIds: readonly string[] },
    undo: () => void,
  ) => ArchiveUndoPrompt;
  /** Stops the clock of the notice while it is pointed at or focused. */
  readonly hold: (held: boolean) => void;
} {
  const [rows, setRows] = useState<readonly ArchivedRow<T>[]>([]);
  const rowsRef = useRef<readonly ArchivedRow<T>[]>([]);
  const openRef = useRef<ArchivedRow<T> | null>(null);
  const clockRef = useRef<{ timer: number | undefined; left: number; startedAt: number }>({
    timer: undefined,
    left: 0,
    startedAt: 0,
  });
  const leaveTimerRef = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      rowsRef.current = [];
      openRef.current = null;
      window.clearTimeout(clockRef.current.timer);
      window.clearTimeout(leaveTimerRef.current);
    },
    [],
  );

  const removeLeavingRows = useCallback(() => {
    window.clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = window.setTimeout(() => {
      const next = rowsRef.current.filter((row) => row.phase !== "leaving");
      rowsRef.current = next;
      setRows(next);
    }, ROW_LEAVE_MS);
  }, []);

  const close = useCallback((row: ArchivedRow<T>) => {
    if (openRef.current !== row) return;
    openRef.current = null;
    window.clearTimeout(clockRef.current.timer);
    clockRef.current.timer = undefined;
    const next = rowsRef.current.map((shown) => ({ ...shown, phase: "leaving" as const }));
    rowsRef.current = next;
    setRows(next);
    removeLeavingRows();
  }, [removeLeavingRows]);

  const hold = useCallback((held: boolean) => {
    const clock = clockRef.current;
    const open = openRef.current;
    if (held) {
      if (clock.timer === undefined) return;
      window.clearTimeout(clock.timer);
      clock.timer = undefined;
      clock.left = Math.max(0, clock.left - (performance.now() - clock.startedAt));
    } else if (open && clock.timer === undefined) {
      clock.startedAt = performance.now();
      clock.timer = window.setTimeout(() => close(open), clock.left);
    }
  }, [close]);

  const show = useCallback(
    (
      { button, title }: ArchivePress,
      { id, item, orderedIds }: { readonly id: string; readonly item: T; readonly orderedIds: readonly string[] },
      undo: () => void,
    ): ArchiveUndoPrompt => {
      const card = button
        ? (button.closest(".dokod-inbox-card") ?? button).getBoundingClientRect()
        : null;
      const priorRows = rowsRef.current.filter((shown) => shown.id !== id);
      const displayedIds = withArchivedRows(
        orderedIds,
        priorRows
          .filter((shown) => shown.phase !== "leaving")
          .map((shown) => ({ ...shown, item: shown.id })),
        (entryId) => entryId,
      );
      const index = displayedIds.indexOf(id);
      const row: ArchivedRow<T> = {
        id,
        item,
        title,
        undo,
        height: card ? card.height : 34,
        clearEnd: card && button ? card.right - button.getBoundingClientRect().left + BUTTON_GAP_PX : 8,
        precedingIds: new Set(index > 0 ? displayedIds.slice(0, index) : []),
        followingIds: new Set(index >= 0 ? displayedIds.slice(index + 1) : []),
        phase: "notice",
      };
      openRef.current = row;
      window.clearTimeout(clockRef.current.timer);
      clockRef.current = { timer: undefined, left: ARCHIVE_UNDO_MS, startedAt: 0 };
      hold(false);
      const nextRows: ArchivedRow<T>[] = [
        ...priorRows.map((shown): ArchivedRow<T> =>
          shown.phase === "leaving"
            ? shown
            : { ...shown, phase: shown.followingIds.has(id) || row.precedingIds.has(shown.id) ? "blank" : "leaving" },
        ),
        row,
      ];
      rowsRef.current = nextRows;
      setRows(nextRows);
      removeLeavingRows();
      return { isOpen: () => openRef.current === row, close: () => close(row) };
    },
    [close, hold, removeLeavingRows],
  );

  return { rows, show, hold };
}

export function ArchivedRowNotice({
  row,
  onHold,
}: {
  readonly row: ArchivedRow<unknown>;
  readonly onHold: (held: boolean) => void;
}) {
  const { t } = useDokodI18n();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = row.phase === "notice" && (hovered || focused);
  useEffect(() => {
    if (!held) return undefined;
    onHold(true);
    return () => onHold(false);
  }, [held, onHold]);
  return (
    <div className="dokod-archived-row" style={{ height: row.height, paddingInlineEnd: row.clearEnd }}>
      {row.phase === "notice" ? (
        <div
          role="status"
          className="dokod-archived-row__notice"
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        >
          <span className="shrink-0">{t("assistant.inbox.archivedTitle")}</span>
          <span className="dokod-archived-row__title">{row.title}</span>
          <Button type="button" size="xs" className="dokod-archived-row__undo" onClick={row.undo}>
            {t("common.actions.undo")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
