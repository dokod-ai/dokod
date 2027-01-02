import { useEffect, useRef, useState } from "react";
import { computerDisplayName } from "./mentions";
import { movePromptHighlight } from "./promptSlashCommands";
import {
  PromptFolderError,
  type PromptFolder,
  type PromptFolderProblem,
  type PromptFolderSource,
} from "./promptFolders";
import type { PromptComputerMention } from "./promptTypes";

/** The one computer shown with its folders, and the folders below it that are expanded too. */
interface OpenComputer {
  readonly computerId: string;
  readonly paths: ReadonlySet<string>;
}

interface Failure {
  readonly problem: PromptFolderProblem;
  readonly detail?: string;
}

interface TreeRowBase {
  readonly key: string;
  /** 0 is a computer; what is inside a row is one deeper. */
  readonly depth: number;
  /** Shown only for what was found below it, so the keyboard passes over it. */
  readonly context?: boolean;
}

export type WorkspaceTreeRow =
  | (TreeRowBase & {
      readonly kind: "computer";
      readonly computer: PromptComputerMention;
      readonly expanded: boolean;
    })
  | (TreeRowBase & { readonly kind: "folder"; readonly folder: PromptFolder; readonly expanded: boolean })
  | (TreeRowBase & {
      readonly kind: "note";
      readonly note: "loading" | "empty" | "asleep" | "waking" | PromptFolderProblem;
      readonly detail?: string;
      readonly computer: PromptComputerMention;
      /** The folder that could not be read; the computer's starting folder without one. */
      readonly folderName?: string;
    })
  /** Reads the folder again, or wakes the computer when that is what failed. */
  | (TreeRowBase & { readonly kind: "wake"; readonly computerId: string; readonly path: string })
  | (TreeRowBase & { readonly kind: "retry"; readonly computerId: string; readonly path: string });

export type FixedWorkspaceRow =
  | { readonly kind: "recent"; readonly key: string; readonly folder: PromptFolder }
  | { readonly kind: "recentToggle"; readonly key: string }
  | WorkspaceTreeRow;

/** Recent folders offered, over all computers. */
const RECENT_LIMIT = 5;
const RECENT_TOGGLE_KEY = "recent:toggle";

// A row's key starts with the key of the row it is in, followed by a slash.
const computerKey = (computerId: string) => `computers:${computerId}`;
const placeKey = (computerId: string, path: string) =>
  path ? `${computerKey(computerId)}/${path}` : computerKey(computerId);
const folderKey = (folder: PromptFolder) => placeKey(folder.computerId, folder.path);
const recentKey = (folder: PromptFolder) => `recent:${folder.computerId}/${folder.path}`;
const isInside = (key: string, owner: string) => key.startsWith(`${owner}/`);

export const sameFolder = (left: PromptFolder | null, right: PromptFolder | null) =>
  left !== null && left.computerId === right?.computerId && left.path === right.path;

/** The folder's computer, expanded down to the folder. */
const openTo = (folder: PromptFolder): OpenComputer => ({
  computerId: folder.computerId,
  paths: new Set(folder.parents.map((step) => step.path)),
});

const wholeComputer = (computerId: string): PromptFolder => ({
  computerId,
  path: "",
  name: "",
  parents: [],
});

/** The name of the folder, or of the computer when no folder was picked on it. */
export const placeName = (folder: PromptFolder, computer: PromptComputerMention | undefined) =>
  folder.path ? folder.name : computerDisplayName(computer?.name ?? "");

/**
 * Folders used before on the account's computers, latest first. They are known without reaching
 * the computer, so this is how a folder on a paused or offline one is picked.
 */
export function recentFoldersOf(
  source: PromptFolderSource,
  computers: readonly PromptComputerMention[],
): readonly PromptFolder[] {
  const known = new Set(computers.map((item) => item.computerId));
  return source.recentAll().filter((item) => known.has(item.computerId)).slice(0, RECENT_LIMIT);
}

