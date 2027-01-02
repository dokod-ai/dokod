import { useEffect, useRef, useState } from "react";
import { computerDisplayName } from "./mentions";
import { movePromptHighlight } from "./promptSlashCommands";
import {
  PromptFolderError,
  type PromptFolder,
  type PromptFolderProblem,
  type PromptFolderSource,
  type PromptFolderStep,
} from "./promptFolders";
import type { PromptComputerMention } from "./promptTypes";

/** The folder the list shows the contents of; an empty trail is the computer's starting folder. */
interface FolderLevel {
  readonly computerId: string;
  readonly trail: readonly PromptFolderStep[];
}

export type FixedWorkspaceRow =
  | { readonly kind: "pinned"; readonly key: string; readonly folder: PromptFolder }
  | { readonly kind: "computer"; readonly key: string; readonly computer: PromptComputerMention }
  | { readonly kind: "recent" | "folder"; readonly key: string; readonly folder: PromptFolder }
  | { readonly kind: "use" | "wake" | "retry"; readonly key: string };

const USE_KEY = "action:use";
const WAKE_KEY = "action:wake";
const RETRY_KEY = "action:retry";

const computerKey = (computerId: string) => `computers:${computerId}`;
const pinnedKey = (folder: PromptFolder) => `pinned:${folder.path}`;
const recentKey = (path: string) => `recent:${path}`;
const folderKey = (path: string) => `folders:${path}`;
const levelKeyOf = (level: FolderLevel) =>
  `${level.computerId}\n${level.trail.at(-1)?.path ?? ""}`;

function matching<T>(items: readonly T[], query: string, text: (item: T) => string): readonly T[] {
  const search = query.trim().toLocaleLowerCase();
  return search ? items.filter((item) => text(item).toLocaleLowerCase().includes(search)) : items;
}

const problemOf = (error: unknown) =>
  error instanceof PromptFolderError
    ? { problem: error.problem, detail: error.detail }
    : { problem: "failed" as const };

export interface UseFixedWorkspaceOptions {
  readonly source: PromptFolderSource;
  /** Every computer, and those matching what the user typed. */
  readonly computers: readonly PromptComputerMention[];
  readonly matchedComputers: readonly PromptComputerMention[];
  readonly query: string;
  /** Takes the typed filter out of the draft; it belongs to the list being left. */
  clearQuery(): void;
  onPinned(): void;
}

