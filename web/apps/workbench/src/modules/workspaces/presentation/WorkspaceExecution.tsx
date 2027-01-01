import { isCloudComputer } from "../../computer-directory/contract";
import { DriveSaveAction } from "../../drive/presentation";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { SurfaceErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import {
  CheckIcon,
  CopyIcon,
  FileIcon,
  FolderIcon,
  LinkIcon,
  PlayIcon,
  RetryLinedIcon,
  TerminalLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { preloadPlanUpgrade, requestPlanUpgrade, type PlanRefusal } from "../../../shared/planUpgrade";
import { useUpgradeOffered } from "../../../shared/useUpgradeOffered";
import { PaywallActions } from "../../account-credits/presentation/PaywallActions";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import type {
  WorkspaceFiles as WorkspaceFilesState,
  WorkspaceTerminal as WorkspaceTerminalState,
  Computer,
} from "../contract";
import {
  workspaceDefaultDirectory,
  workspaceIsRunning,
  workspaceRootFor,
  workspaceStatusLabel,
} from "../domain/workspace";

const { Component: WorkspaceTerminalView, preload: loadWorkspaceTerminalView } = preloadableLazy(() =>
  import("./WorkspaceTerminalView").then(({ WorkspaceTerminalView }) => ({ default: WorkspaceTerminalView })),
  "terminalEngine",
);

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

/**
 * Why the Workspace needs the user's start. A recorded starting/waking/creating
 * status is only a label: another request may have started it, and the user's
 * start stays available because that request may never finish.
 */
function startPrompt(workspace: Computer, t: DokodTranslateFn): string {
  if (workspace.status === "paused" || workspace.status === "pausing") {
    return t("workspaces.execution.startPromptPaused");
  }
  if (["starting", "waking", "creating"].includes(workspace.status)) {
    return t("workspaces.execution.startPromptTransitioning", {
      status: workspaceStatusLabel(workspace.status),
    });
  }
  // The list said running, but the read found it stopped since.
  if (workspaceIsRunning(workspace.status)) return t("workspaces.execution.startPromptStopped");
  return t("workspaces.execution.startPromptNotStarted");
}

function buildBreadcrumbs(
  root: string,
  currentPath: string,
): { label: string; path: string }[] {
  const normalizedRoot = root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root;
  const normalizedPath =
    currentPath.length > 1 && currentPath.endsWith("/")
      ? currentPath.slice(0, -1)
      : currentPath;
  const prefix = normalizedRoot === "/" ? "/" : `${normalizedRoot}/`;
  if (normalizedPath === normalizedRoot || !normalizedPath.startsWith(prefix)) {
    return [{ label: normalizedPath, path: normalizedPath }];
  }
  const rest = normalizedPath.slice(prefix.length).split("/").filter(Boolean);
  const crumbs: { label: string; path: string }[] = [
    { label: normalizedRoot, path: normalizedRoot },
  ];
  let acc = normalizedRoot === "/" ? "" : normalizedRoot;
  for (const segment of rest) {
    acc = `${acc}/${segment}`;
    crumbs.push({ label: segment, path: acc });
  }
  return crumbs;
}

/** One directory of a running Workspace. Reading never starts it; waking does. */
export function WorkspaceFileBrowser({
  workspace,
  files,
  path = workspaceDefaultDirectory(workspace),
  query,
  onQueryChange,
  onWake,
  onRefresh,
  onNavigatePath,
}: {
  workspace: Computer;
  files: DeepReadonly<WorkspaceFilesState>;
  /** The directory this view asked to read. A different stored path is still loading. */
  path?: string;
  /** Client-side name filter. The workspace page lists the whole directory. */
  query?: string;
  onQueryChange?: (nextQuery: string) => void;
  onWake(): void;
  onRefresh(): void;
  onNavigatePath?: (nextPath: string) => void;
}) {
  const { t, locale } = useDokodI18n();
  const shown = files.computerId === workspace.computerId && files.path === path ? files : null;
  // Directory entries do not carry mtimes. A refreshed listing can represent new bytes at the same path.
  const listing = useMemo(() => crypto.randomUUID(), [shown?.entries]);
  const needle = query?.trim().toLocaleLowerCase(locale) ?? "";
  const { copiedKey: copiedPath, copy: copyWithFeedback } = useCopyFeedback();
  const [activeIndex, setActiveIndex] = useState(0);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);

  const visible = useMemo(() => {
    if (!shown || shown.phase !== "ready") return [];
    return needle
      ? shown.entries.filter((entry) => entry.name.toLocaleLowerCase(locale).includes(needle))
      : shown.entries;
  }, [locale, needle, shown]);

  useEffect(() => {
    setActiveIndex(0);
  }, [shown?.path]);

  useEffect(() => {
    setActiveIndex((current) => {
      if (visible.length === 0) return 0;
      return Math.max(0, Math.min(current, visible.length - 1));
    });
  }, [visible.length]);

  const handleCopyPath = useCallback(
    (targetPath: string, anchor: HTMLElement | null) => {
      if (!targetPath) return;
      void copyWithFeedback(targetPath, { key: targetPath, anchor });
    },
    [copyWithFeedback],
  );

  const focusRow = useCallback(
    (nextIndex: number) => {
      if (visible.length === 0) return;
      const bounded = Math.max(0, Math.min(nextIndex, visible.length - 1));
      setActiveIndex(bounded);
      rowRefs.current[bounded]?.focus();
    },
    [visible.length],
  );

  // Only this page's own request shows progress; it always ends (deadline).
  if (shown?.waking) return <CenterStatus>{t("workspaces.execution.waking")}</CenterStatus>;
  if (shown?.phase === "stopped" || (!shown && !workspaceIsRunning(workspace.status))) {
    return (
      <Centered>
        <p className="m-0 max-w-md type-small text-[var(--text-secondary)]">{startPrompt(workspace, t)}</p>
        <Button type="button" onClick={onWake}>
          <PlayIcon aria-hidden size={14} />
          {t("workspaces.execution.wake")}
        </Button>
      </Centered>
    );
  }
  if (!shown || shown.phase === "idle" || shown.phase === "loading") {
    return <CenterStatus>{t("workspaces.execution.loadingDirectory")}</CenterStatus>;
  }
  if (shown.phase === "error") {
    if (shown.refusal) return <PlanRefused refusal={shown.refusal} message={shown.error} retryLabel={t("workspaces.execution.retry")} onRetry={onRefresh} />;
    return (
      <Centered>
        <p className="m-0 type-small text-[var(--state-danger)]" role="alert">
          {shown.error}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={onRefresh}>
            {t("workspaces.execution.retry")}
          </Button>
          <Button type="button" variant="secondary" onClick={onWake}>
            {t("workspaces.execution.connectWorkspace")}
          </Button>
        </div>
      </Centered>
    );
  }
  const root = workspaceRootFor(workspace);
  const canGoUp =
    Boolean(onNavigatePath) &&
    shown.path !== root &&
    shown.path.startsWith(`${root}/`);
  const parentPath = canGoUp
    ? shown.path.slice(0, shown.path.lastIndexOf("/")) || root
    : root;
  const breadcrumbs = buildBreadcrumbs(root, shown.path);
  const pathCopied = copiedPath === shown.path;

  return (
    <div
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col gap-2 outline-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-1)] pb-2">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {canGoUp ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onNavigatePath?.(parentPath)}
            >
              ..
            </Button>
          ) : null}
          <nav
            aria-label={shown.path}
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto font-mono text-[12px] text-[var(--text-secondary)]"
          >
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <span key={crumb.path} className="inline-flex shrink-0 items-center gap-1">
                  {idx > 0 ? (
                    <span aria-hidden="true" className="text-[var(--text-disabled)]">
                      /
                    </span>
                  ) : null}
                  {!isLast && onNavigatePath ? (
                    <button
                      type="button"
                      className="cursor-pointer rounded border-0 bg-transparent px-1 py-0.5 font-mono text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)]"
                      onClick={() => onNavigatePath(crumb.path)}
                    >
                      {crumb.label}
                    </button>
                  ) : (
                    <OverflowTooltip
                      label={shown.path}
                      alwaysShow={shown.path !== crumb.label && breadcrumbs.length === 1}
                    >
                      <span
                        aria-current={isLast ? "page" : undefined}
                        className="truncate px-1 py-0.5 font-medium text-[var(--text-primary)]"
                      >
                        {crumb.label}
                      </span>
                    </OverflowTooltip>
                  )}
                </span>
              );
            })}
          </nav>
          <QuickTooltip
            label={pathCopied ? t("common.actions.copied") : t("common.actions.copy")}
          >
            <BareIconButton
              size="sm"
              aria-label={t("common.actions.copy")}
              title=""
              className={
                pathCopied
                  ? "shrink-0 text-[var(--status-success-strong)]"
                  : "shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              }
              onClick={(event) => handleCopyPath(shown.path, event.currentTarget)}
            >
              <CopyStateIcon
                copied={pathCopied}
                idleIcon={<CopyIcon aria-hidden size={13} />}
                copiedIcon={<CheckIcon aria-hidden size={13} />}
              />
            </BareIconButton>
          </QuickTooltip>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {onQueryChange ? (
            <SearchInput
              size="sm"
              containerClassName="w-40 sm:w-48"
              value={query ?? ""}
              onValueChange={onQueryChange}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  if (isImeKeyboardEvent(event)) return;
                  event.preventDefault();
                  if (query) onQueryChange("");
                  else event.currentTarget.blur();
                }
              }}
              placeholder={t("common.chat.tool.fileSearch")}
              aria-label={t("common.chat.tool.fileSearch")}
              clearLabel={t("common.commandPalette.clearAriaLabel")}
            />
          ) : null}
        </div>
      </div>
      {!visible.length ? (
        <p className="m-0 flex flex-1 items-center justify-center type-small text-[var(--text-secondary)]">
          {needle ? t("workspaces.execution.noMatchingFiles") : t("workspaces.execution.emptyDirectory")}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-0.5 overflow-y-auto p-0" aria-label={shown.path}>
          {visible.map((entry, index) => {
            const isDir = entry.kind === "directory";
            const isSymlink = entry.kind === "symlink";
            const rowCopied = copiedPath === entry.path;
            const clickableDir = isDir && Boolean(onNavigatePath);
            return (
              <li key={entry.path} className="type-small">
                <div
                  ref={(node) => {
                    rowRefs.current[index] = node;
                  }}
                  role={clickableDir ? "button" : undefined}
                  tabIndex={index === activeIndex ? 0 : -1}
                  onFocus={() => setActiveIndex(index)}
                  onClick={clickableDir ? () => onNavigatePath?.(entry.path) : undefined}
                  onKeyDown={(event) => {
                    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
                      return;
                    }
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      focusRow(index + 1);
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      focusRow(index - 1);
                    } else if (event.key === "Home") {
                      event.preventDefault();
                      focusRow(0);
                    } else if (event.key === "End") {
                      event.preventDefault();
                      focusRow(visible.length - 1);
                    } else if (event.key === "Enter" && clickableDir && event.target === event.currentTarget) {
                      event.preventDefault();
                      onNavigatePath?.(entry.path);
                    } else if (event.key === "Backspace" && canGoUp && onNavigatePath) {
                      event.preventDefault();
                      onNavigatePath(parentPath);
                    }
                  }}
                  className={`group flex items-center justify-between gap-2 rounded-[var(--radius-control)] px-2 py-1 transition-colors hover:bg-[var(--transparency-hover)] focus-visible:bg-[var(--transparency-hover)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)] ${
                    clickableDir
                      ? "cursor-pointer font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {isDir ? (
                      <FolderIcon
                        aria-hidden
                        size={14}
                        className="shrink-0 text-[var(--text-primary)]"
                      />
                    ) : isSymlink ? (
                      <LinkIcon
                        aria-hidden
                        size={14}
                        className="shrink-0 text-[var(--text-link)]"
                      />
                    ) : (
                      <FileIcon
                        aria-hidden
                        size={14}
                        className="shrink-0 text-[var(--text-tertiary)]"
                      />
                    )}
                    <span className="truncate">
                      {isDir
                        ? `${entry.name}/`
                        : isSymlink
                          ? `${entry.name}@`
                          : entry.name}
                    </span>
                  </span>
                  {entry.kind === "file" && isCloudComputer(workspace.kind) && workspaceIsRunning(workspace.status) ? (
                    <DriveSaveAction input={{ kind: "workspace", computerId: workspace.computerId, path: entry.path, version: listing }} />
                  ) : null}
                  <QuickTooltip
                    label={rowCopied ? t("common.actions.copied") : t("common.actions.copy")}
                  >
                    <BareIconButton
                      size="sm"
                      aria-label={`${t("common.actions.copy")} ${entry.path}`}
                      title=""
                      className={`size-6 shrink-0 transition-opacity ${
                        rowCopied
                          ? "pointer-events-auto opacity-100 text-[var(--status-success-strong)]"
                          : "pointer-events-none opacity-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:none),(pointer:coarse)]:pointer-events-auto [@media(hover:none),(pointer:coarse)]:opacity-100"
                      }`}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.stopPropagation();
                        }
                      }}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleCopyPath(entry.path, event.currentTarget);
                      }}
                    >
                      <CopyStateIcon
                        copied={rowCopied}
                        idleIcon={<CopyIcon aria-hidden size={12} />}
                        copiedIcon={<CheckIcon aria-hidden size={12} />}
                      />
                    </BareIconButton>
                  </QuickTooltip>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * The shared terminal. `active` is the visible tab: the shell stays mounted
 * across tab changes, and showing the tab never connects. A shell opened in
 * another directory belongs to another view and is not shown here.
 */
export function WorkspaceTerminalPanel({
  active,
  workspace,
  terminal,
  directory = workspaceDefaultDirectory(workspace),
  onConnect,
}: {
  active: boolean;
  workspace: Computer;
  terminal: DeepReadonly<WorkspaceTerminalState>;
  /** Where this view's shell starts. */
  directory?: string;
  onConnect(): void;
}) {
  const { t } = useDokodI18n();
  const mine = terminal.computerId === workspace.computerId && terminal.directory === directory;
  const alive = mine && (terminal.phase === "open" || terminal.phase === "exited");
  useEffect(() => {
    // Preload the xterm bundle while the Terminal tab is shown (pure client chunk, never wakes sandboxes).
    if (active) void loadWorkspaceTerminalView().catch(() => {});
  }, [active]);
  return (
    <>
      {active ? <TerminalSurface workspace={workspace} terminal={mine ? terminal : null} onConnect={onConnect} /> : null}
      {alive ? (
        <div hidden={!active} className="dokod-terminal-overlay">
          <SurfaceErrorBoundary>
            <Suspense fallback={<CenterStatus>{t("workspaces.execution.loadingTerminal")}</CenterStatus>}>
              <WorkspaceTerminalView active={active} state={terminal} onConnect={onConnect} />
            </Suspense>
          </SurfaceErrorBoundary>
        </div>
      ) : null}
    </>
  );
}

/** Explains the terminal until the user connects; the open terminal is drawn above it. */
function TerminalSurface({
  workspace,
  terminal: shown,
  onConnect,
}: {
  workspace: Computer;
  /** This view's terminal, or null when the shared terminal belongs to another view. */
  terminal: DeepReadonly<WorkspaceTerminalState> | null;
  onConnect(): void;
}) {
  const { t } = useDokodI18n();
  if (shown?.phase === "open" || shown?.phase === "exited") return null;
  if (shown?.phase === "connecting") {
    return (
      <CenterStatus>
        {shown.waking ? t("workspaces.execution.waking") : t("workspaces.execution.connectingTerminal")}
      </CenterStatus>
    );
  }
  if (shown?.phase === "error" && shown.refusal) {
    return <PlanRefused refusal={shown.refusal} message={shown.error} retryLabel={t("workspaces.execution.reconnect")} onRetry={onConnect} />;
  }
  const running = workspaceIsRunning(workspace.status);
  return (
    <Centered>
      {shown?.phase === "error" ? (
        <p className="m-0 type-small text-[var(--state-danger)]" role="alert">
          {shown.error}
        </p>
      ) : (
        <p className="m-0 max-w-md type-small text-[var(--text-secondary)]">
          {running ? t("workspaces.execution.terminalConnectPrompt") : startPrompt(workspace, t)}
        </p>
      )}
      <Button type="button" onClick={onConnect}>
        {shown?.phase === "error" ? (
          <RetryLinedIcon aria-hidden size={14} />
        ) : running ? (
          <TerminalLinedIcon aria-hidden size={14} />
        ) : (
          <PlayIcon aria-hidden size={14} />
        )}
        {shown?.phase === "error"
          ? t("workspaces.execution.reconnect")
          : running
            ? t("workspaces.execution.connect")
            : t("workspaces.execution.wake")}
      </Button>
    </Centered>
  );
}

/** A plan refusal is not a fault: it reads as a plain statement with the ways past it, the most direct one first. */
function PlanRefused({
  refusal,
  message,
  retryLabel,
  onRetry,
}: {
  refusal: PlanRefusal;
  message: string;
  retryLabel: string;
  onRetry(): void;
}) {
  const { t } = useDokodI18n();
  useUpgradeOffered("computer_refused");
  return (
    <Centered>
      <p className="m-0 max-w-md type-small text-[var(--text-primary)]" role="alert">
        {message}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {refusal === "time" ? (
          <PaywallActions from="computer_refused" lead />
        ) : (
          <Button type="button" size="sm" onPointerEnter={() => preloadPlanUpgrade(refusal)} onFocus={() => preloadPlanUpgrade(refusal)} onClick={() => requestPlanUpgrade("computer_refused", refusal)}>
            {t("common.requestErrors.upgradePlan")}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={onRetry}>
          {retryLabel}
        </Button>
      </div>
    </Centered>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="dokod-environment-empty">{children}</div>;
}

function CenterStatus({ children }: { children: string }) {
  return (
    <Centered>
      <ConnectionStatus>{children}</ConnectionStatus>
    </Centered>
  );
}

function ConnectionStatus({ children }: { children: string }) {
  return (
    <div className="grid w-full max-w-sm gap-3" role="status" aria-busy="true" aria-label={children}>
      <p className="m-0 type-small text-[var(--text-secondary)]">{children}</p>
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-4/5" />
    </div>
  );
}
