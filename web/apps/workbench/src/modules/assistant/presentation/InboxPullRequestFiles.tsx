import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import type { InboxPullRequestFile } from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { codeLanguage, highlightCode, type CodeLine } from "@dokod/ui-system/components/highlighted-code";
import {
  ChevronDownIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  FileIcon,
  FolderIcon,
  OpenLinkLinedIcon,
  WrapTextIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import type { QuoteOriginLocate } from "../../../shared/chat/MarkdownPullRequestContext";
import { findTextRangeInContainer } from "../../../shared/chat/previewOrigin";
import { paintHighlightLayer } from "../../../shared/paintMatches";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { IPullRequestViewerService } from "../contract";
import {
  parsePullRequestPatch,
  pullRequestFileTree,
  snapRangeToCodePointBoundaries,
  type DiffInlineRange,
  type PullRequestFileNode,
} from "../domain/pull-request-files";
import type { InboxPullRequestDiffStat } from "./inboxCard";
import { PullRequestDiffStat } from "./inboxOrigin";
import { parsePullRequestLocateLocation } from "./pullRequestQuoteSelection";

type CustomStyle = CSSProperties & Record<`--${string}`, string | number>;

const copy = "assistant.inbox.pullRequestDetail";
const noFiles: readonly InboxPullRequestFile[] = [];

function renderHighlightedSegments(
  text: string,
  tokens: CodeLine | undefined,
  highlights: readonly DiffInlineRange[] | undefined,
  kind: "added" | "removed" | "context",
): ReactNode {
  if (!highlights || highlights.length === 0 || (kind !== "added" && kind !== "removed")) {
    if (!tokens?.length) return text;
    return tokens.map(({ content, light, dark }, tokenIndex) => {
      const style: CustomStyle = { "--dokod-code-token-light": light, "--dokod-code-token-dark": dark };
      return <span key={tokenIndex} className="dokod-code__token" style={style}>{content}</span>;
    });
  }

  const safeHighlights = highlights.map((range) =>
    snapRangeToCodePointBoundaries(text, range.start, range.end),
  );

  if (!tokens?.length) {
    const pieces: ReactNode[] = [];
    let cursor = 0;
    safeHighlights.forEach((range, rangeIndex) => {
      const start = Math.max(cursor, range.start);
      const end = Math.max(start, range.end);
      if (start > cursor) {
        pieces.push(<Fragment key={`t-${rangeIndex}`}>{text.slice(cursor, start)}</Fragment>);
      }
      if (end > start) {
        pieces.push(
          <mark key={`m-${rangeIndex}`} className="dokod-inbox-pr-diff-inline" data-kind={kind}>
            {text.slice(start, end)}
          </mark>,
        );
      }
      cursor = end;
    });
    if (cursor < text.length) {
      pieces.push(<Fragment key="t-tail">{text.slice(cursor)}</Fragment>);
    }
    return pieces;
  }

  const pieces: ReactNode[] = [];
  let tokenStart = 0;
  let rangeIndex = 0;
  let keySeq = 0;
  let activeRangeIndex: number | null = null;
  let activeMarkChildren: ReactNode[] = [];

  const flushMark = () => {
    if (activeRangeIndex === null || activeMarkChildren.length === 0) return;
    pieces.push(
      <mark key={keySeq++} className="dokod-inbox-pr-diff-inline" data-kind={kind}>
        {activeMarkChildren}
      </mark>,
    );
    activeRangeIndex = null;
    activeMarkChildren = [];
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const { content, light, dark } = tokens[i]!;
    const tokenEnd = tokenStart + content.length;
    const style: CustomStyle = { "--dokod-code-token-light": light, "--dokod-code-token-dark": dark };

    while (rangeIndex < safeHighlights.length && safeHighlights[rangeIndex]!.end <= tokenStart) {
      rangeIndex += 1;
    }

    let cursor = tokenStart;
    let scan = rangeIndex;
    while (scan < safeHighlights.length && safeHighlights[scan]!.start < tokenEnd) {
      const range = safeHighlights[scan]!;
      const overlapStart = Math.max(cursor, range.start);
      const overlapEnd = Math.min(tokenEnd, range.end);
      if (overlapStart > cursor) {
        flushMark();
        pieces.push(
          <span key={keySeq++} className="dokod-code__token" style={style}>
            {content.slice(cursor - tokenStart, overlapStart - tokenStart)}
          </span>,
        );
      }
      if (overlapEnd > overlapStart) {
        if (activeRangeIndex !== scan) {
          flushMark();
          activeRangeIndex = scan;
        }
        activeMarkChildren.push(
          <span key={keySeq++} className="dokod-code__token" style={style}>
            {content.slice(overlapStart - tokenStart, overlapEnd - tokenStart)}
          </span>,
        );
      }
      cursor = overlapEnd;
      if (range.end <= tokenEnd) {
        flushMark();
        scan += 1;
      } else {
        break;
      }
    }

    if (cursor < tokenEnd) {
      flushMark();
      pieces.push(
        <span key={keySeq++} className="dokod-code__token" style={style}>
          {content.slice(cursor - tokenStart)}
        </span>,
      );
    }

    tokenStart = tokenEnd;
  }

  flushMark();
  return pieces;
}

export function UnifiedDiff({
  path,
  patch,
  variant = "boxed",
  wrapped = false,
}: {
  readonly path: string;
  readonly patch: string;
  readonly variant?: "boxed" | "flush";
  readonly wrapped?: boolean;
}) {
  const { t } = useDokodI18n();
  const lines = useMemo(() => parsePullRequestPatch(patch), [patch]);
  const lineNumberDigits = useMemo(() => {
    let maxLine = 0;
    for (const line of lines) {
      if ("oldLine" in line && line.oldLine > maxLine) maxLine = line.oldLine;
      if ("newLine" in line && line.newLine > maxLine) maxLine = line.newLine;
    }
    return Math.max(3, String(maxLine).length);
  }, [lines]);
  const diffStyle = useMemo<CustomStyle>(
    () => ({ "--diff-ln-digits": lineNumberDigits }),
    [lineNumberDigits],
  );
  const language = codeLanguage(path.split("/").at(-1)?.split(".").at(-1));
  const [highlight, setHighlight] = useState<{ readonly patch: string; readonly lines: readonly CodeLine[] }>();
  useEffect(() => {
    if (!language) return;
    const controller = new AbortController();
    const source = lines.map(line => line.kind === "hunk" || line.kind === "note" ? "" : line.text).join("\n");
    void highlightCode(source, language, { signal: controller.signal }).then(tokens => {
      if (tokens && !controller.signal.aborted) setHighlight({ patch, lines: tokens });
    });
    return () => controller.abort();
  }, [language, lines, patch]);

  return (
    <div
      className="dokod-inbox-pr-unified-diff"
      data-variant={variant}
      data-diff-wrapped={wrapped ? "true" : undefined}
      data-diff-file-path={path}
      style={diffStyle}
      role="region"
      tabIndex={0}
      aria-label={t(`${copy}.fileDiffLabel`, { path })}
      dir="ltr"
    >
      <code className="dokod-code" data-pr-quote-row="true">
        {lines.map((line, index) => {
          if (line.kind === "hunk") {
            return (
              <span
                key={index}
                className="dokod-inbox-pr-diff-meta"
                data-kind="hunk"
                data-first={index === 0 || undefined}
                data-agent-annotation-exclude="true"
              >
                <span className="dokod-inbox-pr-diff-hunk-range">{line.header}</span>
                {line.context ? (
                  <span className="dokod-inbox-pr-diff-hunk-context">{line.context}</span>
                ) : null}
              </span>
            );
          }
          if (line.kind === "note") {
            return (
              <span
                key={index}
                className="dokod-inbox-pr-diff-meta"
                data-kind="note"
                data-agent-annotation-exclude="true"
              >
                {line.text}
              </span>
            );
          }
          const tokens = highlight?.patch === patch ? highlight.lines[index] : undefined;
          const marker = line.kind === "added" ? "+" : line.kind === "removed" ? "-" : "";
          const highlights = line.kind === "added" || line.kind === "removed" ? line.highlights : undefined;
          return (
            <span
              key={index}
              className="dokod-inbox-pr-diff-line"
              data-kind={line.kind}
              data-diff-old-line={"oldLine" in line ? String(line.oldLine) : undefined}
              data-diff-new-line={"newLine" in line ? String(line.newLine) : undefined}
            >
              <span
                className="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--old"
                data-agent-annotation-exclude="true"
              >
                {"oldLine" in line ? line.oldLine : ""}
              </span>
              <span
                className="dokod-inbox-pr-diff-line-number dokod-inbox-pr-diff-line-number--new"
                data-agent-annotation-exclude="true"
              >
                {"newLine" in line ? line.newLine : ""}
              </span>
              <span
                className="dokod-inbox-pr-diff-marker"
                data-agent-annotation-exclude="true"
              >
                {marker}
              </span>
              <span className="dokod-inbox-pr-diff-code">
                {renderHighlightedSegments(line.text, tokens, highlights, line.kind)}
              </span>
            </span>
          );
        })}
      </code>
    </div>
  );
}

function FileDiff({
  file,
  url,
  wrapped = false,
}: {
  readonly file: InboxPullRequestFile;
  readonly url?: string;
  readonly wrapped?: boolean;
}) {
  const { t } = useDokodI18n();
  if (file.patch && !file.patchTruncated && !file.binaryOrOmitted) {
    return <UnifiedDiff path={file.path} patch={file.patch} wrapped={wrapped} />;
  }
  return (
    <p className="dokod-inbox-pr-file-note">
      <span>{t(`${copy}.${file.patchTruncated ? "diffTruncated" : file.binaryOrOmitted ? "diffBinaryOrOmitted" : "diffUnavailable"}`)}</span>
      {url ? <a className="dokod-inbox-inline-link" href={url} target="_blank" rel="noreferrer">
        {t(`${copy}.viewOnGitHub`)} <OpenLinkLinedIcon aria-hidden size={11} />
      </a> : null}
    </p>
  );
}

function fileStatus(status: string): "A" | "M" | "D" | "R" {
  switch (status) {
    case "added":
    case "copied": return "A";
    case "removed": return "D";
    case "renamed": return "R";
    default: return "M";
  }
}

export function PullRequestFileTree({
  nodes,
  expandedFiles,
  collapsedDirs,
  onToggleFile,
  onToggleDirectory,
  url,
  wrapped = false,
}: {
  readonly nodes: readonly PullRequestFileNode[];
  readonly expandedFiles: ReadonlySet<string>;
  readonly collapsedDirs: ReadonlySet<string>;
  readonly onToggleFile: (path: string) => void;
  readonly onToggleDirectory: (path: string) => void;
  readonly url?: string;
  readonly wrapped?: boolean;
}) {
  const { t } = useDokodI18n();
  // Closing a file whose name was stuck to the top would leave the list somewhere below it.
  const closedRowRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    closedRowRef.current?.scrollIntoView({ block: "nearest" });
    closedRowRef.current = null;
  });

  function renderTree(branch: readonly PullRequestFileNode[], depth: number) {
    const rowStyle: CustomStyle = { "--pr-file-depth": Math.min(depth, 4) };
    return (
      <ul className="dokod-inbox-pr-file-tree">
        {branch.map(node => {
          const { path, label } = node;
          const file = node.kind === "file" ? node.file : undefined;
          const expanded = file ? expandedFiles.has(path) : !collapsedDirs.has(path);
          const Icon = file ? FileIcon : FolderIcon;
          const status = file ? fileStatus(file.status) : "";
          return (
            <li key={path}>
              <OverflowTooltip
                label={file?.previousPath ? `${file.previousPath} → ${path}` : path}
                targetSelector=".dokod-inbox-pr-file-name"
                alwaysShow={Boolean(file?.previousPath)}
                contentClassName="rounded-[var(--radius-card)]"
              >
                <button
                  type="button"
                  className="dokod-inbox-pr-file-row"
                  style={rowStyle}
                  aria-expanded={expanded}
                  onClick={(event) => {
                    if (node.kind === "directory") {
                      onToggleDirectory(path);
                      return;
                    }
                    if (expanded) closedRowRef.current = event.currentTarget;
                    onToggleFile(path);
                  }}
                >
                  <ChevronDownIcon aria-hidden size={12} className="dokod-inbox-pr-file-chevron" />
                  <Icon aria-hidden size={14} className="dokod-inbox-pr-file-icon" />
                  <span className="dokod-inbox-pr-file-name">{label}</span>
                  {file && (
                    <>
                      <span className="dokod-inbox-pr-file-status" data-kind={status} aria-hidden="true">{status}</span>
                      <span className="sr-only">{t(`${copy}.fileStatus.${status}`)}</span>
                      <PullRequestDiffStat diff={file} />
                    </>
                  )}
                </button>
              </OverflowTooltip>
              {expanded && (node.kind === "directory" ? renderTree(node.children, depth + 1) : <FileDiff file={node.file} url={url} wrapped={wrapped} />)}
            </li>
          );
        })}
      </ul>
    );
  }

  return renderTree(nodes, 0);
}

