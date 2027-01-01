import { useMemo } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { useDokodI18n } from "../../i18n";
import { AgentTimelineViewport } from "../../shared/chat/ChatLayout";
import { AgentConversationFlow } from "../../shared/chat/ConversationMessages";
import { AgentTranscriptNavigationProvider } from "../../shared/chat/transcriptNavigation";
import { projectDokodConversation } from "../../shared/chat/conversation";
import { useSurfaceBootReady } from "../../shared/useSurfaceBootReady";
import { ITaskTranscript } from "./application/taskTranscript";

export function TaskTranscriptPage({ onLogin }: { onLogin(): void }) {
  const { t } = useDokodI18n();
  const service = useService(ITaskTranscript);
  const { snapshot, loading, failure } = useSnapshot(service.store);
  const conversation = useMemo(() => snapshot && projectDokodConversation(snapshot), [snapshot]);
  // A task that is gone, or not this account's, is an answer; only a failed read is a failed page.
  useSurfaceBootReady(Boolean(snapshot || failure), !snapshot && failure === "retry");
  if (!conversation) {
    return <div className="m-auto grid justify-items-center gap-4 p-6" role="status">
      {loading ? t("agent.conversation.loadingLabel") : failure === "login"
        ? <Button onClick={onLogin}>{t("common.actions.signIn")}</Button>
        : t("common.commandPalette.previewUnavailable")}
      {failure === "retry" && <Button onClick={() => void service.load()}>{t("common.actions.retry")}</Button>}
    </div>;
  }
  return (
    <AgentTranscriptNavigationProvider>
      <AgentTimelineViewport>
        {snapshot?.hasMore && (
          <Button variant="ghost" className="dokod-load-older" disabled={loading} onClick={() => void service.load()}>
            {loading ? t("agent.conversation.loadingOlder") : failure
              ? t("agent.conversation.retryLoadOlder") : t("assistant.guest.loadOlder")}
          </Button>
        )}
        <AgentConversationFlow
          conversation={conversation}
          isLoading={false}
          loadingLabel={t("agent.conversation.loadingLabel")}
          empty={<p className="dokod-muted">{t("agent.conversation.empty")}</p>}
          minimalTimeline
          choicesDisabled
          loadMessageBody={(id, version) => service.loadBody(id, version)}
          labels={{
            toolCallsLabel: count => t("agent.conversation.toolCalls", { count }),
            thinkingLabel: t("agent.conversation.thinkingLabel"),
            processing: t("agent.conversation.processingDefault"),
          }}
        />
      </AgentTimelineViewport>
    </AgentTranscriptNavigationProvider>
  );
}