const failureOf = (error: unknown): Failure =>
  error instanceof PromptFolderError
    ? { problem: error.problem, detail: error.detail }
    : { problem: "failed" };

/** Keeps the folders whose name matches, with the folders they are in. */
function filterTree(rows: readonly WorkspaceTreeRow[], matches: (name: string) => boolean) {
  const kept: WorkspaceTreeRow[] = [];
  for (const row of [...rows].reverse()) {
    if (row.kind !== "folder") continue;
    if (matches(row.folder.name)) kept.push(row);
    else if (kept.some((item) => isInside(item.key, row.key))) kept.push({ ...row, context: true });
  }
  return kept.reverse();
}

export interface UseFixedWorkspaceOptions {
  /** The menu starts on the recent folders' title row, with the pinned folder's computer expanded. */
  readonly menu?: boolean;
  readonly source: PromptFolderSource;
  /** Every computer, and those matching what the user typed. */
  readonly computers: readonly PromptComputerMention[];
  readonly matchedComputers: readonly PromptComputerMention[];
  readonly query: string;
  /** Takes the typed filter out of the draft; it would hide what is being expanded. */
  clearQuery(): void;
  onPinned(): void;
}

/** Picking the fixed workspace: recent folders, and computers expanding into their folders. */
export function useFixedWorkspace({
  menu = false,
  source,
  computers,
  matchedComputers,
  query,
  clearQuery,
  onPinned,
}: UseFixedWorkspaceOptions) {
  const recentFolders = recentFoldersOf(source, computers);
  const computerOf = (folder: PromptFolder | null) =>
    computers.find((item) => item.computerId === folder?.computerId);
  const unavailableOf = (computerId: string) => source.unavailable?.(computerId) ?? null;
  const readable = (item: PromptComputerMention | null | undefined) =>
    item?.status === "ready" && !unavailableOf(item.computerId);
  // The menu opens with the pinned folder's computer expanded, without moving to it or waking it.
  const [open, setOpen] = useState<OpenComputer | null>(() =>
    menu && source.pinned?.path && readable(computerOf(source.pinned)) ? openTo(source.pinned) : null,
  );
  const [recentExpanded, setRecentExpanded] = useState(false);
  /** Where the keyboard is, and whether that place was picked rather than only reached. */
  const [focus, saveFocus] = useState({
    key: menu && recentFolders.length > 0 ? RECENT_TOGGLE_KEY : "",
    selected: false,
    query: "",
  });
  const setFocus = (next: { readonly key: string; readonly selected: boolean }) =>
    saveFocus({ ...next, query });
  /** The row expanded last, to bring what is below it into view. */
  const [openedKey, setOpenedKey] = useState("");
  // Folders read since the list opened, by the key of the row they are in.
  const [lists, setLists] = useState<ReadonlyMap<string, readonly PromptFolder[] | Failure>>(new Map());
  const [wakingIds, setWakingIds] = useState<ReadonlySet<string>>(new Set());
  const [wakeFailure, setWakeFailure] = useState<(Failure & { readonly computerId: string }) | null>(null);
  const reading = useRef(new Map<string, AbortController>());
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const { pinned } = source;

  const computer = open ? (computers.find((item) => item.computerId === open.computerId) ?? null) : null;
  const ready = readable(computer);

  useEffect(
    () => () => {
      for (const request of reading.current.values()) request.abort();
      reading.current.clear();
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const { computerId, paths } = open;
    if (!ready) {
      // What failed while the computer went away is read again once it is back.
      if ([...lists.values()].some((item) => "problem" in item)) {
        setLists((current) => new Map([...current].filter(([, item]) => !("problem" in item))));
      }
      return;
    }
    const shown = [...paths].filter((path) =>
      path.split("/").every((_, index, names) => paths.has(names.slice(0, index + 1).join("/"))),
    );
    for (const path of ["", ...shown]) {
      const key = placeKey(computerId, path);
      if (lists.has(key) || reading.current.has(key)) continue;
      const request = new AbortController();
      reading.current.set(key, request);
      const finish = (result: readonly PromptFolder[] | Failure) => {
        if (request.signal.aborted) return;
        reading.current.delete(key);
        setLists((current) => new Map(current).set(key, result));
      };
      sourceRef.current
        .list(computerId, path, request.signal)
        .then(finish, (error: unknown) => finish(failureOf(error)));
    }
  }, [open, ready, lists]);

  // Awake again: if it pauses later, that is not this wake still running.
  useEffect(() => {
    const awake = computers.filter((item) => item.status === "ready" && wakingIds.has(item.computerId));
    if (awake.length === 0) return;
    setWakingIds((current) => {
      const next = new Set(current);
      for (const { computerId } of awake) next.delete(computerId);
      return next;
    });
  }, [computers, wakingIds]);

  const problemRows = (
    { problem, detail }: Failure,
    item: PromptComputerMention,
    folder: PromptFolder | null,
    depth: number,
  ): WorkspaceTreeRow[] => {
    const { computerId } = item;
    const path = folder?.path ?? "";
    const key = placeKey(computerId, path);
    const note: WorkspaceTreeRow = {
      kind: "note",
      key: `${key}/\nnote`,
      depth,
      note: problem,
      detail,
      computer: item,
      folderName: folder?.name,
    };
    return problem === "offline" || problem === "update_required"
      ? [note]
      : [note, { kind: "retry", key: `${key}/\nretry`, depth, computerId, path }];
  };

  const folderRows = (
    item: PromptComputerMention,
    folder: PromptFolder | null,
    paths: ReadonlySet<string>,
    depth: number,
  ): WorkspaceTreeRow[] => {
    const key = placeKey(item.computerId, folder?.path ?? "");
    const list = lists.get(key);
    if (list && "problem" in list) return problemRows(list, item, folder, depth);
    if (!list || list.length === 0) {
      return [{ kind: "note", key: `${key}/\nnote`, depth, note: list ? "empty" : "loading", computer: item }];
    }
    return list.flatMap((child): WorkspaceTreeRow[] => {
      const expanded = paths.has(child.path);
      return [
        { kind: "folder", key: folderKey(child), depth, folder: child, expanded },
        ...(expanded ? folderRows(item, child, paths, depth + 1) : []),
      ];
    });
  };

  /** What is below the expanded computer. */
  const insideRows = (): WorkspaceTreeRow[] => {
    if (!open || !computer) return [];
    const { computerId, status } = computer;
    const unavailable = unavailableOf(computerId);
    if (unavailable) return problemRows({ problem: unavailable }, computer, null, 1);
    if (status === "ready") return folderRows(computer, null, open.paths, 1);
    if (status === "offline") return problemRows({ problem: "offline" }, computer, null, 1);
    if (wakeFailure?.computerId === computerId) return problemRows(wakeFailure, computer, null, 1);
    const waking = status === "starting" || wakingIds.has(computerId);
    const key = `${computerKey(computerId)}/\n`;
    return [
      { kind: "note", key: `${key}note`, depth: 1, note: waking ? "waking" : "asleep", computer },
      ...(waking ? [] : [{ kind: "wake" as const, key: `${key}wake`, depth: 1, computerId, path: "" }]),
    ];
  };

  const search = query.trim().toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(search);
  let inside = insideRows();
  // Without any folder read yet there is nothing to search, only how reading them is going.
  const searchable = inside.some((row) => row.kind === "folder");
  if (query && searchable) inside = filterTree(inside, matches);
  const firstFound = query ? inside.find((row) => row.kind === "folder" && !row.context) : undefined;

  // Only a folder found in it keeps a computer that does not match itself.
  const shownComputers =
    firstFound && computer && !matchedComputers.includes(computer)
      ? [computer, ...matchedComputers]
      : matchedComputers;
  const treeRows = shownComputers.flatMap((item): WorkspaceTreeRow[] => {
    const expanded = item.computerId === open?.computerId;
    return [
      {
        kind: "computer",
        key: computerKey(item.computerId),
        depth: 0,
        computer: item,
        expanded,
        context: expanded && firstFound !== undefined,
      },
      ...(expanded ? inside : []),
    ];
  });
  // A filter also finds recent folders while they are collapsed.
  const recentRows = (
    recentExpanded || query ? recentFolders.filter((folder) => matches(placeName(folder, computerOf(folder)))) : []
  ).map((folder): FixedWorkspaceRow => ({ kind: "recent", key: recentKey(folder), folder }));

  const rows: FixedWorkspaceRow[] = [];
  if (query) {
    // Enter takes the first match.
    rows.push(...treeRows, ...recentRows);
  } else {
    if (recentFolders.length > 0) rows.push({ kind: "recentToggle", key: RECENT_TOGGLE_KEY });
    rows.push(...recentRows, ...treeRows);
  }

  const reachable = rows.filter((row) => row.kind !== "note" && !("context" in row && row.context));
  // A row shown only for what is below it can still be clicked, until the filter changes.
  const focused = (focus.query === query ? rows : reachable).find(
    (row) => row.key === focus.key && row.kind !== "note",
  );
  const loading = inside.some((row) => row.kind === "note" && row.note === "loading");
  // While folders load, the row being waited for is not replaced by another one.
  const highlighted = focused ?? firstFound ?? (focus.key && loading && !query ? undefined : reachable[0]);
  const picked = highlighted === focused ? focus.selected : Boolean(query);
  const target = !picked
    ? null
    : highlighted?.kind === "folder"
      ? highlighted.folder
      : highlighted?.kind === "computer"
        ? wholeComputer(highlighted.computer.computerId)
        : null;
  const targetPinned = sameFolder(target, pinned);

  const moveTo = (row: FixedWorkspaceRow) =>
    setFocus({ key: row.key, selected: row.kind === "folder" || row.kind === "computer" });

  const wake = (computerId: string) => {
    if (wakingIds.has(computerId)) return;
    setWakeFailure(null);
    setWakingIds((current) => new Set(current).add(computerId));
    source.wake(computerId).catch((error: unknown) => {
      setWakingIds((current) => {
        const next = new Set(current);
        next.delete(computerId);
        return next;
      });
      setWakeFailure({ computerId, ...failureOf(error) });
    });
  };

  const toggleComputer = (item: PromptComputerMention) => {
    const { computerId } = item;
    const key = computerKey(computerId);
    const expand = open?.computerId !== computerId;
    clearQuery();
    setOpen(expand ? { computerId, paths: new Set() } : null);
    // A folder of the computer being collapsed must not stay picked; any other pick does.
    const hidden = open !== null && isInside(focus.key, computerKey(open.computerId));
    if (!focused || !focus.selected || hidden) setFocus({ key, selected: false });
    setOpenedKey(expand ? key : "");
    if (expand && item.status === "paused" && !unavailableOf(computerId)) wake(computerId);
  };

  const toggleFolder = (folder: PromptFolder) => {
    if (!open) return;
    const key = folderKey(folder);
    const expand = !open.paths.has(folder.path);
    const paths = new Set(open.paths);
    if (expand) paths.add(folder.path);
    else paths.delete(folder.path);
    clearQuery();
    setOpen({ ...open, paths });
    setOpenedKey(expand ? key : "");
    // A folder out of sight must not stay picked.
    if (!focused || (!expand && isInside(focus.key, key))) setFocus({ key, selected: false });
  };

  /** Expands down to the folder and picks it, unless its computer would have to be woken first. */
  const reveal = (folder: PromptFolder) => {
    clearQuery();
    setOpenedKey("");
    if (!folder.path) {
      setFocus({ key: computerKey(folder.computerId), selected: true });
      return true;
    }
    if (!readable(computerOf(folder))) {
      setFocus({ key: computerKey(folder.computerId), selected: false });
      return false;
    }
    setOpen(openTo(folder));
    setFocus({ key: folderKey(folder), selected: true });
    return true;
  };

  const pin = (folder: PromptFolder) => {
    if (!sameFolder(pinned, folder)) source.pin(folder);
    onPinned();
  };
  const confirmTarget = () => {
    if (target && !targetPinned) pin(target);
  };

  const activate = (row: FixedWorkspaceRow | undefined) => {
    switch (row?.kind) {
      case "recentToggle":
        // The folder picked below stays picked.
        if (!target) moveTo(row);
        return setRecentExpanded((expanded) => !expanded);
      case "recent":
        return pin(row.folder);
      case "computer":
      case "folder":
        return moveTo(row);
      case "wake":
      case "retry": {
        // This row is about to go; stay on the one it belongs to.
        const key = placeKey(row.computerId, row.path);
        setFocus({ key, selected: false });
        if (row.kind === "wake" || computer?.status === "paused") return wake(row.computerId);
        setLists((current) => new Map([...current].filter(([item]) => item !== key)));
      }
    }
  };

  const isExpanded = (row: FixedWorkspaceRow) =>
    row.kind === "recentToggle"
      ? recentExpanded
      : (row.kind === "computer" || row.kind === "folder") && row.expanded;

  /** Expands or collapses a row that has something inside. */
  const toggle = (row: FixedWorkspaceRow) => {
    if (row.kind === "folder") toggleFolder(row.folder);
    else if (row.kind === "computer") toggleComputer(row.computer);
    else if (row.kind === "recentToggle") activate(row);
  };

  // From the row expanded last to the end of what it holds.
  const openedIndex = openedKey ? rows.findIndex((row) => row.key === openedKey) : -1;
  let openedEnd = openedIndex;
  while (
    openedIndex >= 0 &&
    openedEnd + 1 < rows.length &&
    isInside(rows[openedEnd + 1]!.key, openedKey)
  ) {
    openedEnd += 1;
  }

  return {
    /** The place the footer confirms; it is always the highlighted row. */
    target,
    targetComputer: computerOf(target),
    targetName: target ? placeName(target, computerOf(target)) : "",
    targetPinned,
    pin,
    confirm: confirmTarget,
    pinned,
    rows,
    recentExpanded,
    recentFolders,
    highlightedKey: highlighted?.key ?? null,
    /** A computer is expanded. */
    expanded: computer !== null,
    openedFirst: rows[openedIndex]?.key ?? "",
    openedLast: rows[openedEnd]?.key ?? "",
    toggle,
    reveal,
    /** Starts on the pinned place, or on the first row when it is not in the list; else on `computerId`. A typed filter stays. */
    start(computerId: string) {
      if (pinned && !query && reveal(pinned)) return;
      setFocus({ key: pinned ? "" : computerKey(computerId), selected: false });
    },
    highlight: (key: string) => setFocus({ key, selected: false }),
    move(delta: 1 | -1) {
      if (reachable.length === 0) return;
      const index = highlighted ? reachable.indexOf(highlighted) : -1;
      const next = index < 0
        ? (delta > 0 ? 0 : reachable.length - 1)
        : movePromptHighlight(index, reachable.length, delta);
      moveTo(reachable[next]!);
    },
    /** Right arrow: expands the row, or goes to the first one inside. */
    expandHighlighted() {
      if (!highlighted) return;
      if (!isExpanded(highlighted)) return toggle(highlighted);
      const next = reachable[reachable.indexOf(highlighted) + 1];
      if (next && isInside(next.key, highlighted.key)) moveTo(next);
    },
    /** Left arrow: collapses the row, or goes to the one it is in. */
    collapseHighlighted() {
      if (!highlighted) return;
      if (isExpanded(highlighted)) return toggle(highlighted);
      const parent = reachable.findLast((row) => isInside(highlighted.key, row.key));
      if (parent) moveTo(parent);
    },
    activate,
    activateHighlighted() {
      if (target) confirmTarget();
      else activate(highlighted);
    },
  };
}

export type FixedWorkspace = ReturnType<typeof useFixedWorkspace>;
