import { useEffect, useRef, useState } from "react";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  DrawerClose,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@dokod/ui-system/components/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CollapseLinedIcon,
  CopyIcon,
  GitBranchIcon,
  MoreHorizontalIcon,
  RefreshIcon,
  SplitDockLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { CANONICAL_COPY_RESET_MS } from "../../../shared/useCopyFeedback";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import type { LocalGitDiffTarget } from "../contract";
import { computeDiffBarSegments } from "../domain/local-git-diff";

function DiffRatioBlocks({
  additions,
  deletions,
}: {
  readonly additions: number;
  readonly deletions: number;
}) {
  const { added, deleted, neutral } = computeDiffBarSegments(additions, deletions, 5);
  return (
    <span className="dokod-git-diffbar" aria-hidden="true">
      {Array.from({ length: added }, (_, idx) => (
        <span key={`a-${idx}`} className="dokod-git-diffbar-seg" data-kind="added" />
      ))}
      {Array.from({ length: deleted }, (_, idx) => (
        <span key={`d-${idx}`} className="dokod-git-diffbar-seg" data-kind="deleted" />
      ))}
      {Array.from({ length: neutral }, (_, idx) => (
        <span key={`n-${idx}`} className="dokod-git-diffbar-seg" data-kind="neutral" />
      ))}
    </span>
  );
}

