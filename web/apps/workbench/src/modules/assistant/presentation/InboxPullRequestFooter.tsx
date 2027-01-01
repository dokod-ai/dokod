import { useEffect } from "react";
import type {
  InboxItem,
  InboxPullRequestDetail,
  InboxPullRequestMergeInput,
  InboxRevertPullRequestReply,
} from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import {
  CheckAllLinedIcon,
  OpenLinkLinedIcon,
  SendToChatLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useRepeatableActionPreview, type ShowActionPreview } from "../../../shared/actionPreview";
import { useDokodI18n } from "../../../i18n";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import type { PullRequestDiagnosticSummary } from "../domain/inbox";
import { InboxPullRequestMerge } from "./InboxPullRequestMerge";

const copy = "assistant.inbox.pullRequestDetail";

export function InboxPullRequestFooter({
  item,
  detail,
  diagnostic,
  prUrl,
  requestKey,
  isArchived,
  writing,
  createdRevert,
  status,
  onArchive,
  onMerge,
  onDisableAutoMerge,
  onOpenRevertPullRequest,
  onHandoffDefault,
  defaultHandoffPreview,
  onHandoffResolveConflict,
  onHandoffTroubleshootChecks,
  troubleshootChecksPreview,
  resolveConflictPreview,
}: {
  readonly item: InboxItem | null;
  readonly detail?: InboxPullRequestDetail;
  readonly diagnostic: PullRequestDiagnosticSummary;
  readonly prUrl?: string;
  readonly requestKey: string;
  readonly isArchived: boolean;
  readonly writing: boolean;
  readonly createdRevert?: InboxRevertPullRequestReply;
  readonly status: "loading" | "ready" | "error";
  readonly onArchive: () => void;
  readonly onMerge: (input: InboxPullRequestMergeInput) => Promise<void>;
  readonly onDisableAutoMerge?: () => Promise<void>;
  readonly onOpenRevertPullRequest: () => void;
  readonly onHandoffDefault: () => void;
  readonly defaultHandoffPreview: ShowActionPreview | null;
  readonly onHandoffResolveConflict: () => void;
  readonly onHandoffTroubleshootChecks: () => void;
  readonly troubleshootChecksPreview: ShowActionPreview;
  readonly resolveConflictPreview: ShowActionPreview;
}) {
  const { t } = useDokodI18n();
  const actionDisabled = writing || status !== "ready";
  const canArchive = Boolean(item && !isArchived);
  const mergeDetail =
    detail && diagnostic.mergeMethods.length > 0 && diagnostic.focus !== "resolve_conflict"
      ? detail
      : undefined;
  const detailPending =
    status === "loading" &&
    !detail &&
    diagnostic.focus !== "merged" &&
    diagnostic.focus !== "closed";
  const mergeMode = diagnostic.autoMergeActive
    ? "auto_merge_active"
    : diagnostic.canAutoMerge
      ? "auto_merge"
      : "merge";
  const mergeDisabledReason = diagnostic.mergeBlockedByChecks
    ? t(`${copy}.checksPendingBlockedHint`)
    : undefined;
  const mergeCautionLabel =
    diagnostic.mergeCaution === "changes_requested"
      ? t("assistant.inbox.cards.pullRequest.badges.changesRequested")
      : diagnostic.mergeCaution === "review_required"
        ? t(`${copy}.reviewRequired`)
        : diagnostic.mergeCaution === "checks_pending"
          ? diagnostic.mergeBlockedByChecks && diagnostic.counts.pending > 0
            ? t(`${copy}.checksPendingAutoMergeDisabled`, { count: diagnostic.counts.pending })
            : diagnostic.counts.pending > 0
              ? t(`${copy}.checksPendingCount`, { count: diagnostic.counts.pending })
              : t(`${copy}.checksPending`)
          : "";

  const isMergePrimary = Boolean(
    mergeDetail && (diagnostic.focus === "merge" || diagnostic.focus === "auto_merge"),
  );
  const handoffVariant =
    isMergePrimary || diagnostic.autoMergeActive || diagnostic.focus === "merged" || diagnostic.focus === "closed"
      ? "outline"
      : "default";
  const handoff =
    diagnostic.focus === "resolve_conflict"
      ? { label: t(`${copy}.handoffResolveConflict`), onClick: onHandoffResolveConflict, preview: resolveConflictPreview }
      : diagnostic.focus === "troubleshoot_checks"
        ? { label: t(`${copy}.handoffTroubleshootChecks`), onClick: onHandoffTroubleshootChecks, preview: troubleshootChecksPreview }
        : { label: t("assistant.inbox.handoffAction"), onClick: onHandoffDefault, preview: defaultHandoffPreview };
  const handoffPreview = useRepeatableActionPreview(handoff.preview);
  // A refresh can turn the button into another request while its preview is shown.
  useEffect(() => handoffPreview.cancel, [handoff.label, handoffPreview]);
  const showFooterStatus =
    !diagnostic.autoMergeActive &&
    (diagnostic.focus === "handoff" || diagnostic.focus === "auto_merge") &&
    Boolean(mergeCautionLabel);

  return (
    <div className="dokod-inbox-detail-footer dokod-inbox-detail-footer--pr">
      <div className="dokod-inbox-pr-footer-primary">
        {detailPending ? null : (
          <>
            <Button
              type="button"
              size="sm"
              variant={handoffVariant}
              className={handoffVariant === "outline" ? "dokod-inbox-pr-footer-secondary-btn" : undefined}
              onClick={handoff.onClick}
              {...handoffPreview.handlers}
            >
              <SendToChatLinedIcon aria-hidden size={13} className="dokod-inbox-pr-footer-btn-icon" />
              <span>{handoff.label}</span>
            </Button>
            {mergeDetail ? (
              <InboxPullRequestMerge
                key={requestKey}
                detail={mergeDetail}
                methods={diagnostic.mergeMethods}
                blocked={actionDisabled}
                mode={mergeMode}
                disabledReason={mergeDisabledReason}
                variant={isMergePrimary ? "primary" : "outline"}
                size="sm"
                compactLabel={!isMergePrimary}
                menuAlign="end"
                onMerge={onMerge}
                onDisableAutoMerge={onDisableAutoMerge}
              />
            ) : null}
            {createdRevert ? (
              <Button type="button" size="sm" variant="outline" onClick={onOpenRevertPullRequest}>
                <span>{t(`${copy}.openRevert`, { number: createdRevert.number })}</span>
              </Button>
            ) : diagnostic.focus === "merged" ? (
              <span className="dokod-inbox-pr-footer-status">{t(`${copy}.autoArchived`)}</span>
            ) : showFooterStatus ? (
              <OverflowTooltip label={mergeCautionLabel}>
                <span className="dokod-inbox-pr-footer-status">
                  <RollingText text={mergeCautionLabel} identityKey={requestKey} />
                </span>
              </OverflowTooltip>
            ) : null}
          </>
        )}
      </div>

      <div className="dokod-inbox-pr-footer-tools">
        {prUrl ? (
          <QuickTooltip label={t(`${copy}.viewOnGitHub`)}>
            <BareIconButton
              size="sm"
              asChild
              aria-label={t(`${copy}.viewOnGitHub`)}
              title=""
            >
              <a href={prUrl} target="_blank" rel="noreferrer">
                <OpenLinkLinedIcon aria-hidden size={14} />
              </a>
            </BareIconButton>
          </QuickTooltip>
        ) : null}

        {canArchive ? (
          <QuickTooltip label={t("assistant.inbox.archiveTooltip")}>
            <BareIconButton
              size="sm"
              aria-label={t("assistant.inbox.archiveAria")}
              title=""
              onClick={onArchive}
              disabled={writing}
            >
              <CheckAllLinedIcon aria-hidden size={14} />
            </BareIconButton>
          </QuickTooltip>
        ) : null}
      </div>
    </div>
  );
}
