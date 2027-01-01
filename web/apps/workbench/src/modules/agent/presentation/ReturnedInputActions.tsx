import { Button } from "@dokod/ui-system/components/button";
import { EditIcon, RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot } from "../../../shared/useVisibleSnapshot";
import type { ThreadService } from "../contract";
import { threadAcceptsInput } from "../domain/models";

/** Runs the message this failed Run gave back again, or takes it out of the queue into the composer. */
export function ReturnedInputActions({ service, runId }: {
  service: Pick<ThreadService, "store" | "retrySend" | "editQueuedInput">;
  runId: string;
}) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  if (state.returnedInput?.runId !== runId || state.thread.readOnlyReason || !threadAcceptsInput(state.thread.status)) return null;
  const { inputId } = state.returnedInput.queuedInput;
  const disabled = Boolean(state.command) || state.switchingExecution || state.queueBusyIds.includes(inputId);
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => void service.retrySend(inputId)}>
        <RetryLinedIcon size={12} aria-hidden />
        <span>{t("common.actions.retry")}</span>
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => void service.editQueuedInput(inputId)}>
        <EditIcon size={12} aria-hidden />
        <span>{t("common.actions.edit")}</span>
      </Button>
    </>
  );
}
