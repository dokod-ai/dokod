import "./environment.css";
import { memo } from "react";
import { useDokodI18n } from "../../../i18n";
import type {
  AgentManagementService,
  AssistantRouterAgents,
} from "../../agent-management/contract";
import { UnifiedAgentWorkspacePage } from "./unifiedAgentWorkspaceLazy";

/** Full-width surface container for the Computers & Agents card page. */
export const EnvironmentSurface = memo(function EnvironmentSurface({
  management,
  onAskAssistant,
  onOpenAssistantSettings,
  assistantRouterAgents,
}: {
  management: AgentManagementService;
  onOpenAssistantSettings?: () => void;
  onAskAssistant?(prompt: string): void;
  assistantRouterAgents?: AssistantRouterAgents | null;
}) {
  const { t } = useDokodI18n();
  return (
    <section
      className="dokod-environment"
      aria-label={t("agent.navigation.labels.unifiedAgentComputers")}
    >
      <UnifiedAgentWorkspacePage
        management={management}
        onAskAssistant={onAskAssistant}
        onOpenAssistantSettings={onOpenAssistantSettings}
        assistantRouterAgents={assistantRouterAgents}
      />
    </section>
  );
});
