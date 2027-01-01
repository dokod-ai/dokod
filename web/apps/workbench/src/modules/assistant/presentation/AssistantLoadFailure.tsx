import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { RetryLinedIcon, WarningLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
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
      role="alert"
      data-testid="assistant-load-failure-pill"
      className="dokod-assistant-sync-pill dokod-assistant-load-failure-pill"
    >
      {retrying ? (
        <>
          <Spinner size={14} />
          <span className="dokod-assistant-sync-pill__label">{t("assistant.conversation.loadRetrying")}</span>
        </>
      ) : (
        <>
          <WarningLinedIcon aria-hidden size={14} className="dokod-assistant-load-failure-pill__icon" />
          <span className="dokod-assistant-sync-pill__label">
            {signedOut
              ? t("common.account.sessionExpiredTitle")
              : t(`assistant.conversation.loadFailure.${failure}`)}
          </span>
          {/* A reload opens the signed-out workbench, which owns signing in. */}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="dokod-assistant-load-failure-pill__action"
            onClick={signedOut ? () => window.location.reload() : onRetry}
          >
            {signedOut ? null : <RetryLinedIcon aria-hidden />}
            {signedOut ? t("common.account.reSignIn") : t("assistant.conversation.retry")}
          </Button>
        </>
      )}
    </div>
  );
}

/** Shown under the avatar when the first load failed and there is nothing else to show. */
export function AssistantFirstLoadFailure({ retrying, onRetry }: { retrying: boolean; onRetry(): void }) {
  const { t } = useDokodI18n();
  return (
    <>
      {/* Keeps its line while retrying so the avatar and button stay put. */}
      <p role="alert" className={retrying ? "invisible" : undefined}>{t("assistant.conversation.loadFailed")}</p>
      <Button
        type="button"
        variant="outline"
        className="mt-3"
        disabled={retrying}
        data-testid="assistant-first-load-retry"
        onClick={onRetry}
      >
        {retrying ? <Spinner size={14} /> : <RetryLinedIcon aria-hidden size={14} />}
        {retrying ? t("assistant.conversation.loadRetrying") : t("assistant.conversation.retry")}
      </Button>
    </>
  );
}
