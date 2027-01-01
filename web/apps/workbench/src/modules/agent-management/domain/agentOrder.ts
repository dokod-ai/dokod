import type { AgentCatalogEntry } from "./models";

export function compareAgentKeys(
  left: string,
  right: string,
  catalog?: readonly AgentCatalogEntry[],
): number {
  if (catalog && catalog.length > 0) {
    const leftIndex = catalog.findIndex((entry) => entry.agentKey === left);
    const rightIndex = catalog.findIndex((entry) => entry.agentKey === right);
    const leftOrder = leftIndex >= 0 ? leftIndex : catalog.length;
    const rightOrder = rightIndex >= 0 ? rightIndex : catalog.length;
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
  }
  return left.localeCompare(right);
}

const agentFallbackLabels: Readonly<Record<string, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
  grok: "Grok Build",
};

export function agentDisplayName(
  agentKey: string,
  reportedName?: string,
  catalog?: readonly AgentCatalogEntry[],
): string {
  const catalogName = catalog?.find((entry) => entry.agentKey === agentKey)?.displayName;
  return reportedName || catalogName || agentFallbackLabels[agentKey] || agentKey;
}
