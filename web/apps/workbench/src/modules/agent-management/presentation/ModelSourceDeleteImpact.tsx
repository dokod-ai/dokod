import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Badge } from "@dokod/ui-system/components/badge";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { LaptopLinedIcon } from "@dokod/ui-system/icons/system-icons";
import {
  computerTitle,
  IComputerDirectory,
  isLocalComputer,
} from "../../computer-directory/contract";
import { AgentAvatar } from "../../../shared/chat/agentArtwork";
import { CloudComputerIcon } from "../../../shared/WorkbenchSurfaceIcons";

export interface AffectedAgent {
  readonly agentKey: string;
  readonly label: string;
  readonly computerIds: readonly string[];
}

/** The Agents a model source deletion unbinds, each with the computers it runs on. */
export function ModelSourceDeleteImpact({ agents }: { agents: readonly AffectedAgent[] }) {
  const { computers } = useSnapshot(useService(IComputerDirectory).store).directory;
  return (
    <ul className="dokod-source-delete-impact">
      {agents.map((agent) => (
        <li key={agent.agentKey} className="dokod-source-delete-impact__row">
          <span className="dokod-source-delete-impact__agent">
            <AgentAvatar agentKey={agent.agentKey} label="" size={16} />
            <span>{agent.label}</span>
          </span>
          <span className="dokod-source-delete-impact__computers">
            {agent.computerIds.map((computerId) => {
              const computer = computers.find((item) => item.computerId === computerId);
              const name = computerTitle(computer ?? { computerId }, computers);
              const Icon =
                computer && isLocalComputer(computer.kind) ? LaptopLinedIcon : CloudComputerIcon;
              return (
                <OverflowTooltip key={computerId} label={name} targetSelector=".truncate">
                  <Badge variant="outline" className="max-w-full">
                    <Icon aria-hidden size={12} className="shrink-0" />
                    <span className="truncate">{name}</span>
                  </Badge>
                </OverflowTooltip>
              );
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}
