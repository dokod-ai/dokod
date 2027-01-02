const ROUTING_COLON_SUFFIX_RE =
  /:(?:batch|free|tee|exacto|nitro|floor|beta|extended)$/i;
const BEDROCK_VERSION_SUFFIX_RE = /-v\d+:\d+$/i;
const VENDOR_COLON_PREFIX_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,28}:\s+(.+)$/;
const SLASH_PREFIX_RE = /^~?(?:[^\s/]+\/)+(.+)$/;
const DOT_VENDOR_PREFIX_RE =
  /^(?:(?:us|eu|ap|global)\.)?(?:anthropic|meta|amazon|cohere|mistral|google|openai|deepseek)\./i;

const PAREN_NOISE_SUFFIX_RE =
  /\s*\((?:\d{4}-\d{2}-\d{2}|\d{2}-\d{4}|\d{8}|older\s+v\d+|batch|free|tee|preview|beta|experimental|exp|latest)\)\s*$/i;
const PAREN_GEMINI_SUBTITLE_RE = /\s*\(gemini\b[^)]*\)\s*$/i;
const CONTEXT_1M_RE = /(?:\[1m\]|\(\s*1m(?:\s+context)?\s*\))/gi;

const DATE_ISO_RE =
  /(?:^|[\s_-])202\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?=$|[\s_-])/g;
const DATE_YYYYMMDD_RE =
  /(?:^|[\s_-])202\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?=$|[\s_-])/g;
const DATE_MMYYYY_RE =
  /(?:^|[\s_-])(?:0[1-9]|1[0-2])-202\d(?=$|[\s_-])/g;
