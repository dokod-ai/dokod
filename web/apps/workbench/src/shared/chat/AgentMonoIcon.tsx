import { NavAgentsIcon } from "@dokod/ui-system/icons/system-icons";
import { normalizeAgentKey } from "./agentArtwork";
import antigravity from "./artwork/models/antigravity.svg";
import claude from "./artwork/models/claude-color.svg";
import grok from "./artwork/models/grok.svg";
import openai from "./artwork/models/openai.svg";

const marks: Readonly<Record<string, string>> = {
  codex: openai,
  "claude-code": claude,
  antigravity,
  grok,
};

/** The Agent's brand mark in the surrounding text color, for quiet metadata rows. */
export function AgentMonoIcon({
  agentKey,
  label,
  size,
}: {
  agentKey: string;
  label: string;
  size: number;
}) {
  const mark = marks[normalizeAgentKey(agentKey)];
  if (!mark) return <NavAgentsIcon size={size} title={label} className="shrink-0" />;
  return (
    <span
      role="img"
      aria-label={label}
      className="shrink-0 bg-current [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]"
      style={{
        width: size,
        height: size,
        maskImage: `url("${mark}")`,
        WebkitMaskImage: `url("${mark}")`,
      }}
    />
  );
}