/** The "Fixed workspace" tab of the `/` palette: its place in the folders, rows and highlight. */
export function useFixedWorkspace({
  source,
  computers,
  matchedComputers,
  query,
  clearQuery,
  onPinned,
}: UseFixedWorkspaceOptions) {
  const [level, setLevel] = useState<FolderLevel | null>(null);
  const [focusKey, setFocusKey] = useState("");
  const [listing, setListing] = useState<{
    readonly key: string;
    readonly problem?: PromptFolderProblem;
    readonly detail?: string;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [wakingId, setWakingId] = useState("");
  // Lists read since the palette opened, so going back shows the last one at once.
  const listsRef = useRef(new Map<string, readonly PromptFolder[]>());
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const { pinned } = source;

  const computer = level
    ? (computers.find((item) => item.computerId === level.computerId) ?? null)
    : null;
  const unavailable = level ? (source.unavailable?.(level.computerId) ?? null) : null;
  const ready = !unavailable && computer?.status === "ready";
  const asleep =
    !unavailable && (computer?.status === "paused" || computer?.status === "starting");
  const levelKey = level ? levelKeyOf(level) : "";
  const folders = listsRef.current.get(levelKey);

  useEffect(() => {
    if (!level || !ready || listsRef.current.has(levelKey)) return;
    const request = new AbortController();
    setListing(null);
    sourceRef.current
      .list(level.computerId, level.trail.at(-1)?.path ?? "", request.signal)
      .then(
        (items) => {
          if (request.signal.aborted) return;
          listsRef.current.set(levelKey, items);
          setListing({ key: levelKey });
        },
        (error: unknown) => {
          if (request.signal.aborted) return;
          setListing({
            key: levelKey,
            ...problemOf(error),
          });
        },
      );
    return () => request.abort();
    // `levelKey` stands for `level`.
  }, [attempt, levelKey, ready]);

  const failure = level && !folders && listing?.key === levelKey ? listing : null;
  const problem: PromptFolderProblem | null =
    unavailable ?? (level && !ready && !asleep ? "offline" : (failure?.problem ?? null));
  const loading = Boolean(level && ready && !folders && !problem);
  const waking = Boolean(asleep && (wakingId === level?.computerId || computer?.status === "starting"));

  const recent =
    level && level.trail.length === 0 && !problem
      ? matching(source.recent(level.computerId) ?? [], query, (item) => item.name)
      : [];
  const listed = level && ready && folders ? matching(folders, query, (item) => item.name) : [];

  const rows: FixedWorkspaceRow[] = [];
  if (!level) {
    if (pinned && !query) rows.push({ kind: "pinned", key: pinnedKey(pinned), folder: pinned });
    for (const item of matchedComputers) {
      rows.push({ kind: "computer", key: computerKey(item.computerId), computer: item });
    }
  } else if (problem) {
    if (problem !== "offline" && problem !== "update_required") rows.push({ kind: "retry", key: RETRY_KEY });
  } else {
    // A computer's starting folder is too broad to work in, so only folders below it can be used.
    if (level.trail.length > 0 && ready && !query) rows.push({ kind: "use", key: USE_KEY });
    for (const folder of recent) rows.push({ kind: "recent", key: recentKey(folder.path), folder });
    for (const folder of listed) rows.push({ kind: "folder", key: folderKey(folder.path), folder });
    if (asleep && !waking) rows.push({ kind: "wake", key: WAKE_KEY });
  }
  const focusIndex = rows.findIndex((row) => row.key === focusKey);
  // While the folder to start on is still being read, Enter must not take another one.
  const index = focusIndex >= 0 ? focusIndex : loading && focusKey ? -1 : 0;
  const highlighted = rows[index];

  const show = (next: FolderLevel | null, focus: string) => {
    clearQuery();
    setLevel(next);
    setFocusKey(focus);
  };

  const enterFolder = (folder: PromptFolder) =>
    show(
      {
        computerId: folder.computerId,
        trail: [...folder.parents, { path: folder.path, name: folder.name }],
      },
      "",
    );

  /** Opens the folder's parent with the folder highlighted, ready to be changed for a sibling. */
  const showAmongSiblings = (folder: PromptFolder) => {
    const online = computers.some(
      (item) => item.computerId === folder.computerId && item.status === "ready",
    );
    show(
      { computerId: folder.computerId, trail: online ? folder.parents : [] },
      online ? folderKey(folder.path) : recentKey(folder.path),
    );
  };

  const back = () => {
    if (!level) return;
    const last = level.trail.at(-1);
    show(
      last ? { ...level, trail: level.trail.slice(0, -1) } : null,
      last ? folderKey(last.path) : computerKey(level.computerId),
    );
  };

  const pin = (folder: PromptFolder) => {
    source.pin(folder);
    onPinned();
  };

  const wake = () => {
    if (!level) return;
    const { computerId } = level;
    setWakingId(computerId);
    setFocusKey("");
    source.wake(computerId).catch((error: unknown) => {
      setWakingId((current) => (current === computerId ? "" : current));
      setListing({ key: levelKey, ...problemOf(error) });
    });
  };

  const activate = (row: FixedWorkspaceRow | undefined) => {
    switch (row?.kind) {
      case "pinned":
        return showAmongSiblings(row.folder);
      case "computer":
        return show({ computerId: row.computer.computerId, trail: [] }, "");
      case "folder":
        return enterFolder(row.folder);
      case "recent":
        return pin(row.folder);
      case "use": {
        const last = level?.trail.at(-1);
        if (level && last) {
          pin({ computerId: level.computerId, ...last, parents: level.trail.slice(0, -1) });
        }
        return;
      }
      case "wake":
        return wake();
      case "retry":
        setListing(null);
        setAttempt((value) => value + 1);
    }
  };

  const openRow = (row: FixedWorkspaceRow | undefined) => {
    if (row?.kind === "recent") enterFolder(row.folder);
    else if (row?.kind === "computer" || row?.kind === "folder" || row?.kind === "pinned") activate(row);
  };

  const pinnedComputer = computers.find((item) => item.computerId === pinned?.computerId);

  return {
    pinned,
    pinnedComputerName: pinnedComputer ? computerDisplayName(pinnedComputer.name) : "",
    level,
    computer,
    rows,
    highlightedKey: highlighted?.key ?? null,
    problem,
    problemDetail: failure?.detail ?? "",
    loading,
    asleep,
    waking,
    back,
    enterFolder,
    /** Starts at the computers, on the pinned folder or else on `computerId`. */
    start(computerId: string) {
      setLevel(null);
      setFocusKey(pinned ? pinnedKey(pinned) : computerKey(computerId));
    },
    goTo(depth: number) {
      if (!level || depth >= level.trail.length) return;
      show({ ...level, trail: level.trail.slice(0, depth) }, folderKey(level.trail[depth]!.path));
    },
    unpin() {
      if (!pinned) return;
      source.unpin();
      setFocusKey(computerKey(pinned.computerId));
    },
    highlight: setFocusKey,
    move(delta: 1 | -1) {
      if (rows.length === 0) return;
      setFocusKey(rows[index < 0 ? 0 : movePromptHighlight(index, rows.length, delta)]!.key);
    },
    activateKey(key: string) {
      activate(rows.find((row) => row.key === key));
    },
    activateHighlighted() {
      activate(highlighted);
    },
    openHighlighted() {
      openRow(highlighted);
    },
  };
}

export type FixedWorkspace = ReturnType<typeof useFixedWorkspace>;