const TRAILING_SHORT_DATE_RE =
  /[\s_-]+(?:(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|2[3-9](?:0[1-9]|1[0-2]))$/;
const TRAILING_NOISE_WORD_RE =
  /[\s_-]+(?:latest|preview|experimental|exp|instruct|intl)$/i;
const EMBEDDED_PREVIEW_RE = /[\s_-]+preview(?=[\s_-]+)/gi;

const CLAUDE_TIER_FIRST_RE =
  /^claude[\s_-]+(opus|sonnet|haiku|fable)(?:[\s_-]+(.*))?$/i;
const CLAUDE_VERSION_FIRST_RE =
  /^claude[\s_-]+(\d+(?:[.-]\d+)?)[\s_-]+(opus|sonnet|haiku|fable)(?:[\s_-]+(.*))?$/i;
const CLAUDE_BARE_ALIAS_RE =
  /^(opus|sonnet|haiku|fable)(?:[\s_-]+(.*))?$/i;
const CLAUDE_GENERIC_RE = /^claude[\s_-]+(.+)$/i;

const ORCHESTRATOR_GEMINI_RE =
  /^(?:gemini[\s_-]+(?:(?:pro|flash|ultra)[\s_-]+)?)?orchestrator(?:\s*\((neon|carbon|argon|helium|hydrogen)\)|[\s_-]+(neon|carbon|argon|helium|hydrogen)(?:[\s_-]+(.*))?)$/i;
const GEMINI_RE = /^gemini[\s_-]+(.+)$/i;
const GPT_RE = /^gpt[\s_-]+(.+)$/i;
const CHATGPT_RE = /^chatgpt[\s_-]+(.+)$/i;
const O_SERIES_RE = /^(o[134])(?:[\s_-]+(.+))?$/i;
const CODEX_RE = /^codex(?:[\s_-]+(.+))?$/i;
const DEEPSEEK_RE = /^deepseek[\s_-]+(.+)$/i;

const KNOWN_SLUG_FAMILY_RE =
  /^(?:qwen\d*|qwq|glm|chatglm|kimi|moonshot|minimax|grok|hunyuan|hy\d+|hy-mt\d*|llama|mistral|codestral|mixtral|command|seed|solar|mimo|ernie|step|aion|cydonia|skyfall|inkling|pareto|flint)(?:[\s_.-]|$)/i;

const VERSION_ONLY_RE = /^\d+(?:\.\d+)?$/;
const DASH_VERSION_PAIR_RE = /^(\d+)-(\d+)(?=$|[\s_-])/;

const CANONICAL_TOKENS: Readonly<Record<string, string>> = {
  ai: "AI",
  aion: "Aion",
  air: "Air",
  alpha: "Alpha",
  argon: "Argon",
  astra: "Astra",
  carbon: "Carbon",
  chat: "Chat",
  chatglm: "ChatGLM",
  chimera: "Chimera",
  claude: "Claude",
  coder: "Coder",
  codestral: "Codestral",
  codex: "Codex",
  command: "Command",
  deepseek: "DeepSeek",
  ernie: "ERNIE",
  fable: "Fable",
  fast: "Fast",
  flash: "Flash",
  flashx: "FlashX",
  flint: "Flint",
  gemini: "Gemini",
  glm: "GLM",
  gpt: "GPT",
  grok: "Grok",
  guard: "Guard",
  haiku: "Haiku",
  helium: "Helium",
  hunyuan: "Hunyuan",
  hydrogen: "Hydrogen",
  image: "Image",
  inkling: "Inkling",
  kimi: "Kimi",
  large: "Large",
  legal: "Legal",
  light: "Light",
  lite: "Lite",
  llama: "Llama",
  luna: "Luna",
  maverick: "Maverick",
  max: "Max",
  mimo: "MiMo",
  mini: "Mini",
  minimax: "MiniMax",
  mistral: "Mistral",
  mixtral: "Mixtral",
  moonshot: "Moonshot",
  mopd: "MOPD",
  nano: "Nano",
  nemo: "Nemo",
  neon: "Neon",
  next: "Next",
  omni: "Omni",
  opus: "Opus",
  orchestrator: "Orchestrator",
  oss: "OSS",
  pareto: "Pareto",
  plus: "Plus",
  prime: "Prime",
  pro: "Pro",
  qwen: "Qwen",
  qwq: "QwQ",
  reasoner: "Reasoner",
  rp: "RP",
  scout: "Scout",
  seed: "Seed",
  slerp: "SLERP",
  small: "Small",
  sol: "Sol",
  solar: "Solar",
  sonnet: "Sonnet",
  spark: "Spark",
  step: "Step",
  tars: "TARS",
  tee: "TEE",
  terminus: "Terminus",
  terra: "Terra",
  turbo: "Turbo",
  turbos: "TurboS",
  ui: "UI",
  ultra: "Ultra",
  ultraspeed: "UltraSpeed",
  vision: "Vision",
  vl: "VL",
};

function collapseSpaces(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeDashedVersion(value: string): string {
  return value.replace(DASH_VERSION_PAIR_RE, "$1.$2");
}

function formatModelToken(token: string, preserveExistingCase: boolean): string {
  if (!token) return "";
  const lower = token.toLowerCase();
  if (lower in CANONICAL_TOKENS) {
    return CANONICAL_TOKENS[lower]!;
  }
  if (/^o[134]$/.test(lower)) {
    return lower;
  }
  if (/^\d+(?:\.\d+)?o$/.test(lower)) {
    return lower;
  }
  const qwenNum = /^qwen(\d+(?:\.\d+)?)$/.exec(lower);
  if (qwenNum) {
    return `Qwen${qwenNum[1]}`;
  }
  const hyNum = /^hy(\d+(?:\.\d+)?)$/.exec(lower);
  if (hyNum) {
    return `Hy${hyNum[1]}`;
  }
  if (/^(?:v\d+(?:\.\d+)?|r\d+[a-z\d]*|k\d+(?:\.\d+)?|m\d+(?:\.\d+)?|dt|mt\d+|a\d+[bm])$/.test(lower)) {
    return token.toUpperCase();
  }
  if (/^\d+(?:\.\d+)?[bmkv]$/.test(lower)) {
    return token.toUpperCase();
  }
  if (preserveExistingCase && /[A-Z]/.test(token)) {
    return token;
  }
  if (/^[a-z]/.test(token)) {
    return token[0]!.toUpperCase() + token.slice(1);
  }
  return token;
}

function formatTokenList(raw: string, preserveExistingCase: boolean): string {
  const normalized = raw
    .replace(/\bmulti-agent\b/gi, "Multi\u0000Agent")
    .replace(/\bui-tars\b/gi, "UI\u0000TARS")
    .replace(/\bhy-mt(\d+)\b/gi, "Hy\u0000MT$1")
    .replace(/\b([a-z])-plus\b/gi, "$1+");

  const parts = normalized.split(/[\s_-]+/).filter(Boolean);
  const formatted: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (part.includes("\u0000")) {
      formatted.push(part.replaceAll("\u0000", "-"));
      continue;
    }
    if (
      /^\d$/.test(part) &&
      i + 1 < parts.length &&
      /^\d$/.test(parts[i + 1]!) &&
      !/^\d/.test(parts[i - 1] ?? "")
    ) {
      formatted.push(`${part}.${parts[i + 1]}`);
      i += 1;
      continue;
    }
    formatted.push(formatModelToken(part, preserveExistingCase));
  }
  return formatted.join(" ");
}

function stripDatesAndNoise(input: string): string {
  let value = input;
  // Normalize 1M context annotations before stripping trailing parenthesized tags.
  value = value.replace(CONTEXT_1M_RE, " 1M");

  // Strip trailing parenthesized routing / date / redundant subtitle tags.
  let prev = "";
  while (prev !== value) {
    prev = value;
    const withoutParenNoise = value.replace(PAREN_NOISE_SUFFIX_RE, "").trim();
    if (withoutParenNoise) {
      value = withoutParenNoise;
    }
    const withoutGeminiSub = value.replace(PAREN_GEMINI_SUBTITLE_RE, "").trim();
    if (withoutGeminiSub && withoutGeminiSub.includes(" ")) {
      value = withoutGeminiSub;
    }
  }

  // Strip embedded or trailing date stamps (YYYY-MM-DD, YYYYMMDD, MM-YYYY).
  for (const re of [DATE_ISO_RE, DATE_YYYYMMDD_RE, DATE_MMYYYY_RE]) {
    const candidate = value.replace(re, "").replace(/^[\s_-]+|[\s_-]+$/g, "");
    if (candidate) {
      value = candidate;
    }
  }

  // Strip embedded "preview" qualifiers (e.g. "Gemini 3.1 Pro Preview Custom Tools").
  const withoutEmbeddedPreview = value.replace(EMBEDDED_PREVIEW_RE, "").trim();
  if (withoutEmbeddedPreview) {
    value = withoutEmbeddedPreview;
  }

  // Strip trailing 4-digit MMDD / MM-DD / YYMM release stamps and noisy qualifier words.
  prev = "";
  while (prev !== value) {
    prev = value;
    const withoutShortDate = value.replace(TRAILING_SHORT_DATE_RE, "").trim();
    if (withoutShortDate) {
      value = withoutShortDate;
    }
    const withoutNoiseWord = value.replace(TRAILING_NOISE_WORD_RE, "").trim();
    if (withoutNoiseWord) {
      value = withoutNoiseWord;
    }
  }

  return collapseSpaces(value);
}

/**
 * Formats a model display name or raw model ID into a concise, unambiguous
 * label used consistently across model pickers, cards, badges, and metadata
 * surfaces.
 */
export function formatCompactModelLabel(label: string, modelId?: string): string {
  const original = label.trim() || (modelId?.trim() ?? "");
  if (!original) return "";

  // Preserve generic non-model labels such as "Default" or "Auto".
  if (/^(?:default|auto)$/i.test(original)) {
    return original;
  }

  let value = original;

  // 1. Strip vendor / routing prefixes.
  const colonPrefix = VENDOR_COLON_PREFIX_RE.exec(value);
  if (colonPrefix?.[1]?.trim()) {
    value = colonPrefix[1].trim();
  }
  const slashPrefix = SLASH_PREFIX_RE.exec(value);
  if (slashPrefix?.[1]?.trim()) {
    value = slashPrefix[1].trim();
  }
  value = value.replace(DOT_VENDOR_PREFIX_RE, "");
  value = value.replace(/^~+/, "");

  // 2. Strip Bedrock version and colon routing suffixes (:batch, :free, :tee).
  value = value.replace(BEDROCK_VERSION_SUFFIX_RE, "");
  value = value.replace(ROUTING_COLON_SUFFIX_RE, "");

  // 3. Strip date stamps, parenthesized noise, and trailing qualifiers.
  value = stripDatesAndNoise(value);
  if (!value) return original;

  const hasSpaces = /\s/.test(value);

  // 4. Family-specific compact rules.
  const claudeTierFirst = CLAUDE_TIER_FIRST_RE.exec(value);
  if (claudeTierFirst) {
    const tier = formatModelToken(claudeTierFirst[1]!, false);
    const restRaw = claudeTierFirst[2]
      ? normalizeDashedVersion(claudeTierFirst[2])
      : "";
    const rest = restRaw ? formatTokenList(restRaw, hasSpaces) : "";
    return rest ? `${tier} ${rest}` : tier;
  }

  const claudeVersionFirst = CLAUDE_VERSION_FIRST_RE.exec(value);
  if (claudeVersionFirst) {
    const version = claudeVersionFirst[1]!.replace("-", ".");
    const tier = formatModelToken(claudeVersionFirst[2]!, false);
    const rest = claudeVersionFirst[3]
      ? formatTokenList(claudeVersionFirst[3], hasSpaces)
      : "";
    return rest ? `${tier} ${version} ${rest}` : `${tier} ${version}`;
  }

  const claudeBareAlias = CLAUDE_BARE_ALIAS_RE.exec(value);
  if (claudeBareAlias) {
    const tier = formatModelToken(claudeBareAlias[1]!, false);
    const restRaw = claudeBareAlias[2]
      ? normalizeDashedVersion(claudeBareAlias[2])
      : "";
    const rest = restRaw ? formatTokenList(restRaw, hasSpaces) : "";
    return rest ? `${tier} ${rest}` : tier;
  }

  const claudeGeneric = CLAUDE_GENERIC_RE.exec(value);
  if (claudeGeneric) {
    const rest = formatTokenList(
      normalizeDashedVersion(claudeGeneric[1]!),
      hasSpaces,
    );
    return rest ? `Claude ${rest}` : "Claude";
  }

  const orchestratorGemini = ORCHESTRATOR_GEMINI_RE.exec(value);
  if (orchestratorGemini) {
    const codename = formatModelToken(
      orchestratorGemini[1] || orchestratorGemini[2]!,
      false,
    );
    const rest = orchestratorGemini[3]
      ? formatTokenList(orchestratorGemini[3], hasSpaces)
      : "";
    return rest ? `Orchestrator (${codename}) ${rest}` : `Orchestrator (${codename})`;
  }

  const geminiMatch = GEMINI_RE.exec(value);
  if (geminiMatch) {
    const rest = formatTokenList(
      normalizeDashedVersion(geminiMatch[1]!),
      hasSpaces,
    );
    if (!rest) return "Gemini";
    // Avoid showing a naked version number such as "4" without a tier/codename.
    if (VERSION_ONLY_RE.test(rest)) {
      return `Gemini ${rest}`;
    }
    return rest;
  }

  const chatgptMatch = CHATGPT_RE.exec(value);
  if (chatgptMatch) {
    const tokens = formatTokenList(chatgptMatch[1]!, hasSpaces)
      .split(" ")
      .filter(Boolean);
    if (!tokens.length) return "ChatGPT";
    const [first, ...others] = tokens;
    if (/^\d+(?:\.\d+)?o?$/i.test(first!)) {
      const head = `ChatGPT-${first}`;
      return others.length ? `${head} ${others.join(" ")}` : head;
    }
    return `ChatGPT ${tokens.join(" ")}`;
  }

  const gptMatch = GPT_RE.exec(value);
  if (gptMatch) {
    const restRaw = gptMatch[1]!;
    const tokens = formatTokenList(restRaw, hasSpaces).split(" ").filter(Boolean);
    if (!tokens.length) return "GPT";
    const [first, ...others] = tokens;
    if (/^(?:\d+(?:\.\d+)?o?|oss)$/i.test(first!)) {
      if (others[0]?.toLowerCase() === "codex") {
        return tokens.join(" ");
      }
      const head = `GPT-${first}`;
      return others.length ? `${head} ${others.join(" ")}` : head;
    }
    return `GPT ${tokens.join(" ")}`;
  }

  const oSeriesMatch = O_SERIES_RE.exec(value);
  if (oSeriesMatch) {
    const head = oSeriesMatch[1]!.toLowerCase();
    if (!oSeriesMatch[2]) return head;
    const parts = oSeriesMatch[2]
      .split(/[\s_-]+/)
      .filter(Boolean)
      .map((part) => part.toLowerCase());
    return parts.length ? `${head}-${parts.join("-")}` : head;
  }

  const codexMatch = CODEX_RE.exec(value);
  if (codexMatch) {
    const rest = codexMatch[1]
      ? formatTokenList(codexMatch[1], hasSpaces)
      : "";
    return rest ? `Codex ${rest}` : "Codex";
  }

  const deepseekMatch = DEEPSEEK_RE.exec(value);
  if (deepseekMatch) {
    const strippedChat = deepseekMatch[1]!.replace(
      /^chat[\s_-]+(?=v\d)/i,
      "",
    );
    const rest = formatTokenList(strippedChat, hasSpaces);
    if (!rest) return "DeepSeek";
    if (VERSION_ONLY_RE.test(rest)) {
      return `DeepSeek ${rest}`;
    }
    return rest;
  }

  // 5. Other known model families (slug or display name) -> clean spacing & casing.
  if (KNOWN_SLUG_FAMILY_RE.test(value)) {
    const formatted = formatTokenList(value, hasSpaces);
    return formatted || original;
  }

  // 6. Display names with spaces: keep readable and clean up separator hyphens.
  if (hasSpaces) {
    return collapseSpaces(value) || original;
  }

  // 7. Unknown opaque custom model IDs (e.g. endpoint IDs, fine-tunes): preserve
  //    as-is after prefix/date cleanup so identifiers are never garbled.
  return value || original;
}

// Unknown namespaces and private endpoint IDs must survive the more permissive
// routing and date cleanup used for catalog search.
const MODEL_VENDOR_RE =
  /^(?:~?(?:native|openai|anthropic|google|google-ai-studio|x-ai|deepseek|qwen|z-ai|moonshotai|minimax|tencent)\/|(?:OpenAI|Anthropic|Google|xAI|DeepSeek|Qwen|Z\.ai|Moonshot AI|MiniMax|Tencent):\s*|(?:OpenAI|Anthropic|Google|xAI|Z\.ai|Moonshot AI|Tencent)\s+)/i;
const BRAND_PREFIX_RE =
  /^(?:(?:chatgpt|gpt|gemini|claude|deepseek|chatglm|glm|qwen|kimi|minimax|hunyuan|grok)[\s-]+|qwen(?=\d))/i;
const UNNAMED_MODEL_VERSION_RE = /^((?:default|auto) \()(.+)(\))$/i;

// A version or a generic tier alone (4, 5.5 Pro, 3.5 Flash) is ambiguous on
// cards without a catalog. Only strip the brand from identifiable model names.
const DISTINCT_MODEL_NAMES = [
  /^(?:opus|sonnet|haiku|fable)(?: \d+(?:\.\d+)*)?(?: 1M)?$/i,
  /^(?:\d+(?:\.\d+)* )?(?:astra|sol|luna|terra|neon|carbon|argon|helium|hydrogen|codex|orchestrator \(\w+\))$/i,
  /^\d+(?:\.\d+)*o?(?: (?:mini|nano|turbo|coder|codex|max|spark|vision|vl|fast|thinking|plus|air|chat|reasoning|\d+[bm]))+$/i,
  /^(?:\d+o|oss \d+b|[kmrv]\d+(?:\.\d+)*(?: (?:thinking|instruct|chat|turbo|pro|lite))?)$/i,
];

function distinctModelName(name: string): boolean {
  return DISTINCT_MODEL_NAMES.some(pattern => pattern.test(name));
}

/** Keep the brand for hover, assistive technology and collision detection,
 * including when the compact formatter already omitted it. */
export function fullModelLabel(label: string, modelId?: string): string {
  const original = label.trim() || modelId?.trim() || "";
  const name = original.replace(MODEL_VENDOR_RE, "").replace(DOT_VENDOR_PREFIX_RE, "");
  if (name.includes("/")) return original;
  if (!BRAND_PREFIX_RE.test(name)) {
    return /^(?:opus|sonnet|haiku|fable|orchestrator|codex|o[134])\b/i.test(name)
      ? formatCompactModelLabel(name)
      : original;
  }
  const compact = formatCompactModelLabel(name);
  const suffix = compact.replace(BRAND_PREFIX_RE, "");
  const generic = /^(?:\d+(?:\.\d+)*|chat|reasoner)(?: (?:pro|flash|lite|ultra|1m))*$/i.test(suffix);
  if (!generic && !distinctModelName(suffix)) return original;
  if (suffix !== compact) return compact;
  if (CLAUDE_GENERIC_RE.test(name)) return "Claude " + compact;
  if (GEMINI_RE.test(name)) return "Gemini " + compact;
  if (DEEPSEEK_RE.test(name)) return "DeepSeek " + compact;
  if (GPT_RE.test(name)) return "GPT-" + compact;
  return compact;
}

export function shortModelLabel(label: string): string {
  const unnamed = UNNAMED_MODEL_VERSION_RE.exec(label);
  if (unnamed) return unnamed[1]! + shortModelLabel(unnamed[2]!) + unnamed[3]!;
  const short = label.replace(BRAND_PREFIX_RE, "");
  return distinctModelName(short) ? short : label;
}

/** Always without the maker, even when only a version is left ("GPT-5.5" is "5.5"); show the full name on hover. */
export function brandlessModelLabel(label: string): string {
  const unnamed = UNNAMED_MODEL_VERSION_RE.exec(label);
  if (unnamed) return unnamed[1]! + brandlessModelLabel(unnamed[2]!) + unnamed[3]!;
  return label.replace(MODEL_VENDOR_RE, "").replace(BRAND_PREFIX_RE, "");
}

/** Compare the complete list before filtering so a search cannot hide a collision. */
export function distinctModelLabels(
  labels: readonly string[],
  display = shortModelLabel,
): Map<string, string> {
  const names = new Map<string, string>();
  const first = new Map<string, string>();
  for (const label of new Set(labels)) {
    const short = display(label);
    const key = short.toLowerCase();
    const other = first.get(key);
    if (other !== undefined && other !== label) {
      names.set(other, other);
      names.set(label, label);
    } else {
      first.set(key, label);
      names.set(label, short);
    }
  }
  return names;
}

const MODEL_VARIANT_SUFFIX_RE = /\s*(\[[^\]]*\])$/;
const UNNAMED_MODEL_RE = /^(?:default|auto)$/i;

