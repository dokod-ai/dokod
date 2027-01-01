import type { AccountTokenUsageEntry, TokenCounts } from "@dokod/sdk";
import { tokenCostUsd, tokensCostUsd } from "./tokenPrices";
import { sumTokens, tokensByModel, totalTokens, type TokenModelRow } from "./tokenUsage";

export type TokenAgentRow = {
  agentKey: string;
  tokens: TokenCounts;
  /** Undefined as soon as one of the models has no known price. */
  cost: number | undefined;
  /** Distinct models; one used through two kinds of source counts once. */
  modelCount: number;
  models: readonly TokenModelRow[];
};

/** Models without a known price count as nothing here, so this only decides the order and is never shown. */
const pricedCost = (rows: readonly TokenModelRow[]) => rows.reduce((sum, row) => sum + (tokenCostUsd(row) ?? 0), 0);

const byCost = (a: readonly TokenModelRow[], b: readonly TokenModelRow[]) =>
  pricedCost(b) - pricedCost(a) || totalTokens(sumTokens(b)) - totalTokens(sumTokens(a));

/** One row per Agent with its models, both by cost, highest first. */
export function tokensByAgent(entries: readonly AccountTokenUsageEntry[]): TokenAgentRow[] {
  const agents = new Map<string, TokenModelRow[]>();
  for (const row of tokensByModel(entries)) {
    const models = agents.get(row.agentKey);
    if (models) models.push(row);
    else agents.set(row.agentKey, [row]);
  }
  return [...agents]
    .map(([agentKey, models]) => ({
      agentKey,
      tokens: sumTokens(models),
      cost: tokensCostUsd(models),
      modelCount: new Set(models.map(row => row.model)).size,
      models: models.sort((a, b) => byCost([a], [b])),
    }))
    .sort((a, b) => byCost(a.models, b.models));
}
