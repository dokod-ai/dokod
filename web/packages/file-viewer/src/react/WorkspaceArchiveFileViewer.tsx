import { Button } from "@dokod/ui-system/components/button";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import type { FileViewerProps } from "@file-viewer/react";
import type { JSZipObject } from "jszip";
import { FileLinedIcon, FolderIcon } from "./viewer-icons.tsx";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { downloadFileBytes } from "./downloadFileBytes.ts";
import { shouldStartArchiveSelection } from "./workspaceArchiveSelection.ts";
import type { WorkspaceFileViewerVariant } from "./workspaceFileViewerHostOptions.ts";

const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 2_000;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const loadArchiveWithJsZip = async (bytes: ArrayBuffer) => {
  const { default: JSZip } = await import("jszip");
  return JSZip.loadAsync(bytes);
};

export interface WorkspaceFileViewerArchiveLabels {
  readonly empty: string;
  readonly error: string;
  readonly loading: string;
  readonly selectFile: string;
  readonly tooLarge: string;
}

const DEFAULT_ARCHIVE_LABELS: WorkspaceFileViewerArchiveLabels = {
  empty: "This archive is empty.",
  error: "This archive could not be previewed.",
  loading: "Loading archive",
  selectFile: "Select a file to preview",
  tooLarge: "This archive or file is too large to preview safely.",
};

type ArchiveEntry = {
  readonly depth: number;
  readonly file: JSZipObject;
  readonly name: string;
  readonly path: string;
};