/**
 * Whether a model ID names no version, such as "opus", "sonnet[1m]" or
 * "default": the Agent decides which version it currently stands for.
 */
export function isModelAlias(modelId: string): boolean {
  const base = modelId.trim().replace(MODEL_VARIANT_SUFFIX_RE, "");
  return base !== "" && !/\d/.test(base);
}

/**
 * Label of a selected model that names the version when the selection
 * is an alias and the versioned model is known: "opus" with "claude-opus-5-6"
 * reads "Claude Opus 5.6". Pass the catalog's `resolvedModel` for a selection and the
 * Run's `reportedModel` for what a Run used; without either the alias stays.
 */
export function formatVersionedModelLabel(
  label: string,
  modelId: string,
  versionedModel?: string,
  format = fullModelLabel,
): string {
  const compact = format(label, modelId);
  const versioned = versionedModel?.trim() ?? "";
  if (!versioned || !isModelAlias(modelId) || isModelAlias(versioned)) return compact;
  const variant = MODEL_VARIANT_SUFFIX_RE.exec(modelId.trim())?.[1] ?? "";
  const version = format(
    variant && !MODEL_VARIANT_SUFFIX_RE.test(versioned) ? `${versioned}${variant}` : versioned,
  );
  if (!UNNAMED_MODEL_RE.test(modelId.trim())) return version;
  const name = compact.replace(/\s*\([^)]*\)$/, "") || compact;
  return `${name} (${version})`;
}

