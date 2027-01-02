import { NoticeBanner } from "../../../shared/NoticeBanner";
import { useState } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { useDokodI18n } from "../../../i18n";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { ThreadService } from "../contract";

/** Rereads this conversation over HTTP; `rereading` is true until that read ends. */
function useReread(service: Pick<ThreadService, "refresh">) {
  const [rereading, setRereading] = useState(false);
  const reread = async () => {
    setRereading(true);
    try {
      await service.refresh();
    } finally {
      setRereading(false);
    }
  };
  return { rereading, reread: () => void reread() };
}

/** A sent message whose delivery is still unknown: check it first, and send it again only after confirming. */
export function UnconfirmedSendNotice({ service }: { service: Pick<ThreadService, "store" | "refresh" | "retrySend"> }) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  const { rereading, reread } = useReread(service);
  // The message asked about: another one may fail or settle while the confirmation is open.
  const [confirmingId, setConfirmingId] = useState<string>();
  const unconfirmedId = state.pendingInputs.find((input) => input.status === "unconfirmed")?.id;
  const syncing = Boolean(state.sendReconciling);
  const resendDisabled = state.switchingExecution || !!state.thread.readOnlyReason || !!state.command || syncing || rereading;
  if (confirmingId && (confirmingId !== unconfirmedId || resendDisabled)) setConfirmingId(undefined);
  const actions = (
    <>
      <ErrorStateAction disabled={!!state.command || syncing || rereading} aria-busy={rereading} onClick={reread}>
        {rereading ? <Spinner size={12} /> : null}
        <span>{t("agent.composer.recovery.checkStatus")}</span>
      </ErrorStateAction>
      <ConfirmPopover
        open={confirmingId !== undefined && confirmingId === unconfirmedId && !resendDisabled}
        onOpenChange={(open) => setConfirmingId(open ? unconfirmedId : undefined)}
        side="top"
        title={t("agent.composer.recovery.resendConfirm")}
        confirmLabel={t("agent.composer.recovery.resendRun")}
        cancelLabel={t("common.actions.cancel")}
        onConfirm={() => {
          setConfirmingId(undefined);
          void service.retrySend(confirmingId);
        }}
        trigger={
          <ErrorStateAction disabled={resendDisabled}>{t("agent.composer.recovery.resendAsk")}</ErrorStateAction>
        }
      />
    </>
  );
  if (syncing) return (
    <NoticeBanner className="chat-recovery" tone="syncing" required icon={<Spinner size={13} />}>
      <span role="status" className="chat-recovery__text">{t("agent.errors.inputUnconfirmedChecking")}</span>
      <div className="chat-recovery__actions">{actions}</div>
    </NoticeBanner>
  );
  return (
    <NoticeBanner className="chat-recovery" tone="danger" required icon={null}>
      <WorkbenchError
        layout="compact"
        className="flex-[1_1_180px]"
        scene="chat"
        live="status"
        message={state.sendUnconfirmedError || t("agent.composer.recovery.unconfirmedStart")}
      >
        {actions}
      </WorkbenchError>
    </NoticeBanner>
  );
}

/** Shown on a Task while the live connection is being re-established; rereading touches only this Task. */
export function ReconnectingNotice({ service }: { service: Pick<ThreadService, "refresh"> }) {
  const { t } = useDokodI18n();
  const { rereading, reread } = useReread(service);
  return (
    <NoticeBanner className="chat-recovery" tone="neutral">
      <span role="status" className="chat-recovery__text">
        {t("agent.composer.recovery.reconnecting")}
      </span>
      <div className="chat-recovery__actions">
        <Button type="button" variant="outline" size="xs" disabled={rereading} aria-busy={rereading} onClick={reread}>
          {rereading ? <Spinner size={12} /> : null}
          <span>{t("agent.composer.recovery.refreshProgress")}</span>
        </Button>
      </div>
    </NoticeBanner>
  );
}

/**
 * One quiet line above the composer while a Run's execution status stays unconfirmed; the owner has
 * nothing to do about it. CSS hides it while the conversation itself shows that status.
 */
export function RunConfirmingStatus() {
  const { t } = useDokodI18n();
  return (
    <div role="status" className="chat-run-confirming type-meta text-[var(--text-tertiary)]">
      <Spinner size={12} />
      <span className="min-w-0 truncate">{t("agent.composer.recovery.confirmingRunStatus")}</span>
    </div>
  );
}

/** Shown while an active Run is waiting for a disconnected computer. */
export function RunRecoveryNotice({
  stopWaitsForComputer,
  service,
}: {
  readonly stopWaitsForComputer: boolean;
  readonly service: Pick<ThreadService, "refresh">;
}) {
  const { t } = useDokodI18n();
  const { rereading, reread } = useReread(service);
  const message = stopWaitsForComputer
    ? t("agent.composer.recovery.stopWaitsForComputer")
    : t("agent.composer.recovery.waitingComputerReconnect");
  return (
    <NoticeBanner className="chat-recovery" tone="syncing" required icon={<Spinner size={13} />}>
      <span role="status" className="chat-recovery__text">
        {message}
      </span>
      <div className="chat-recovery__actions">
        <Button type="button" variant="outline" size="xs" disabled={rereading} aria-busy={rereading} onClick={reread}>
          {rereading ? <Spinner size={12} /> : null}
          <span>{t("agent.composer.recovery.refreshProgress")}</span>
        </Button>
      </div>
    </NoticeBanner>
  );
}