export function WorkspaceArchiveFileViewer({
  buffer,
  className,
  fallback,
  fileName,
  labels = DEFAULT_ARCHIVE_LABELS,
  loadingFallback,
  onStateChange,
  loadArchive = loadArchiveWithJsZip,
  renderChild,
  url,
  variant,
}: {
  readonly buffer?: ArrayBuffer;
  readonly className?: string;
  readonly fallback?: ReactNode;
  readonly fileName: string;
  readonly labels?: WorkspaceFileViewerArchiveLabels;
  readonly loadingFallback?: ReactNode;
  readonly onStateChange?: FileViewerProps["onStateChange"];
  readonly loadArchive?: (
    bytes: ArrayBuffer,
  ) => Promise<{ readonly files: Record<string, JSZipObject> }>;
  readonly renderChild: (input: {
    readonly buffer: ArrayBuffer;
    readonly fileName: string;
  }) => ReactNode;
  readonly url?: string;
  readonly variant?: WorkspaceFileViewerVariant;
}): ReactNode {
  const [entries, setEntries] = useState<readonly ArchiveEntry[] | null>(null);
  const [error, setError] = useState<"failed" | "too-large" | null>(null);
  const observer = useRef(onStateChange);
  observer.current = onStateChange;
  useEffect(() => {
    observer.current?.({
      loading: entries === null && !error,
      ready: entries !== null && !error,
      error: error
        ? error === "too-large"
          ? new RangeError(labels.tooLarge)
          : new Error(labels.error)
        : null,
      lastEvent: null,
      lifecycle: null,
      availability: null,
      search: null,
      zoom: null,
      location: null,
    });
  }, [entries, error, labels.error, labels.tooLarge]);
  const [selectionRequest, setSelectionRequest] = useState<{
    readonly id: number;
    readonly path: string;
  } | null>(null);
  const [selectedBuffer, setSelectedBuffer] = useState<ArrayBuffer | null>(
    null,
  );
  const [selectionError, setSelectionError] = useState<
    "failed" | "too-large" | null
  >(null);
  const [selectionLoading, setSelectionLoading] = useState(false);
  const selectionLockRef = useRef(false);
  const selectionRequestIdRef = useRef(0);
  const selectedPath = selectionRequest?.path ?? null;
  const selectedEntry = useMemo(
    () => entries?.find((entry) => entry.path === selectedPath) ?? null,
    [entries, selectedPath],
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setEntries(null);
    setError(null);
    setSelectionRequest(null);
    setSelectedBuffer(null);
    setSelectionError(null);
    setSelectionLoading(false);
    selectionLockRef.current = false;
    selectionRequestIdRef.current = 0;
    void loadArchiveBytes(buffer, url, controller.signal)
      .then(async (bytes) => {
        if (bytes.byteLength > MAX_ARCHIVE_BYTES) throw new ArchiveTooLarge();
        const zip = await loadArchive(bytes);
        const nextEntries = Object.values(zip.files)
          .filter((entry) => !isHiddenArchiveEntry(entry.name))
          .map(toArchiveEntry)
          .sort(compareArchiveEntries);
        if (nextEntries.length > MAX_ARCHIVE_ENTRIES) {
          throw new ArchiveTooLarge();
        }
        if (active) setEntries(nextEntries);
      })
      .catch((reason: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError(reason instanceof RangeError ? "too-large" : "failed");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [buffer, fileName, loadArchive, url]);

  useEffect(() => {
    setSelectedBuffer(null);
    setSelectionError(null);
    if (!selectedEntry || selectedEntry.file.dir) {
      setSelectionLoading(false);
      selectionLockRef.current = false;
      return;
    }
    setSelectionLoading(true);
    if (resolveDeclaredEntrySize(selectedEntry.file) > MAX_ENTRY_BYTES) {
      setSelectionError("too-large");
      setSelectionLoading(false);
      selectionLockRef.current = false;
      return;
    }
    let active = true;
    void selectedEntry.file
      .async("uint8array")
      .then((bytes) => {
        if (bytes.byteLength > MAX_ENTRY_BYTES) throw new ArchiveTooLarge();
        if (active) {
          setSelectedBuffer(Uint8Array.from(bytes).buffer);
          setSelectionLoading(false);
          selectionLockRef.current = false;
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setSelectionError(
            reason instanceof ArchiveTooLarge ? "too-large" : "failed",
          );
          setSelectionLoading(false);
          selectionLockRef.current = false;
        }
      });
    return () => {
      active = false;
    };
  }, [selectedEntry, selectionRequest?.id]);

  const handleEntrySelect = useCallback(
    (path: string): void => {
      if (
        !shouldStartArchiveSelection({
          failed: selectionError !== null,
          loaded: selectedBuffer !== null,
          loading: selectionLockRef.current,
          nextPath: path,
          selectedPath,
        })
      ) {
        return;
      }
      selectionLockRef.current = true;
      setSelectionLoading(true);
      selectionRequestIdRef.current += 1;
      setSelectionRequest({ id: selectionRequestIdRef.current, path });
    },
    [selectedBuffer, selectedPath, selectionError],
  );

  if (error) {
    return (
      fallback ?? (
        <ArchiveMessage>
          {error === "too-large" ? labels.tooLarge : labels.error}
        </ArchiveMessage>
      )
    );
  }
  if (!entries)
    return loadingFallback ?? <ArchiveMessage>{labels.loading}</ArchiveMessage>;
  if (entries.length === 0)
    return <ArchiveMessage>{labels.empty}</ArchiveMessage>;
  if (variant === "card") {
    return (
      <div className={className} data-workspace-archive-viewer="card">
        <ArchiveFileList entries={entries} selectedPath={null} />
      </div>
    );
  }
  return (
    <div
      className={`@container size-full min-h-0 bg-[var(--file-viewer-surface,var(--background-fronted))] ${className ?? ""}`}
      data-workspace-archive-viewer="true"
    >
      <div className="grid size-full min-h-0 grid-rows-[minmax(0,2fr)_minmax(0,3fr)] @xl:grid-cols-[240px_minmax(0,1fr)] @xl:grid-rows-1">
      <div className="min-h-0 overflow-y-auto border-b border-[var(--border-1)] p-2 @xl:border-r @xl:border-b-0">
        <ArchiveFileList
          entries={entries}
          interactive={!selectionLoading}
          onEntrySelect={handleEntrySelect}
          selectedPath={selectedPath}
        />
      </div>
      <div className="min-h-0 min-w-0 overflow-hidden">
        {!selectedEntry ? (
          <ArchiveMessage>{labels.selectFile}</ArchiveMessage>
        ) : selectionError ? (
          <ArchiveMessage>
            {selectionError === "too-large" ? labels.tooLarge : labels.error}
          </ArchiveMessage>
        ) : !selectedBuffer ? (
          (loadingFallback ?? <ArchiveMessage>{labels.loading}</ArchiveMessage>)
        ) : (
          renderChild({ buffer: selectedBuffer, fileName: selectedEntry.path })
        )}
      </div>
      </div>
    </div>
  );
}

function ArchiveFileList({
  entries,
  interactive = false,
  onEntrySelect,
  selectedPath,
}: {
  readonly entries: readonly ArchiveEntry[];
  readonly interactive?: boolean;
  readonly onEntrySelect?: (path: string) => void;
  readonly selectedPath: string | null;
}): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-1" role="tree">
      {entries.map((entry) => (
        <OverflowTooltip
          key={entry.path}
          label={entry.path}
          side="right"
          targetSelector=".truncate"
          alwaysShow={entry.path !== entry.name}
        >
          <Button
            variant="ghost"
            aria-selected={entry.path === selectedPath}
            className="flex h-8 min-w-0 items-center gap-2 rounded-[var(--radius-row)] pr-2 text-left type-small text-[var(--text-primary)] hover:bg-[var(--transparency-hover)] aria-selected:bg-[var(--transparency-active)] disabled:cursor-default"
            disabled={entry.file.dir || !interactive}
            onClick={() => onEntrySelect?.(entry.path)}
            role="treeitem"
            style={{ paddingLeft: `${8 + entry.depth * 16}px` }}
            type="button"
          >
            <ArchiveEntryIcon directory={entry.file.dir} />
            <span className="min-w-0 truncate">{entry.name}</span>
          </Button>
        </OverflowTooltip>
      ))}
    </div>
  );
}

