import type { AccountTokenUsage, AccountTokenUsageEntry, TokenCounts } from "@dokod/sdk";

export type TokenPeriod = 7 | 30;
export type TokenModelRow = Omit<AccountTokenUsageEntry, "date">;
export type TokenDay = { date: string; tokens: TokenCounts; total: number };

const none: TokenCounts = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
const add = (a: TokenCounts, b: TokenCounts): TokenCounts => ({
  input: a.input + b.input,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  cacheRead: a.cacheRead + b.cacheRead,
  output: a.output + b.output,
});

/** Input the model read for the first time, what was written to a cache included. */
export const newInputTokens = (t: TokenCounts) => t.input + t.cacheWrite;
export const totalTokens = (t: TokenCounts) => newInputTokens(t) + t.cacheRead + t.output;

/** The share of the input that was read from a cache; undefined without input. */
export function cacheHitRate(t: TokenCounts) {
  const input = newInputTokens(t) + t.cacheRead;
  return input > 0 ? t.cacheRead / input : undefined;
}

export const sumTokens = (rows: readonly { tokens: TokenCounts }[]) => rows.reduce((sum, row) => add(sum, row.tokens), none);

/** One row per model of one Agent on one kind of source, most tokens first. */
export function tokensByModel(entries: readonly AccountTokenUsageEntry[]): TokenModelRow[] {
  const rows = new Map<string, TokenModelRow>();
  for (const { agentKey, model, modelSourceKind, tokens } of entries) {
    const key = JSON.stringify([agentKey, model, modelSourceKind]);
    rows.set(key, { agentKey, model, modelSourceKind, tokens: add(rows.get(key)?.tokens ?? none, tokens) });
  }
  return [...rows.values()].sort((a, b) => totalTokens(b.tokens) - totalTokens(a.tokens));
}

/** Every day of the period, days without usage included, oldest first. */
export function tokensByDay({ firstDate, lastDate, entries }: AccountTokenUsage): TokenDay[] {
  const days: TokenDay[] = [];
  // Both are calendar dates, so stepping in UTC never skips or repeats one.
  for (let at = Date.parse(firstDate); at <= Date.parse(lastDate); at += 86_400_000) {
    const date = new Date(at).toISOString().slice(0, 10);
    const tokens = sumTokens(entries.filter(entry => entry.date === date));
    days.push({ date, tokens, total: totalTokens(tokens) });
  }
  return days;
}