function GitBranchChip({
  headBranch,
  baseBranch,
  copyTooltip,
  copiedTooltip,
  onCopy,
}: {
  readonly headBranch?: string;
  readonly baseBranch?: string;
  readonly copyTooltip?: string;
  readonly copiedTooltip?: string;
  readonly onCopy?: (
    branch: string,
    anchor?: HTMLElement | null,
  ) => boolean | void | Promise<boolean | void>;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const normalizedHead = headBranch?.trim() || "";
  const normalizedBase = baseBranch?.trim() || "";
  if (!normalizedHead && !normalizedBase) return null;

  const copyTarget = normalizedHead || normalizedBase;
  const fullLabel =
    normalizedHead && normalizedBase
      ? `${normalizedHead} → ${normalizedBase}`
      : copyTarget;
  const copyable = Boolean(onCopy && copyTarget);

  const inner = (
    <>
      <GitBranchIcon aria-hidden size={12.5} className="dokod-git-branch-icon" />
      {normalizedHead ? (
        <span className="dokod-git-branch-head">{normalizedHead}</span>
      ) : null}
      {normalizedHead && normalizedBase ? (
        <span className="dokod-git-branch-arrow" aria-hidden="true">
          →
        </span>
      ) : null}
      {normalizedBase ? (
        <span className="dokod-git-branch-base">{normalizedBase}</span>
      ) : null}
      {copyable ? (
        <span className="dokod-git-branch-copy" aria-hidden="true">
          <CopyStateIcon
            copied={copied}
            idleIcon={<CopyIcon size={11} />}
            copiedIcon={<CheckIcon size={11} />}
          />
        </span>
      ) : null}
    </>
  );

  if (copyable && onCopy) {
    const tooltipText = copied
      ? (copiedTooltip || copyTarget)
      : (copyTooltip || fullLabel);
    return (
      <QuickTooltip label={tooltipText}>
        <button
          type="button"
          className="dokod-git-branch-chip dokod-git-branch-chip--copyable"
          data-copied={copied || undefined}
          aria-label={tooltipText}
          onClick={(event) => {
            const anchor = event.currentTarget;
            void Promise.resolve(onCopy(copyTarget, anchor)).then((result) => {
              if (!mountedRef.current || result === false) return;
              setCopied(true);
              if (timerRef.current !== null) window.clearTimeout(timerRef.current);
              timerRef.current = window.setTimeout(() => {
                setCopied(false);
                timerRef.current = null;
              }, CANONICAL_COPY_RESET_MS);
            });
          }}
        >
          {inner}
        </button>
      </QuickTooltip>
    );
  }

  return (
    <OverflowTooltip
      label={fullLabel}
      targetSelector=".dokod-git-branch-head, .dokod-git-branch-base"
    >
      <div className="dokod-git-branch-chip">{inner}</div>
    </OverflowTooltip>
  );
}

/** Header of the local branch Diff drawer: where the changes are, drawer tools, title, branch and totals. */
export function LocalGitDiffDrawerHeader({
  displayTarget,
  isLocal,
  workspaceLabel,
  busy,
  refreshing,
  onRefresh,
  handleCopyBranch,
  handleOpenWorkspace,
  canPinSplit,
  detailDrawerPinned,
  toggleDetailDrawerPinned,
  closeLabel,
  hasLineStats,
  displayedFileCount,
}: {
  readonly displayTarget: LocalGitDiffTarget;
  readonly isLocal: boolean;
  readonly workspaceLabel: string;
  readonly busy: boolean;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly handleCopyBranch: (branchName: string, anchor?: HTMLElement | null) => Promise<boolean>;
  readonly handleOpenWorkspace: () => void;
  readonly canPinSplit: boolean;
  readonly detailDrawerPinned: boolean;
  readonly toggleDetailDrawerPinned: () => void;
  readonly closeLabel: string;
  readonly hasLineStats: boolean;
  readonly displayedFileCount: number;
}) {
  const { t } = useDokodI18n();

  return (
    <DrawerHeader className="dokod-git-header">
      <div className="dokod-git-header-top">
        <div className="dokod-git-origin">
          {isLocal ? (
            <LocalRuntimeLinedIcon aria-hidden size={13} className="dokod-git-origin-icon" />
          ) : (
            <CloudRuntimeLinedIcon aria-hidden size={13} className="dokod-git-origin-icon" />
          )}
          <span className="dokod-git-origin-name">{workspaceLabel}</span>
          <span className="dokod-git-origin-tag">
            {t("assistant.localGitDiff.badge")}
          </span>
          <QuickTooltip label={t("assistant.inbox.pullRequestDetail.refresh")}>
            <BareIconButton
              aria-label={t("assistant.inbox.pullRequestDetail.refresh")}
              title=""
              className="-ml-0.5"
              disabled={busy}
              onClick={onRefresh}
            >
              <RefreshIcon
                aria-hidden
                size={15}
                className={refreshing ? "animate-spin motion-reduce:animate-none" : undefined}
              />
            </BareIconButton>
          </QuickTooltip>
        </div>
        <div className="dokod-inbox-detail-header-tools">
          {displayTarget.branch || displayTarget.computerId ? (
            <DropdownMenu modal={false}>
              <QuickTooltip label={t("assistant.inbox.moreAria")}>
                <DropdownMenuTrigger asChild>
                  <BareIconButton
                    aria-label={t("assistant.inbox.moreAria")}
                    title=""
                  >
                    <MoreHorizontalIcon aria-hidden size={15} />
                  </BareIconButton>
                </DropdownMenuTrigger>
              </QuickTooltip>
              <DropdownMenuContent align="end" className="min-w-[176px] p-1">
                {displayTarget.branch ? (
                  <DropdownMenuItem
                    onSelect={() => void handleCopyBranch(displayTarget.branch!)}
                  >
                    <CopyIcon aria-hidden size={14} />
                    <span>{t("assistant.tasksRail.peek.copyBranch")}</span>
                  </DropdownMenuItem>
                ) : null}
                {displayTarget.computerId ? (
                  <DropdownMenuItem onSelect={handleOpenWorkspace}>
                    <ArrowUpRightIcon aria-hidden size={14} />
                    <span>{t("assistant.localGitDiff.openWorkspace")}</span>
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {displayTarget.branch || displayTarget.computerId ? (
            <span aria-hidden className="mx-0.5 h-4 w-px bg-[var(--border-1)]" />
          ) : null}
          {canPinSplit ? (
            <QuickTooltip
              label={t(
                detailDrawerPinned
                  ? "assistant.inbox.unpinSplit"
                  : "assistant.inbox.pinSplit",
              )}
            >
              <BareIconButton
                aria-label={t(
                  detailDrawerPinned
                    ? "assistant.inbox.unpinSplit"
                    : "assistant.inbox.pinSplit",
                )}
                aria-pressed={detailDrawerPinned}
                title=""
                className={
                  detailDrawerPinned
                    ? "rounded-full bg-[var(--nav-active-bg)] text-[var(--text-primary-strong,var(--text-primary))] hover:bg-[var(--nav-active-bg)]"
                    : undefined
                }
                onClick={toggleDetailDrawerPinned}
              >
                <SplitDockLinedIcon aria-hidden size={15} />
              </BareIconButton>
            </QuickTooltip>
          ) : null}
          <QuickTooltip label={t("common.actions.collapse")}>
            <DrawerClose asChild>
              <BareIconButton aria-label={closeLabel} title="">
                <CollapseLinedIcon aria-hidden size={15} />
              </BareIconButton>
            </DrawerClose>
          </QuickTooltip>
        </div>
      </div>

      <OverflowTooltip
        label={
          displayTarget.taskTitle ||
          displayTarget.branch ||
          t("assistant.localGitDiff.title")
        }
      >
        <DrawerTitle className="dokod-git-title dokod-clamp-text">
          <SoftWrapText
            text={
              displayTarget.taskTitle ||
              displayTarget.branch ||
              t("assistant.localGitDiff.title")
            }
          />
        </DrawerTitle>
      </OverflowTooltip>

      <div className="dokod-git-overview">
        {displayTarget.branch || displayTarget.baseRef ? (
          <GitBranchChip
            headBranch={displayTarget.branch}
            baseBranch={displayTarget.baseRef}
            copyTooltip={
              displayTarget.branch
                ? t("assistant.tasksRail.peek.copyBranchWithName", {
                    branch: displayTarget.branch,
                  })
                : t("assistant.tasksRail.peek.copyBranch")
            }
            copiedTooltip={t("assistant.tasksRail.toast.branchCopied")}
            onCopy={displayTarget.branch ? handleCopyBranch : undefined}
          />
        ) : null}
        {hasLineStats || displayedFileCount > 0 ? (() => {
          const targetIdentityKey = `${displayTarget.threadId}:${displayTarget.computerId}:${displayTarget.repoRoot ?? ""}:${displayTarget.branch ?? ""}:${displayTarget.baseRef ?? ""}`;
          return (
          <div className="dokod-git-summary-stats">
            {displayedFileCount > 0 ? (
              <span className="dokod-git-files-total">
                <RollingText
                  identityKey={targetIdentityKey}
                  text={t("assistant.inbox.cards.pullRequest.filesChanged", {
                    count: displayedFileCount,
                  })}
                />
              </span>
            ) : null}
            {hasLineStats ? (
              <span className="dokod-git-line-counts">
                <span className="dokod-git-stat-add">
                  +<RollingNumber value={displayTarget.additions} identityKey={targetIdentityKey} />
                </span>
                <span className="dokod-git-stat-del">
                  -<RollingNumber value={displayTarget.deletions} identityKey={targetIdentityKey} />
                </span>
              </span>
            ) : null}
            {hasLineStats ? (
              <DiffRatioBlocks
                additions={displayTarget.additions}
                deletions={displayTarget.deletions}
              />
            ) : null}
          </div>
          );
        })() : null}
      </div>

      <DrawerDescription className="sr-only">
        {t("assistant.localGitDiff.descriptionSr")}
      </DrawerDescription>
    </DrawerHeader>
  );
}
