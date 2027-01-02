import { NoticeBanner } from "../../../shared/NoticeBanner";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { AgentNavigationIcon } from "../../../shared/WorkbenchSurfaceIcons";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";

export function AssistantSetupHint({
  needsAgentInstallation,
  suppressIdleGuide = false,
  creatingComputer,
  installingAgent = false,
  onInstallAgent,
  onPreload,
  onCancelAutoSend,
  installError,
  onRetryInstall,
}: {
  ready?: boolean;
  needsAgentInstallation: boolean;
  suppressIdleGuide?: boolean;
  creatingComputer: boolean;
  installingAgent?: boolean;
  onInstallAgent(): void;
  onPreload(): void;
  onCancelAutoSend?(): void;
  installError?: string;
  onRetryInstall?(): void;
}) {
  const { t } = useDokodI18n();
  if (creatingComputer || installingAgent) return (
    <NoticeBanner className="chat-recovery" tone="syncing" required icon={<Spinner size={13} />} role="status">
      <span className="chat-recovery__text">{t(creatingComputer ? "assistant.setup.creatingComputer" : "assistant.setup.installingAgent")}</span>
      {onCancelAutoSend ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onCancelAutoSend}
        >
          {t("assistant.setup.cancelAutoSend")}
        </Button>
      ) : null}
    </NoticeBanner>
  );
  if (needsAgentInstallation && installError) return (
    <NoticeBanner className="chat-recovery" tone="danger" required icon={null}>
      <WorkbenchError
        layout="compact"
        className="flex-[1_1_180px]"
        message={installError}
        retryLabel={t("assistant.settings.retry")}
        onRetry={onRetryInstall}
      />
    </NoticeBanner>
  );
  if (needsAgentInstallation) {
    if (suppressIdleGuide) return null;
    return (
      <NoticeBanner className="chat-recovery" tone="info" icon={<AgentNavigationIcon size={14} filled aria-hidden />} role="status">

        <span className="chat-recovery__text">{t("assistant.setup.installAgentGuide")}</span>
        <Button
          type="button"
          size="sm"
          variant="default"
          onMouseEnter={() => void onPreload()}
          onFocus={() => void onPreload()}
          onClick={onInstallAgent}
        >
          {t("assistant.setup.installAgentAction")}
        </Button>
      </NoticeBanner>
    );
  }
  return null;
}
