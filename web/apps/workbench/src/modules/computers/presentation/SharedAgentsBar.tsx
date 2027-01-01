import { Button } from "@dokod/ui-system/components/button";
import { NoticeBanner } from "../../../shared/NoticeBanner";
import { useId, useState } from "react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloudLinedIcon,
  LaptopLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { AgentTileAvatar } from "../../../shared/chat/agentArtwork";
import type { SharedAgents } from "../domain/sharedAgents";

const STACKED_AVATARS = 3;

/** The page's one statement that installed Agents work on every computer; opens to show where each is installed. */
export function SharedAgentsBar({
  agents,
  labelOf,
  hostOf,
}: {
  agents: SharedAgents;
  labelOf(agentKey: string): string;
  hostOf(computerId: string): { readonly name: string; readonly local: boolean };
}) {
  const { t } = useDokodI18n();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const count = agents.agentKeys.length;
  const hiddenCount = count - STACKED_AVATARS;
  const Chevron = open ? ChevronUpIcon : ChevronDownIcon;

  return (
    <NoticeBanner tone="info" data-testid="shared-agents-bar">
      <div className="chat-recovery__text">
        <div className="dokod-shared-agents__summary">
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
        </div>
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
                      <span className="dokod-shared-agents__host-name">
                        <HostIcon aria-hidden size={16} />
                        <span>{t("agent.unifiedPage.sharedAgentsInstalledOn", { computer: name })}</span>
                      </span>
                      <span className="dokod-shared-agents__host-agents">
                        {host.agentKeys.map((agentKey) => (
                          <span key={agentKey} className="dokod-shared-agents__agent">
                            <span className="dokod-agent-avatar-ring">
                              <AgentTileAvatar agentKey={agentKey} label={labelOf(agentKey)} size={20} />
                            </span>
                            {labelOf(agentKey)}
                          </span>
                        ))}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      </div>
      <div className="chat-recovery__actions">
        <Button type="button" variant="outline" size="xs" aria-expanded={open} aria-controls={listId}
          onClick={() => setOpen(value => !value)}>
          {t(open ? "common.actions.collapse" : "common.chat.recovery.viewSources")}
          <Chevron aria-hidden size={14} className="dokod-shared-agents__chevron" />
        </Button>
      </div>
    </NoticeBanner>
  );
}
