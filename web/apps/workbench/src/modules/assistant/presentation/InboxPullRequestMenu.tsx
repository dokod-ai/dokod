import { useRef, useState } from "react";
import type { InboxItem, InboxPullRequestDetail, InboxRevertPullRequestReply } from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import {
  CopyIcon,
  GitBranchIcon,
  GitPullRequestClosedIcon,
  MoreHorizontalIcon,
  PinIcon,
  UndoIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import type { InboxPullRequestView } from "./inboxCard";

const copy = "assistant.inbox.pullRequestDetail";

/** The "more" menu in the header of a pull request, with the confirmations of what it does on GitHub. */
export function InboxPullRequestMenu({
  item,
  pr,
  detail,
  prUrl,
  isArchived,
  writing,
  createdRevert,
  status,
  onTogglePin,
  onCopyLink,
  onCopyBranch,
  onClosePullRequest,
  onRevertPullRequest,
}: {
  readonly item: InboxItem | null;
  readonly pr: InboxPullRequestView;
  readonly detail?: InboxPullRequestDetail;
  readonly prUrl?: string;
  readonly isArchived: boolean;
  readonly writing: boolean;
  readonly createdRevert?: InboxRevertPullRequestReply;
  readonly status: "loading" | "ready" | "error";
  readonly onTogglePin: () => void;
  readonly onCopyLink: (url: string) => void;
  readonly onCopyBranch: (branch: string) => void;
  readonly onClosePullRequest: () => Promise<void>;
  readonly onRevertPullRequest: () => Promise<void>;
}) {
  const { t } = useDokodI18n();
  const [confirmation, setConfirmation] = useState<"close" | "revert">();
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const canClose = Boolean(detail?.viewerCanClose && detail.pullRequest.state === "open");
  const canRevert = Boolean(detail?.viewerCanRevert && detail.pullRequest.merged && !createdRevert);
  const actionDisabled = writing || status !== "ready";
  const cancelLabel = t("common.actions.cancel");
  const canPin = Boolean(item && !isArchived);
  const canCopyLink = Boolean(prUrl);
  const canCopyBranch = Boolean(pr.headBranch);
  const hasUtilityItems = canPin || canCopyLink || canCopyBranch;
  if (!hasUtilityItems && !canClose && !canRevert) return null;

  return (
    <>
      <DropdownMenu modal={false}>
        <QuickTooltip label={t("assistant.inbox.moreAria")}>
          <DropdownMenuTrigger asChild>
            <BareIconButton
              ref={moreButtonRef}
              aria-label={t("assistant.inbox.moreAria")}
              title=""
            >
              <MoreHorizontalIcon aria-hidden size={15} />
            </BareIconButton>
          </DropdownMenuTrigger>
        </QuickTooltip>
        <DropdownMenuContent
          align="end"
          mobilePresentation="anchored"
          className="dokod-inbox-pr-footer-menu w-max min-w-[152px]"
        >
          {canPin && item ? (
            <DropdownMenuItem onSelect={onTogglePin} disabled={writing}>
              <PinIcon aria-hidden size={13} />
              {t(item.pinned ? "assistant.inbox.unpin" : `${copy}.pinToInbox`)}
            </DropdownMenuItem>
          ) : null}
          {canPin && (canCopyLink || canCopyBranch) ? <DropdownMenuSeparator /> : null}
          {prUrl ? (
            <DropdownMenuItem onSelect={() => onCopyLink(prUrl)}>
              <CopyIcon aria-hidden size={13} />
              {t(`${copy}.copyPrLink`)}
            </DropdownMenuItem>
          ) : null}
          {pr.headBranch ? (
            <DropdownMenuItem onSelect={() => onCopyBranch(pr.headBranch!)}>
              <GitBranchIcon aria-hidden size={13} />
              {t(`${copy}.copyBranchName`)}
            </DropdownMenuItem>
          ) : null}
          {hasUtilityItems && (canClose || canRevert) ? <DropdownMenuSeparator /> : null}
          {canClose ? (
            <DropdownMenuItem variant="destructive" disabled={actionDisabled} onSelect={() => setConfirmation("close")}>
              <GitPullRequestClosedIcon aria-hidden size={13} />
              {t(`${copy}.closePr`)}
            </DropdownMenuItem>
          ) : null}
          {canRevert ? (
            <DropdownMenuItem disabled={actionDisabled} onSelect={() => setConfirmation("revert")}>
              <UndoIcon aria-hidden size={13} />
              {t(`${copy}.revertPr`)}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmPopover
        open={confirmation === "close"}
        onOpenChange={open => { if (!open) setConfirmation(undefined); }}
        anchorVirtualRef={moreButtonRef}
        side="bottom"
        className="break-words"
        title={t(`${copy}.closePr`)}
        description={t(`${copy}.closeConfirmDescription`, { target: pr.target })}
        confirmLabel={t(`${copy}.${writing ? "closingPr" : "closePr"}`)}
        confirmBusy={writing}
        cancelLabel={cancelLabel}
        tone="destructive"
        confirmDisabled={actionDisabled || !canClose}
        onConfirm={() => {
          void onClosePullRequest().finally(() => setConfirmation(undefined));
        }}
      />
      <ConfirmationDialog
        open={confirmation === "revert"}
        onOpenChange={open => { if (!open) setConfirmation(undefined); }}
        title={t(`${copy}.revertPr`)}
        description={t(`${copy}.revertConfirmDescription`, { target: pr.target })}
        descriptionClassName="break-words"
        confirmLabel={t(`${copy}.${writing ? "revertingPr" : "revertPr"}`)}
        confirmBusy={writing}
        cancelLabel={cancelLabel}
        confirmDisabled={actionDisabled || !canRevert}
        onConfirm={() => {
          void onRevertPullRequest().finally(() => setConfirmation(undefined));
        }}
      >
        {pr.baseBranch ? <div className="break-all">{t(`${copy}.revertBaseBranch`, { branch: pr.baseBranch })}</div> : null}
      </ConfirmationDialog>
    </>
  );
}
