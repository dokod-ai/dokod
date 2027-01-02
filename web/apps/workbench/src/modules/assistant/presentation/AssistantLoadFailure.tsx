import { Spinner } from "@dokod/ui-system/components/spinner";
import { useDokodI18n } from "../../../i18n";
import { ErrorStateAction, WorkbenchError } from "../../../shared/WorkbenchError";
import type { AssistantLoadFailure } from "./useAssistantLoadFailure";

/** Load-failure capsule; it shares the floating slot and look of `AssistantSyncPill`. */
export function AssistantLoadFailurePill({
  failure,
  retrying,
  onRetry,
}: {
  failure: AssistantLoadFailure;
  retrying: boolean;
  onRetry(): void;
}) {
  const { t } = useDokodI18n();
  const signedOut = failure === "signedOut";
  return (
    <div
      data-testid="assistant-load-failure-pill"
      className="dokod-assistant-sync-pill dokod-assistant-load-failure-pill"
    >
      {retrying ? (
        <>
          <Spinner size={14} />
          <span className="dokod-assistant-sync-pill__label">{t("assistant.conversation.loadRetrying")}</span>
        </>
      ) : (
        <WorkbenchError
          layout="compact"
          scene="chat"
          title={
            signedOut
              ? t("common.account.sessionExpiredTitle")
              : t(`assistant.conversation.loadFailure.${failure}`)
          }
          onRetry={signedOut ? undefined : onRetry}
        >
          {/* A reload opens the signed-out workbench, which owns signing in. */}
          {signedOut ? (
            <ErrorStateAction onClick={() => window.location.reload()}>{t("common.account.reSignIn")}</ErrorStateAction>
          ) : null}
        </WorkbenchError>
      )}
    </div>
  );
}

/** Shown under the avatar when the first load failed and there is nothing else to show. */
export function AssistantFirstLoadFailure({ retrying, onRetry }: { retrying: boolean; onRetry(): void }) {
  const { t } = useDokodI18n();
  return (
    <WorkbenchError
      layout="block"
      scene="chat"
      className="p-1"
      title={t("assistant.conversation.loadFailure.conversation")}
      retryTestId="assistant-first-load-retry"
      retryLabel={retrying ? t("assistant.conversation.loadRetrying") : t("assistant.conversation.retry")}
      retrying={retrying}
      onRetry={onRetry}
    />
  );
}
