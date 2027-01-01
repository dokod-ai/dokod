import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { Snapshot } from "valtio";
import type { LocalGitDiffController } from "../contract";
import {
  buildLocalGitFileTree,
  collectVisibleLocalGitFiles,
  extractUnifiedGitPatch,
  flattenLocalGitFileTree,
} from "../domain/local-git-diff";
import { countPatchLineChanges } from "../domain/pull-request-files";

export type FileListViewMode = "flat" | "tree";

const EMPTY_DIR_SET: ReadonlySet<string> = new Set();

/** File list state of the local branch Diff drawer: filter, view mode, folded directories and the selected file. */
export function useLocalGitFileBrowser({
  localGitDiff,
  state,
  locale,
  targetKey,
}: {
  readonly localGitDiff: Pick<LocalGitDiffController, "loadFileDiff">;
  readonly state: Snapshot<
    Pick<LocalGitDiffController["store"], "root" | "queryPath" | "entries" | "diffs" | "phase">
  >;
  readonly locale: string;
  /** Changes when the drawer shows another task's changes; resets the list state. */
  readonly targetKey: string;
}) {
  const fileRowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [viewMode, setViewMode] = useState<FileListViewMode>("flat");
  const [filterQuery, setFilterQuery] = useState("");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set());
  const [filterCollapseState, setFilterCollapseState] = useState<{
    readonly filter: string;
    readonly dirs: ReadonlySet<string>;
  }>({ filter: "", dirs: EMPTY_DIR_SET });
  const [fileTrayCollapsed, setFileTrayCollapsed] = useState(false);

  useEffect(() => {
    setFilterQuery("");
    setSelectedFilePath(null);
    setCollapsedDirs(new Set());
    setFilterCollapseState({ filter: "", dirs: EMPTY_DIR_SET });
    setFileTrayCollapsed(false);
  }, [targetKey]);

  const repoRoot = state.root || state.queryPath;
  const allTreeNodes = useMemo(
    () => buildLocalGitFileTree(repoRoot, state.entries),
    [repoRoot, state.entries],
  );
  const allFiles = useMemo(() => flattenLocalGitFileTree(allTreeNodes), [allTreeNodes]);

  const normalizedFilter = filterQuery.trim().toLocaleLowerCase(locale);

  const filteredEntries = useMemo(() => {
    if (!normalizedFilter) return state.entries;
    const matchSet = new Set(
      allFiles
        .filter((file) => {
          const haystack = file.previousRelativePath
            ? `${file.relativePath} ${file.previousRelativePath}`
            : file.relativePath;
          return haystack.toLocaleLowerCase(locale).includes(normalizedFilter);
        })
        .map((file) => file.absolutePath),
    );
    return state.entries.filter((entry) => matchSet.has(entry.path));
  }, [allFiles, locale, normalizedFilter, state.entries]);

  const visibleTreeNodes = useMemo(
    () =>
      normalizedFilter
        ? buildLocalGitFileTree(repoRoot, filteredEntries)
        : allTreeNodes,
    [allTreeNodes, filteredEntries, normalizedFilter, repoRoot],
  );
  const visibleFiles = useMemo(
    () => (normalizedFilter ? flattenLocalGitFileTree(visibleTreeNodes) : allFiles),
    [allFiles, normalizedFilter, visibleTreeNodes],
  );
  // Active filters auto-expand every matching directory synchronously without discarding collapsedDirs.
  const effectiveCollapsedDirs = normalizedFilter
    ? filterCollapseState.filter === normalizedFilter
      ? filterCollapseState.dirs
      : EMPTY_DIR_SET
    : collapsedDirs;
  const navigableFiles = useMemo(
    () =>
      collectVisibleLocalGitFiles(visibleTreeNodes, {
        viewMode,
        collapsedDirs: effectiveCollapsedDirs,
      }),
    [effectiveCollapsedDirs, viewMode, visibleTreeNodes],
  );

  const loadedFileStats = useMemo(() => {
    const map = new Map<string, { readonly additions: number; readonly deletions: number }>();
    for (const [absPath, diffEntry] of Object.entries(state.diffs)) {
      if (!diffEntry || diffEntry.status !== "ready" || diffEntry.truncated) continue;
      const extracted = extractUnifiedGitPatch(diffEntry.diff);
      if (extracted.kind !== "patch") continue;
      const counts = countPatchLineChanges(extracted.patch);
      if (counts.additions > 0 || counts.deletions > 0) {
        map.set(absPath, counts);
      }
    }
    return map;
  }, [state.diffs]);

  const handleLoadFileDiff = useCallback(
    (filePath: string, force?: boolean) => {
      localGitDiff.loadFileDiff(filePath, force ? { force: true } : undefined);
    },
    [localGitDiff],
  );

  // Auto-select the first available file once changes are ready and keep selection valid.
  useEffect(() => {
    if (state.phase !== "ready") return;
    if (visibleFiles.length === 0) return;
    const stillVisible =
      selectedFilePath !== null &&
      visibleFiles.some((file) => file.absolutePath === selectedFilePath);
    if (stillVisible) {
      handleLoadFileDiff(selectedFilePath);
      return;
    }
    const first = navigableFiles[0] ?? visibleFiles[0];
    if (first) {
      setSelectedFilePath(first.absolutePath);
      handleLoadFileDiff(first.absolutePath);
    }
  }, [handleLoadFileDiff, navigableFiles, selectedFilePath, state.phase, visibleFiles]);

  const activeFile = useMemo(() => {
    if (selectedFilePath) {
      const matched = visibleFiles.find((file) => file.absolutePath === selectedFilePath);
      if (matched) return matched;
    }
    return navigableFiles[0] ?? visibleFiles[0] ?? null;
  }, [navigableFiles, selectedFilePath, visibleFiles]);

  const activeFileIndex = useMemo(() => {
    if (!activeFile) return -1;
    return navigableFiles.findIndex((file) => file.absolutePath === activeFile.absolutePath);
  }, [activeFile, navigableFiles]);

  useEffect(() => {
    if (!activeFile || fileTrayCollapsed) return;
    fileRowRefs.current.get(activeFile.absolutePath)?.scrollIntoView({ block: "nearest" });
  }, [activeFile?.absolutePath, fileTrayCollapsed, viewMode]);

  const selectFile = useCallback(
    (absPath: string, options?: { readonly focusRow?: boolean }) => {
      setSelectedFilePath(absPath);
      handleLoadFileDiff(absPath);
      if (options?.focusRow) {
        fileRowRefs.current.get(absPath)?.focus();
      }
    },
    [handleLoadFileDiff],
  );

  const stepFile = useCallback(
    (delta: -1 | 1) => {
      if (navigableFiles.length === 0) return;
      let nextIndex: number;
      if (activeFileIndex < 0) {
        nextIndex = delta > 0 ? 0 : navigableFiles.length - 1;
      } else {
        if (navigableFiles.length <= 1) return;
        nextIndex = Math.max(0, Math.min(navigableFiles.length - 1, activeFileIndex + delta));
        if (nextIndex === activeFileIndex) return;
      }
      const next = navigableFiles[nextIndex];
      if (!next) return;
      selectFile(next.absolutePath);
      fileRowRefs.current.get(next.absolutePath)?.scrollIntoView({ block: "nearest" });
    },
    [activeFileIndex, navigableFiles, selectFile],
  );

  const handleFileKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>, absPath: string) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const idx = navigableFiles.findIndex((file) => file.absolutePath === absPath);
      if (idx < 0) return;
      let nextIdx: number | null = null;
      if (event.key === "ArrowDown") nextIdx = Math.min(navigableFiles.length - 1, idx + 1);
      else if (event.key === "ArrowUp") nextIdx = Math.max(0, idx - 1);
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = navigableFiles.length - 1;
      if (nextIdx === null || nextIdx === idx) return;
      event.preventDefault();
      const target = navigableFiles[nextIdx];
      if (target) selectFile(target.absolutePath, { focusRow: true });
    },
    [navigableFiles, selectFile],
  );

  const toggleDirectory = useCallback(
    (dirPath: string) => {
      const update = (current: ReadonlySet<string>) => {
        const next = new Set(current);
        if (!next.delete(dirPath)) next.add(dirPath);
        return next;
      };
      if (normalizedFilter) {
        setFilterCollapseState((current) => ({
          filter: normalizedFilter,
          dirs: update(current.filter === normalizedFilter ? current.dirs : EMPTY_DIR_SET),
        }));
      } else {
        setCollapsedDirs(update);
      }
    },
    [normalizedFilter],
  );

  return {
    fileRowRefs,
    viewMode,
    setViewMode,
    filterQuery,
    setFilterQuery,
    normalizedFilter,
    fileTrayCollapsed,
    setFileTrayCollapsed,
    allFiles,
    visibleTreeNodes,
    visibleFiles,
    effectiveCollapsedDirs,
    navigableFiles,
    loadedFileStats,
    handleLoadFileDiff,
    activeFile,
    activeFileIndex,
    selectFile,
    stepFile,
    handleFileKeyDown,
    toggleDirectory,
  };
}