function stripDiffMarkers(text: string): string {
  return text
    .split(/\r?\n/u)
    .filter((line) => line !== "...")
    .map((line) => (/^[+-]/u.test(line) ? line.slice(1) : line))
    .join("\n")
    .trim();
}

function ancestorDirectoryPaths(filePath: string): string[] {
  const parts = filePath.split("/").filter(Boolean);
  const dirs: string[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    dirs.push(parts.slice(0, i).join("/"));
  }
  return dirs;
}

/** How the user left the files of one commit, for when they come back from another tab. */
export interface PullRequestFilesView {
  readonly headSha: string;
  readonly expandedFiles: ReadonlySet<string>;
  readonly collapsedDirs: ReadonlySet<string>;
  readonly wrapped: boolean;
  readonly scrollTop: number;
}

export function InboxPullRequestFiles({
  viewRef,
  requestKey,
  headSha,
  totalFiles,
  diffSummary,
  url,
  notices,
  wrapScrollContent,
  locate,
  locateRevision,
  onLocateConsumed,
}: {
  /** Outlives this component, which goes away with its tab. */
  readonly viewRef?: RefObject<PullRequestFilesView | null>;
  readonly requestKey: string;
  readonly headSha: string;
  readonly totalFiles?: number;
  readonly diffSummary?: InboxPullRequestDiffStat;
  readonly url?: string;
  readonly notices?: ReactNode;
  readonly wrapScrollContent?: (content: ReactNode) => ReactNode;
  readonly locate?: QuoteOriginLocate;
  readonly locateRevision?: number;
  readonly onLocateConsumed?: (revision: number) => void;
}) {
  const pullRequestViewer = useService(IPullRequestViewerService);
  const { t } = useDokodI18n();
  const key = `${requestKey}:${headSha}`;
  const { files: pullRequestFiles } = useSnapshot(pullRequestViewer.store);
  const result = pullRequestFiles[key];
  const files = result?.files ?? noFiles;
  const nodes = useMemo(() => pullRequestFileTree(files), [files]);
  const [left] = useState(() => (viewRef?.current?.headSha === headSha ? viewRef.current : null));
  const [expandedFiles, setExpandedFiles] = useState<ReadonlySet<string>>(() => left?.expandedFiles ?? new Set());
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => left?.collapsedDirs ?? new Set());
  const [wrapped, setWrapped] = useState(left?.wrapped ?? false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollTopRef = useRef(left?.scrollTop ?? 0);
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollTopRef.current;
  }, []);
  useLayoutEffect(
    () => () => {
      if (viewRef) viewRef.current = { headSha, expandedFiles, collapsedDirs, wrapped, scrollTop: scrollTopRef.current };
    },
    [collapsedDirs, expandedFiles, headSha, viewRef, wrapped],
  );
  const sectionRef = useRef<HTMLElement | null>(null);
  const expandedLocateRevRef = useRef<number | null>(null);
  const landedLocateRevRef = useRef<number | null>(null);
  const onLocateConsumedRef = useRef(onLocateConsumed);
  onLocateConsumedRef.current = onLocateConsumed;
  const autoPageLocateRef = useRef<{ revision: number; fetched: number }>({ revision: 0, fetched: 0 });

  useEffect(() => {
    void pullRequestViewer.loadPullRequestFiles(requestKey, headSha, "open");
  }, [headSha, pullRequestViewer, requestKey]);

  const parsedLocate = useMemo(
    () => parsePullRequestLocateLocation(locate?.location),
    [locate?.location],
  );
  const locateTargetFile = useMemo(() => {
    if (!locate?.text || !locateRevision || files.length === 0) return null;
    if (parsedLocate?.filePath) {
      const exact = files.find((file) => file.path === parsedLocate.filePath);
      return exact?.path ?? null;
    }
    const cleanText = stripDiffMarkers(locate.text);
    const firstLine = cleanText
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line.length >= 4);
    if (!firstLine) return null;
    const matched = files.find((file) => file.patch?.includes(firstLine));
    return matched?.path ?? null;
  }, [files, locate?.text, locateRevision, parsedLocate?.filePath]);

  // Bounded on-demand pagination when locating an explicit file path on later pages.
  useEffect(() => {
    if (!locateRevision || !parsedLocate?.filePath || locateTargetFile) return;
    if (!result || result.status !== "ready" || result.nextPage === null) return;
    if (autoPageLocateRef.current.revision !== locateRevision) {
      autoPageLocateRef.current = { revision: locateRevision, fetched: 0 };
    }
    if (autoPageLocateRef.current.fetched >= 5) return;
    autoPageLocateRef.current.fetched += 1;
    void pullRequestViewer.loadPullRequestFiles(requestKey, headSha, "more");
  }, [headSha, locateRevision, locateTargetFile, parsedLocate?.filePath, pullRequestViewer, requestKey, result]);

  useEffect(() => {
    if (!locateRevision || !locateTargetFile) return;
    if (expandedLocateRevRef.current === locateRevision) return;
    expandedLocateRevRef.current = locateRevision;
    setExpandedFiles((current) => {
      if (current.has(locateTargetFile)) return current;
      const next = new Set(current);
      next.add(locateTargetFile);
      return next;
    });
    const ancestors = ancestorDirectoryPaths(locateTargetFile);
    if (ancestors.length > 0) {
      setCollapsedDirs((current) => {
        if (!ancestors.some((dir) => current.has(dir))) return current;
        const next = new Set(current);
        for (const dir of ancestors) next.delete(dir);
        return next;
      });
    }
  }, [locateRevision, locateTargetFile]);

  useEffect(() => {
    if (!locate?.text || !locateRevision || !locateTargetFile || !expandedFiles.has(locateTargetFile)) {
      return;
    }
    if (landedLocateRevRef.current === locateRevision) return;
    const container = sectionRef.current;
    if (!container) return;

    let releaseHighlight: (() => void) | null = null;
    let observer: MutationObserver | null = null;
    let timer = 0;
    let disposed = false;

    const cleanupHighlight = () => {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      observer = null;
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      releaseHighlight?.();
      releaseHighlight = null;
    };

    const resolveDiffLocate = (
      diffEl: HTMLElement,
    ): { readonly scrollTarget: Element | null; readonly ranges: Range[] } | null => {
      const cleanText = stripDiffMarkers(locate.text);
      const shaVerified = Boolean(
        parsedLocate?.headSha &&
        headSha &&
        headSha.toLowerCase().startsWith(parsedLocate.headSha.toLowerCase()),
      );
      const shaExplicitlyMismatched = Boolean(parsedLocate?.headSha && headSha && !shaVerified);
      const hasSpans =
        Boolean(parsedLocate) &&
        (parsedLocate!.oldSpans.length > 0 || parsedLocate!.newSpans.length > 0);

      if (!shaExplicitlyMismatched && hasSpans && parsedLocate) {
        const inSpans = (
          raw: string | undefined,
          spans: readonly { readonly start: number; readonly end: number }[],
        ): boolean => {
          if (!raw || spans.length === 0) return false;
          const num = Number(raw);
          return !Number.isNaN(num) && spans.some((span) => num >= span.start && num <= span.end);
        };
        const onlyOldSpans = parsedLocate.oldSpans.length > 0 && parsedLocate.newSpans.length === 0;
        const matchedRows = Array.from(
          diffEl.querySelectorAll<HTMLElement>(".dokod-inbox-pr-diff-line"),
        ).filter((rowEl) => {
          const kind = rowEl.dataset.kind ?? "context";
          if (onlyOldSpans) {
            return kind === "removed" && inSpans(rowEl.dataset.diffOldLine, parsedLocate.oldSpans);
          }
          if (kind === "removed") {
            return inSpans(rowEl.dataset.diffOldLine, parsedLocate.oldSpans);
          }
          return inSpans(rowEl.dataset.diffNewLine, parsedLocate.newSpans);
        });

        // When SHA was omitted (e.g. truncated long-path label), confirm the lines still match
        // the excerpt before trusting line numbers; otherwise fall through to file-wide text match.
        let rowsConfirmed = matchedRows.length > 0;
        if (rowsConfirmed && !shaVerified && cleanText) {
          const rowsNormalized = matchedRows
            .map((rowEl) => rowEl.querySelector<HTMLElement>(".dokod-inbox-pr-diff-code")?.textContent ?? rowEl.textContent ?? "")
            .join("\n")
            .replace(/\s+/gu, " ")
            .trim();
          const queryNormalized = cleanText.replace(/\s+/gu, " ").trim();
          const firstLine = cleanText
            .split(/\r?\n/u)
            .map((line) => line.replace(/\s+/gu, " ").trim())
            .find((line) => line.length >= 4);
          rowsConfirmed =
            (queryNormalized.length > 0 && rowsNormalized.includes(queryNormalized)) ||
            (Boolean(firstLine) && rowsNormalized.includes(firstLine!));
        }

        if (rowsConfirmed) {
          const firstRow = matchedRows[0]!;
          const isSingleLine = matchedRows.length === 1 && !/\r?\n/u.test(cleanText);
          if (isSingleLine && cleanText) {
            const codeEl = firstRow.querySelector<HTMLElement>(".dokod-inbox-pr-diff-code") ?? firstRow;
            const found = findTextRangeInContainer(codeEl, cleanText);
            if (found) {
              return { scrollTarget: firstRow, ranges: [found.range] };
            }
          }

          const ranges: Range[] = [];
          for (const rowEl of matchedRows) {
            const codeEl = rowEl.querySelector<HTMLElement>(".dokod-inbox-pr-diff-code") ?? rowEl;
            const range = document.createRange();
            range.selectNodeContents(codeEl);
            ranges.push(range);
          }
          return { scrollTarget: firstRow, ranges };
        }
      }

      const found = findTextRangeInContainer(diffEl, cleanText || locate.text);
      if (!found) return null;
      const scrollTarget =
        found.range.startContainer.nodeType === 1
          ? (found.range.startContainer as Element)
          : found.range.startContainer.parentElement;
      return { scrollTarget, ranges: [found.range] };
    };

    const frame = window.requestAnimationFrame(() => {
      if (disposed) return;
      const escapedPath =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(locateTargetFile)
          : locateTargetFile.replace(/["\\]/g, "\\$&");
      const diffEl = container.querySelector<HTMLElement>(
        `.dokod-inbox-pr-unified-diff[data-diff-file-path="${escapedPath}"]`,
      );
      if (!diffEl) return;

      const initial = resolveDiffLocate(diffEl);
      if (!initial || initial.ranges.length === 0) return;

      landedLocateRevRef.current = locateRevision;
      onLocateConsumedRef.current?.(locateRevision);
      initial.scrollTarget?.scrollIntoView({
        block: "center",
        behavior: prefersReducedMotion() ? "instant" : "smooth",
      });
      let activeRanges = initial.ranges;
      releaseHighlight = paintHighlightLayer([], activeRanges);

      // Async syntax highlighting replaces plain text nodes with token spans; rebuild
      // collapsed/detached ranges in place without scrolling a second time.
      if (typeof MutationObserver === "function") {
        observer = new MutationObserver(() => {
          if (disposed || !diffEl.isConnected) return;
          const broken = activeRanges.some(
            (range) => range.collapsed || !range.startContainer.isConnected || !range.endContainer.isConnected,
          );
          if (!broken) return;
          const refreshed = resolveDiffLocate(diffEl);
          if (!refreshed || refreshed.ranges.length === 0) return;
          releaseHighlight?.();
          activeRanges = refreshed.ranges;
          releaseHighlight = paintHighlightLayer([], activeRanges);
        });
        observer.observe(diffEl, { childList: true, subtree: true });
      }

      timer = window.setTimeout(cleanupHighlight, 2800);
    });

    return () => {
      window.cancelAnimationFrame(frame);
      cleanupHighlight();
    };
  }, [
    expandedFiles,
    headSha,
    locate,
    locateRevision,
    locateTargetFile,
    parsedLocate,
  ]);

  const loading = !result || result.status === "loading";
  const showLoadingNote = useDelayedLoading(loading, 120);
  const failed = result?.status === "error";

  const filePaths = useMemo(() => files.map(file => file.path), [files]);
  const allExpanded = filePaths.length > 0 && collapsedDirs.size === 0 && filePaths.every(path => expandedFiles.has(path));
  const displayCount = Math.max(totalFiles ?? 0, files.length);
  const displayDiff = useMemo<InboxPullRequestDiffStat | undefined>(() => {
    if (diffSummary) return diffSummary;
    if (files.length === 0) return undefined;
    let additions = 0;
    let deletions = 0;
    for (const file of files) {
      additions += file.additions;
      deletions += file.deletions;
    }
    return { additions, deletions, changedFiles: files.length };
  }, [diffSummary, files]);

  const toggleFile = (path: string) => {
    setExpandedFiles(current => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };

  const toggleDirectory = (path: string) => {
    setCollapsedDirs(current => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };

  const toggleAll = () => {
    if (allExpanded) {
      setExpandedFiles(new Set());
    } else {
      setCollapsedDirs(new Set());
      setExpandedFiles(new Set(filePaths));
    }
  };

  const scrollContent = (
    <div
      className="dokod-inbox-pr-files-content"
      data-pr-quote-root="true"
      data-pr-quote-row="true"
    >
      {notices}
      {nodes.length > 0 && (
        <PullRequestFileTree
          nodes={nodes}
          expandedFiles={expandedFiles}
          collapsedDirs={collapsedDirs}
          onToggleFile={toggleFile}
          onToggleDirectory={toggleDirectory}
          url={url}
          wrapped={wrapped}
        />
      )}
      {failed && !loading ? (
        <WorkbenchError
          className="my-2"
          live="status"
          title={t(`${copy}.filesError`)}
          onRetry={() => void pullRequestViewer.loadPullRequestFiles(requestKey, headSha, "more")}
        />
      ) : null}
      {(loading ? showLoadingNote : !failed && nodes.length === 0) ? (
        <p className="dokod-inbox-pr-detail-note" role="status">{t(`${copy}.${loading ? "filesLoading" : "noFiles"}`)}</p>
      ) : null}
      {result?.status === "ready" && result.nextPage !== null ? (
        <Button size="xs" variant="outline" className="dokod-inbox-pr-load-files" onClick={() => void pullRequestViewer.loadPullRequestFiles(requestKey, headSha, "more")}>
          {t(`${copy}.loadMoreFiles`)}
        </Button>
      ) : null}
    </div>
  );

  return (
    <section ref={sectionRef} className="dokod-inbox-pr-files" aria-busy={loading}>
      {files.length > 0 ? (
        <div className="dokod-inbox-pr-files-toolbar" data-agent-annotation-exclude="true">
          <div className="dokod-inbox-pr-files-summary">
            <span className="dokod-inbox-pr-files-count">
              <RollingText
                identityKey={requestKey}
                text={
                  displayCount > files.length
                    ? t(`${copy}.filesLoadedCount`, { loaded: files.length, total: displayCount })
                    : t("assistant.inbox.cards.pullRequest.filesChanged", { count: displayCount })
                }
              />
            </span>
            {displayDiff ? <PullRequestDiffStat diff={displayDiff} identityKey={requestKey} /> : null}
          </div>
          <div className="dokod-inbox-pr-files-actions">
            <QuickTooltip
              label={t(
                wrapped
                  ? "common.chat.markdown.unwrapCode"
                  : "common.chat.markdown.wrapCode",
              )}
            >
              <BareIconButton
                size="sm"
                className="dokod-inbox-pr-files-wrap-toggle"
                aria-label={t(
                  wrapped
                    ? "common.chat.markdown.unwrapCode"
                    : "common.chat.markdown.wrapCode",
                )}
                aria-pressed={wrapped}
                title=""
                onClick={() => setWrapped((current) => !current)}
              >
                <WrapTextIcon aria-hidden size={13} />
              </BareIconButton>
            </QuickTooltip>
            <QuickTooltip
              label={t(`${copy}.${allExpanded ? "collapseAllFiles" : "expandAllFiles"}`)}
            >
              <BareIconButton
                size="sm"
                className="dokod-inbox-pr-files-toggle"
                aria-label={t(`${copy}.${allExpanded ? "collapseAllFiles" : "expandAllFiles"}`)}
                title=""
                onClick={toggleAll}
              >
                {allExpanded ? (
                  <ChevronsDownUpIcon aria-hidden size={13} />
                ) : (
                  <ChevronsUpDownIcon aria-hidden size={13} />
                )}
              </BareIconButton>
            </QuickTooltip>
          </div>
        </div>
      ) : null}
      <div
        ref={scrollRef}
        className="dokod-inbox-pr-files-scroll"
        data-quote-selection-bounds="true"
        onScroll={(event) => {
          scrollTopRef.current = event.currentTarget.scrollTop;
        }}
      >
        {wrapScrollContent ? wrapScrollContent(scrollContent) : scrollContent}
      </div>
    </section>
  );
}
