import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  RefObject,
} from "react";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ChevronDownIcon,
  FolderIcon,
  FolderOpenLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import {
  localGitChangeStatusCode,
  splitRelativeFilePath,
  type LocalGitDiffFileStatusCode,
  type LocalGitFileEntry,
  type LocalGitFileNode,
} from "../domain/local-git-diff";
import type { FileListViewMode } from "./useLocalGitFileBrowser";

type CustomStyle = CSSProperties & Record<`--${string}`, string | number>;

export function compactDirectoryPath(directory: string, maxChars = 42): string {
  if (!directory || directory.length <= maxChars) return directory;
  const segments = directory.split("/").filter(Boolean);
  if (segments.length <= 2) return directory;
  const tail: string[] = [];
  let len = 2; // "…/"
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i]!;
    const nextLen = len + seg.length + (tail.length > 0 ? 1 : 0);
    if (tail.length >= 1 && nextLen > maxChars) break;
    tail.unshift(seg);
    len = nextLen;
  }
  return `…/${tail.join("/")}`;
}

export function FileStatusBadge({
  code,
  label,
}: {
  readonly code: LocalGitDiffFileStatusCode;
  readonly label: string;
}) {
  return (
    <>
      <span className="dokod-git-status-pill" data-kind={code} aria-hidden="true">
        {code}
      </span>
      <span className="sr-only">{label}</span>
    </>
  );
}

