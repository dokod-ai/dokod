const assets: Record<string, string> = (() => {
  try {
    return import.meta.glob<string>("./artwork/*", {
      eager: true,
      query: "?url",
      import: "default",
    });
  } catch {
    return {};
  }
})();

const providers: Record<string, [string, string]> = {
  codex: ["Codex", "codex-solid-badge.svg"],
  "claude-code": ["Claude Code", "claude-code-solid-badge.svg"],
  antigravity: ["Antigravity", "antigravity-solid-badge.png"],
  grok: ["Grok Build", "grok-solid-badge.svg"],
};

export function normalizeAgentKey(key: string): string {
  const normalized = key
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-");
  const alias: Record<string, string> = {
    claude: "claude-code",
    agy: "antigravity",
  };
  return alias[normalized] ?? normalized;
}

export function resolveAgentArtwork(
  key: string,
  _variant: "tile" | "threadColorful" | "providerRail",
) {
  const [displayName, file] = providers[normalizeAgentKey(key)] ?? [
    key,
    "shared-agent.png",
  ];
  return {
    url: assets["./artwork/" + file]!,
    displayName,
    needsLightPlate: false,
    brandFilled: true,
  };
}

export function AgentAvatar({
  agentKey,
  label,
  size = 24,
}: {
  agentKey: string;
  label: string;
  size?: number;
}) {
  return (
    <img
      alt={label}
      width={size}
      height={size}
      className="shrink-0 rounded-md object-contain"
      src={resolveAgentArtwork(agentKey, "providerRail").url}
    />
  );
}

export const AgentTileAvatar = AgentAvatar;