function ArchiveEntryIcon({ directory }: { readonly directory: boolean }) {
  const Icon = directory ? FolderIcon : FileLinedIcon;
  return (
    <Icon
      aria-hidden="true"
      className="size-4 shrink-0 text-[var(--text-secondary)]"
    />
  );
}

function ArchiveMessage({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex size-full items-center justify-center px-6 type-body text-[var(--text-secondary)]">
      {children}
    </div>
  );
}

function toArchiveEntry(file: JSZipObject): ArchiveEntry {
  const path = file.name.replace(/\/$/u, "");
  const parts = path.split("/");
  return {
    depth: Math.max(0, parts.length - 1),
    file,
    name: parts.at(-1) || path,
    path: file.name,
  };
}

function compareArchiveEntries(
  left: ArchiveEntry,
  right: ArchiveEntry,
): number {
  const leftParent = left.path.slice(0, left.path.lastIndexOf("/") + 1);
  const rightParent = right.path.slice(0, right.path.lastIndexOf("/") + 1);
  if (leftParent === rightParent && left.file.dir !== right.file.dir) {
    return left.file.dir ? -1 : 1;
  }
  return left.path.localeCompare(right.path, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function isHiddenArchiveEntry(path: string): boolean {
  return (
    path === "__MACOSX/" ||
    path.startsWith("__MACOSX/") ||
    /(^|\/)\.DS_Store$/u.test(path)
  );
}

async function loadArchiveBytes(
  buffer: ArrayBuffer | undefined,
  url: string | undefined,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  if (buffer) {
    if (buffer.byteLength > MAX_ARCHIVE_BYTES) throw new ArchiveTooLarge();
    return buffer;
  }
  if (!url) throw new Error("Archive source is missing");
  return downloadFileBytes(url, signal, { maxBytes: MAX_ARCHIVE_BYTES });
}

function resolveDeclaredEntrySize(file: JSZipObject): number {
  const internal = file as JSZipObject & {
    readonly _data?: { readonly uncompressedSize?: number };
  };
  return internal._data?.uncompressedSize ?? 0;
}

class ArchiveTooLarge extends RangeError {}