/** File list pane of the local branch Diff drawer, as a flat list or a directory tree. */
export function LocalGitFileList({
  visibleFiles,
  visibleTreeNodes,
  viewMode,
  filterQuery,
  activeFile,
  loadedFileStats,
  effectiveCollapsedDirs,
  truncated,
  fileRowRefs,
  selectFile,
  handleFileKeyDown,
  toggleDirectory,
}: {
  readonly visibleFiles: readonly LocalGitFileEntry[];
  readonly visibleTreeNodes: readonly LocalGitFileNode[];
  readonly viewMode: FileListViewMode;
  readonly filterQuery: string;
  readonly activeFile: LocalGitFileEntry | null;
  readonly loadedFileStats: ReadonlyMap<
    string,
    { readonly additions: number; readonly deletions: number }
  >;
  readonly effectiveCollapsedDirs: ReadonlySet<string>;
  readonly truncated: boolean;
  /** The drawer's one registry of row elements; scrolling and focus read it. */
  readonly fileRowRefs: RefObject<Map<string, HTMLButtonElement>>;
  readonly selectFile: (absPath: string) => void;
  readonly handleFileKeyDown: (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    absPath: string,
  ) => void;
  readonly toggleDirectory: (dirPath: string) => void;
}) {
  const { t } = useDokodI18n();

  const renderTreeBranch = (branch: readonly LocalGitFileNode[], depth: number): ReactNode => {
    const rowStyle: CustomStyle = { "--git-tree-depth": Math.min(depth, 5) };
    return (
      <ul className="dokod-git-tree-list">
        {branch.map((node) => {
          if (node.kind === "directory") {
            const expanded = !effectiveCollapsedDirs.has(node.path);
            const DirIcon = expanded ? FolderOpenLinedIcon : FolderIcon;
            return (
              <li key={`dir:${node.path}`}>
                <OverflowTooltip
                  label={node.path}
                  targetSelector=".dokod-git-dir-name"
                  contentClassName="rounded-[var(--radius-card)]"
                >
                  <button
                    type="button"
                    className="dokod-git-dir-row"
                    style={rowStyle}
                    aria-expanded={expanded}
                    onClick={() => toggleDirectory(node.path)}
                  >
                    <ChevronDownIcon aria-hidden size={12} className="dokod-git-dir-chevron" />
                    <DirIcon aria-hidden size={13.5} className="dokod-git-dir-icon" />
                    <span className="dokod-git-dir-name">{node.label}</span>
                  </button>
                </OverflowTooltip>
                {expanded ? renderTreeBranch(node.children, depth + 1) : null}
              </li>
            );
          }

          const { file } = node;
          const selected = activeFile?.absolutePath === file.absolutePath;
          const statusCode = localGitChangeStatusCode(file.change);
          const stats = loadedFileStats.get(file.absolutePath);
          const tooltip = file.previousRelativePath
            ? `${file.previousRelativePath} → ${file.relativePath}`
            : file.relativePath;

          return (
            <li key={file.absolutePath}>
              <OverflowTooltip
                label={tooltip}
                targetSelector=".dokod-git-file-name"
                alwaysShow={Boolean(file.previousRelativePath)}
                contentClassName="rounded-[var(--radius-card)]"
              >
                <button
                  ref={(el) => {
                    if (el) fileRowRefs.current.set(file.absolutePath, el);
                    else fileRowRefs.current.delete(file.absolutePath);
                  }}
                  type="button"
                  className="dokod-git-file-row dokod-git-file-row--tree"
                  style={rowStyle}
                  data-selected={selected || undefined}
                  aria-current={selected ? "true" : undefined}
                  onClick={() => selectFile(file.absolutePath)}
                  onKeyDown={(event) => handleFileKeyDown(event, file.absolutePath)}
                >
                  <FileStatusBadge
                    code={statusCode}
                    label={t(`assistant.localGitDiff.fileStatus.${statusCode}`)}
                  />
                  <span className="dokod-git-file-name">{node.label}</span>
                  {stats ? (
                    <span className="dokod-git-file-delta">
                      {stats.additions > 0 ? (
                        <span className="dokod-git-stat-add">+{stats.additions}</span>
                      ) : null}
                      {stats.deletions > 0 ? (
                        <span className="dokod-git-stat-del">-{stats.deletions}</span>
                      ) : null}
                    </span>
                  ) : null}
                </button>
              </OverflowTooltip>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <aside
      className="dokod-git-files-pane"
      aria-label={t("assistant.localGitDiff.fileListLabel")}
    >
      {visibleFiles.length === 0 ? (
        <p className="dokod-git-filter-empty" role="status">
          {t("assistant.localGitDiff.filterEmpty", { query: filterQuery.trim() })}
        </p>
      ) : viewMode === "flat" ? (
        <ul className="dokod-git-flat-list">
          {visibleFiles.map((file) => {
            const selected = activeFile?.absolutePath === file.absolutePath;
            const statusCode = localGitChangeStatusCode(file.change);
            const { directory, fileName } = splitRelativeFilePath(file.relativePath);
            const stats = loadedFileStats.get(file.absolutePath);
            const tooltip = file.previousRelativePath
              ? `${file.previousRelativePath} → ${file.relativePath}`
              : file.relativePath;
            const compactDir = directory ? compactDirectoryPath(directory) : "";

            return (
              <li key={file.absolutePath}>
                <OverflowTooltip
                  label={tooltip}
                  targetSelector=".dokod-git-file-name, .dokod-git-file-dir"
                  alwaysShow={Boolean(file.previousRelativePath) || (Boolean(directory) && compactDir !== directory)}
                  contentClassName="rounded-[var(--radius-card)]"
                >
                  <button
                    ref={(el) => {
                      if (el) fileRowRefs.current.set(file.absolutePath, el);
                      else fileRowRefs.current.delete(file.absolutePath);
                    }}
                    type="button"
                    className="dokod-git-file-row dokod-git-file-row--flat"
                    data-selected={selected || undefined}
                    aria-current={selected ? "true" : undefined}
                    onClick={() => selectFile(file.absolutePath)}
                    onKeyDown={(event) => handleFileKeyDown(event, file.absolutePath)}
                  >
                    <FileStatusBadge
                      code={statusCode}
                      label={t(`assistant.localGitDiff.fileStatus.${statusCode}`)}
                    />
                    <span className="dokod-git-file-meta">
                      <span className="dokod-git-file-name">{fileName}</span>
                      {compactDir ? (
                        <span className="dokod-git-file-dir">{compactDir}</span>
                      ) : null}
                    </span>
                    {stats ? (
                      <span className="dokod-git-file-delta">
                        {stats.additions > 0 ? (
                          <span className="dokod-git-stat-add">+{stats.additions}</span>
                        ) : null}
                        {stats.deletions > 0 ? (
                          <span className="dokod-git-stat-del">-{stats.deletions}</span>
                        ) : null}
                      </span>
                    ) : null}
                  </button>
                </OverflowTooltip>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="dokod-git-tree-wrap">
          {renderTreeBranch(visibleTreeNodes, 0)}
        </div>
      )}
      {truncated ? (
        <p className="dokod-git-list-truncated">
          {t("assistant.localGitDiff.listTruncated")}
        </p>
      ) : null}
    </aside>
  );
}