/** The model reported for a Thread's current selection; empty when its latest Run used another one. */
export function threadReportedModel(thread: {
  readonly model?: string;
  readonly modelSourceId?: string;
  readonly latestRunModel?: {
    readonly model: string;
    readonly modelSourceId: string;
    readonly reportedModel?: string;
  };
}): string | undefined {
  const latest = thread.latestRunModel;
  return latest && latest.model === thread.model && latest.modelSourceId === thread.modelSourceId
    ? latest.reportedModel
    : undefined;
}

export interface ThreadDisplayModel {
  readonly model: string;
  readonly reasoningEffort: string;
  readonly reportedModel?: string;
}

/** Full label of a display model; empty when it names none. */
export function threadDisplayModelLabel({ model, reportedModel }: ThreadDisplayModel): string {
  return model ? formatVersionedModelLabel(model, model, reportedModel) : "";
}

/**
 * Resolves the model displayed on task cards, hover peeks, Live Wall task nodes,
 * and referenced task rows. Uses the last started Run's frozen model once a Run
 * has started; falls back to the Thread's configured model before the first Run
 * starts (queued or failed to start).
 */
export function resolveThreadDisplayModel(
  thread:
    | {
        readonly model?: string;
        readonly reasoningEffort?: string;
        readonly latestRunModel?: {
          readonly model: string;
          readonly reasoningEffort?: string;
          readonly reportedModel?: string;
        };
      }
    | null
    | undefined,
): ThreadDisplayModel {
  const latest = thread?.latestRunModel;
  if (latest?.model?.trim()) {
    return {
      model: latest.model,
      reasoningEffort: latest.reasoningEffort || "",
      reportedModel: latest.reportedModel,
    };
  }
  return {
    model: thread?.model?.trim() || "",
    reasoningEffort: thread?.reasoningEffort?.trim() || "",
    reportedModel: undefined,
  };
}
