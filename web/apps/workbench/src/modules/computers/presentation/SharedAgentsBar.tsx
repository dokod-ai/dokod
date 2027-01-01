import { NoticeBanner } from "../../../shared/NoticeBanner";
import { useId, useState } from "react";
import {
  ChevronDownIcon,
  CloudLinedIcon,
  LaptopLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { useDokodI18n } from "../../../i18n";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import { formatPlanBadge, isAccentPlan } from "../../agent-management/contract";
import type { SharedAgents } from "../domain/sharedAgents";

const STACKED_AVATARS = 3;

/** The page's one statement that installed Agents work on every computer; opens to show where each is installed and to take the reader there. */
export function SharedAgentsBar({
  agents,
  labelOf,
  hostOf,
  planOf,
  onLocateHost,
  onLocateAgent,
}: {
  agents: SharedAgents;
  labelOf(agentKey: string): string;
  hostOf(computerId: string): { readonly name: string; readonly local: boolean };
  planOf?(computerId: string, agentKey: string): string;
  onLocateHost(computerId: string): void;
  onLocateAgent(computerId: string, agentKey: string): void;
}) {
  const { t } = useDokodI18n();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const count = agents.count;
  const hiddenCount = agents.agentKeys.length - STACKED_AVATARS;

  return (
    <NoticeBanner
      tone="info"
      icon={null}
      dismissible={false}
      className="dokod-shared-agents"
      data-testid="shared-agents-bar"
    >
      <div className="dokod-shared-agents__body">
        <button
          type="button"
          className="dokod-shared-agents__summary"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            playUiSound("tick");
            setOpen((value) => !value);
          }}
        >
          <span className="dokod-shared-agents__stack" aria-hidden="true">
            {agents.agentKeys.slice(0, STACKED_AVATARS).map((agentKey) => (
              <span key={agentKey} className="dokod-agent-avatar-ring">
                <AgentTileAvatar agentKey={agentKey} label={labelOf(agentKey)} size={22} />
              </span>
            ))}
            {hiddenCount > 0 ? (
              <span className="dokod-shared-agents__more">+{hiddenCount}</span>
            ) : null}
          </span>
          <span className="dokod-shared-agents__label">
            {t(
              agents.someOffline
                ? "agent.unifiedPage.sharedAgentsOnline"
                : "agent.unifiedPage.sharedAgentsAll",
              { count },
            )}
          </span>
          <span className="dokod-shared-agents__toggle" aria-hidden="true">
            <ChevronDownIcon aria-hidden size={14} className="dokod-shared-agents__chevron size-3.5" />
          </span>
        </button>
        <div id={listId} className="dokod-reveal-grid" data-open={open} inert={!open}>
          <div className="dokod-reveal-clip">
            <div className="dokod-shared-agents__details">
              <p className="dokod-shared-agents__note">{t("agent.unifiedPage.sharedAgentsNote")}</p>
              <ul className="dokod-shared-agents__hosts">
                {agents.hosts.map((host) => {
                  const { name, local } = hostOf(host.computerId);
                  const HostIcon = local ? LaptopLinedIcon : CloudLinedIcon;
                  return (
                    <li key={host.computerId} className="dokod-shared-agents__host">
                      <button
                        type="button"
                        className="dokod-shared-agents__host-name"
                        onClick={() => {
                          playUiSound("tick");
                          onLocateHost(host.computerId);
                        }}
                      >
                        <HostIcon aria-hidden size={16} />
                        <span>{t("agent.unifiedPage.sharedAgentsInstalledOn", { computer: name })}</span>
                      </button>
                      <span className="dokod-shared-agents__host-agents">
                        {host.agentKeys.map((agentKey) => {
                          const planLabel = formatPlanBadge(planOf?.(host.computerId, agentKey) ?? "");
                          return (
                            <button
                              key={agentKey}
                              type="button"
                              className="dokod-shared-agents__agent"
                              onClick={() => {
                                playUiSound("tick");
                                onLocateAgent(host.computerId, agentKey);
                              }}
                            >
                              <span className="dokod-agent-avatar-ring">
                                <AgentTileAvatar agentKey={agentKey} label={labelOf(agentKey)} size={20} />
                              </span>
                              <span>{labelOf(agentKey)}</span>
                              {planLabel ? (
                                <span
                                  data-testid="shared-agent-plan"
                                  data-tier={isAccentPlan(planLabel) ? "accent" : undefined}
                                  className="dokod-agent-plan-pill"
                                >
                                  {planLabel}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </NoticeBanner>
  );
}
