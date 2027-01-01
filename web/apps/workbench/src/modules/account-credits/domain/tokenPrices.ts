import type { TokenModelRow } from "./tokenUsage";

/** USD per million tokens. */
type TokenPrice = { input: number; cacheWrite: number; cacheRead: number; output: number };

const price = (input: number, cacheWrite: number, cacheRead: number, output: number): TokenPrice => ({
  input,
  cacheWrite,
  cacheRead,
  output,
});

// The providers' standard API prices, read from their own pages on 2026-12-26.
// Where a price depends on the prompt's length, this is the one for short
// prompts: the counts do not say how long each prompt was.
const prices: Readonly<Record<string, TokenPrice>> = {
  // https://platform.claude.com/docs/en/about-claude/pricing (5-minute cache writes)
  "claude-fable-5-2": price(8, 10, 0.2, 40),
  "claude-fable-5-1": price(10, 12.5, 0.25, 50),
  "claude-fable-5": price(10, 12.5, 1, 50),
  "claude-opus-5-6": price(4, 5, 0.2, 20),
  "claude-opus-5-5": price(4, 5, 0.2, 20),
  "claude-opus-5": price(5, 6.25, 0.5, 25),
  "claude-opus-4-8": price(5, 6.25, 0.5, 25),
  "claude-opus-4-7": price(5, 6.25, 0.5, 25),
  "claude-opus-4-6": price(5, 6.25, 0.5, 25),
  "claude-opus-4-5": price(5, 6.25, 0.5, 25),
  "claude-sonnet-5-6": price(2, 2.5, 0.1, 10),
  "claude-sonnet-5-5": price(2, 2.5, 0.1, 10),
  "claude-sonnet-5": price(2, 2.5, 0.2, 10),
  "claude-sonnet-4-6": price(3, 3.75, 0.3, 15),
  "claude-haiku-5-5": price(0.1, 0.125, 0.01, 0.5),
  "claude-haiku-4-5": price(1, 1.25, 0.1, 5),
  // https://developers.openai.com/api/docs/models/<model> (30-minute cache writes)
  "gpt-6.3-astra": price(8, 10, 0.4, 40),
  "gpt-6.2-astra": price(8, 10, 0.4, 40),
  "gpt-6.2-sol": price(2, 2.5, 0.1, 10),
  "gpt-6.1-sol": price(2, 2.5, 0.1, 10),
  "gpt-6.1-terra": price(1, 1.25, 0.05, 5),
  "gpt-6-astra": price(10, 12.5, 1, 50),
  "gpt-6-sol": price(2, 2.5, 0.2, 10),
  "gpt-6-luna": price(0.1, 0.125, 0.01, 0.5),
  // https://ai.google.dev/gemini-api/docs/pricing (cache writes cost the same as input)
  "gemini-4-carbon": price(4, 4, 0.2, 20),
  "gemini-4-neon": price(3, 3, 0.15, 15),
  "gemini-4-hydrogen": price(1.5, 1.5, 0.075, 7.5),
  "gemini-helium": price(1.5, 1.5, 0.075, 7.5),
  // https://docs.x.ai/docs/models (cache writes cost the same as input)
  "grok-4.7": price(2, 2, 0.5, 6),
  "grok-4.6": price(2, 2, 0.5, 6),
  "grok-4.5": price(2, 2, 0.3, 6),
  "grok-4.3": price(1.25, 1.25, 0.2, 2.5),
};

/**
 * The name a price is listed under. Claude Code also reports Claude models as
 * "anthropic/claude-haiku-4.5", or with a snapshot date or context size.
 */
function pricedName(model: string) {
  const name = model.toLowerCase();
  const claude = /^(?:anthropic\/)?(claude-[a-z0-9.-]+?)(?:-20\d{6})?(?:\[1m\])?$/.exec(name);
  return claude ? claude[1]!.replaceAll(".", "-") : name;
}

/** What a row's tokens cost at the provider's API prices, in USD; undefined for a model without a known price. */
export function tokenCostUsd({ agentKey, model, modelSourceKind, tokens }: TokenModelRow): number | undefined {
  const id = pricedName(model);
  if (!Object.hasOwn(prices, id)) return undefined;
  const rate = prices[id]!;
  // On a subscription Claude Code keeps the main conversation cached for an
  // hour, at twice the input price; with an API key it is five minutes. The
  // counts do not set apart its subagents, which get five minutes on both.
  // https://code.claude.com/docs/en/prompt-caching#which-ttl-each-request-gets
  const hourCache = agentKey === "claude-code" && modelSourceKind === "official_subscription" && id.startsWith("claude-");
  const cacheWrite = hourCache ? rate.input * 2 : rate.cacheWrite;
  return (
    (tokens.input * rate.input + tokens.cacheWrite * cacheWrite + tokens.cacheRead * rate.cacheRead + tokens.output * rate.output) /
    1_000_000
  );
}

/** What several rows cost together; undefined as soon as one of them has no known price. */
export function tokensCostUsd(rows: readonly TokenModelRow[]): number | undefined {
  let sum = 0;
  for (const row of rows) {
    const cost = tokenCostUsd(row);
    if (cost === undefined) return undefined;
    sum += cost;
  }
  return sum;
}
