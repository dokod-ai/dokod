import type { BuiltinSkillIconId, PromptSlashCommand } from "./promptTypes";

export interface RawBuiltinSkillInput {
  readonly key: string;
  readonly name?: string;
  readonly description?: string;
}

export const OFFICIAL_SKILL_SHOWCASE_SPECS = [
  {
    id: "cloud-browser-qa",
    icon: "browser",
    candidateSlugs: ["dokod-browser"],
    fallbackSlug: "dokod-browser",
    titleKey: "common.chat.composer.slash.officialSkills.cloud-browser-qa.title",
    descriptionKey: "common.chat.composer.slash.officialSkills.cloud-browser-qa.description",
    keywordsKey: "common.chat.composer.slash.officialSkills.cloud-browser-qa.keywords",
    staticAliases: ["dokod-browser", "browser", "testing", "test", "qa", "e2e", "web", "preview", "console", "mobile"],
  },
  {
    id: "cross-model-review",
    icon: "review",
    candidateSlugs: ["dokod-code-review"],
    fallbackSlug: "dokod-code-review",
    titleKey: "common.chat.composer.slash.officialSkills.cross-model-review.title",
    descriptionKey: "common.chat.composer.slash.officialSkills.cross-model-review.description",
    keywordsKey: "common.chat.composer.slash.officialSkills.cross-model-review.keywords",
    staticAliases: ["dokod-code-review", "code-review", "review", "pr", "diff", "audit", "p0", "p1"],
  },
  {
    id: "ui-visual-polish",
    icon: "visual",
    candidateSlugs: ["dokod-ui-visual"],
    fallbackSlug: "dokod-ui-visual",
    titleKey: "common.chat.composer.slash.officialSkills.ui-visual-polish.title",
    descriptionKey: "common.chat.composer.slash.officialSkills.ui-visual-polish.description",
    keywordsKey: "common.chat.composer.slash.officialSkills.ui-visual-polish.keywords",
    staticAliases: ["dokod-ui-visual", "ui-visual", "ui", "ux", "visual", "design", "figma", "theme", "dark", "light", "prototype"],
  },
  {
    id: "mac-desktop-control",
    icon: "mac",
    candidateSlugs: ["dokod-computer-use"],
    fallbackSlug: "dokod-computer-use",
    titleKey: "common.chat.composer.slash.officialSkills.mac-desktop-control.title",
    descriptionKey: "common.chat.composer.slash.officialSkills.mac-desktop-control.description",
    keywordsKey: "common.chat.composer.slash.officialSkills.mac-desktop-control.keywords",
    staticAliases: ["dokod-computer-use", "computer-use", "mac", "macos", "desktop", "xcode", "ios", "simulator", "gui"],
  },
  {
    id: "inline-interactive-board",
    icon: "board",
    candidateSlugs: ["dokod-inline-html"],
    fallbackSlug: "dokod-inline-html",
    titleKey: "common.chat.composer.slash.officialSkills.inline-interactive-board.title",
    descriptionKey: "common.chat.composer.slash.officialSkills.inline-interactive-board.description",
    keywordsKey: "common.chat.composer.slash.officialSkills.inline-interactive-board.keywords",
    staticAliases: ["dokod-inline-html", "inline-html", "html", "svg", "canvas", "chart", "diagram", "flowchart", "architecture", "dashboard", "board"],
  },
  {
    id: "deep-bug-fix",
    icon: "bugfix",
    candidateSlugs: ["dokod-debug"],
    fallbackSlug: "dokod-debug",
    titleKey: "common.chat.composer.slash.officialSkills.deep-bug-fix.title",
    descriptionKey: "common.chat.composer.slash.officialSkills.deep-bug-fix.description",
    keywordsKey: "common.chat.composer.slash.officialSkills.deep-bug-fix.keywords",
    staticAliases: ["dokod-debug", "debug", "diagnose", "bug-fix", "bug", "fix", "root-cause", "regression", "worktree", "crash"],
  },
] as const satisfies readonly {
  readonly id: string;
  readonly icon: BuiltinSkillIconId;
  readonly candidateSlugs: readonly string[];
  readonly fallbackSlug: string;
  readonly titleKey: string;
  readonly descriptionKey: string;
  readonly keywordsKey: string;
  readonly staticAliases: readonly string[];
}[];

/**
 * Default-on general SOP skills hidden from the curated showcase browse list.
 * Backend auto-triggering stays intact, and explicit slug searches still surface them.
 */
export const HIDDEN_BUILTIN_SKILL_KEYS: ReadonlySet<string> = new Set([
  "dokod-architect",
  "dokod-disk-cleanup",
  "dokod-perf",
  "dokod-pr",
  "dokod-prototype",
  "dokod-tdd",
]);

export const BUILTIN_DEV_SKILL_DESCRIPTION_KEYS = {
  "dokod-architect": "common.chat.composer.slash.builtinSkillDescriptions.dokod-architect",
  "dokod-code-review": "common.chat.composer.slash.builtinSkillDescriptions.dokod-code-review",
  "dokod-computer-use": "common.chat.composer.slash.builtinSkillDescriptions.dokod-computer-use",
  "dokod-debug": "common.chat.composer.slash.builtinSkillDescriptions.dokod-debug",
  "dokod-disk-cleanup": "common.chat.composer.slash.builtinSkillDescriptions.dokod-disk-cleanup",
  "dokod-perf": "common.chat.composer.slash.builtinSkillDescriptions.dokod-perf",
  "dokod-pr": "common.chat.composer.slash.builtinSkillDescriptions.dokod-pr",
  "dokod-prototype": "common.chat.composer.slash.builtinSkillDescriptions.dokod-prototype",
  "dokod-tdd": "common.chat.composer.slash.builtinSkillDescriptions.dokod-tdd",
  "dokod-ui-visual": "common.chat.composer.slash.builtinSkillDescriptions.dokod-ui-visual",
} as const;

export type BuiltinDevSkillKey = keyof typeof BUILTIN_DEV_SKILL_DESCRIPTION_KEYS;

function translateOrFallback(
  key: string,
  fallback: string,
  translate: (key: string) => string,
): string {
  const translated = translate(key).trim();
  if (!translated || translated === key) {
    return fallback;
  }
  return translated;
}

/**
 * Resolves a localized concise description for known built-in dev Skills while
 * gracefully falling back to the raw description provided by the server/SKILL.md.
 */
export function localizeBuiltinSkillDescription(
  skillKey: string,
  fallbackDescription: string,
  translate: (key: string) => string,
): string {
  const normalized = skillKey.trim().toLocaleLowerCase() as BuiltinDevSkillKey;
  const i18nKey = BUILTIN_DEV_SKILL_DESCRIPTION_KEYS[normalized];
  if (!i18nKey) {
    return fallbackDescription;
  }
  return translateOrFallback(i18nKey, fallbackDescription, translate);
}

/**
 * Projects raw backend built-in Skills into the curated 6-item Official Showcase:
 * - Maps each showcase slot to the highest-priority backend skill when present,
 *   or fills a frontend preset slot backed by a runnable skill slug when absent;
 * - Keeps composable built-in skills (`dokod-architect`, `dokod-perf`, etc.) hidden from default browse
 *   while allowing explicit slug searches to surface them;
 * - Preserves any future uncategorized backend built-in skills afterward.
 */
export function buildCuratedBuiltinSkillCommands(input: {
  builtinSkills: readonly RawBuiltinSkillInput[];
  translate: (key: string) => string;
  compareLabels?: (a: string, b: string) => number;
}): PromptSlashCommand[] {
  const { builtinSkills, translate, compareLabels } = input;
  const rawByKey = new Map<string, RawBuiltinSkillInput>();
  for (const skill of builtinSkills) {
    const key = skill.key.trim();
    if (!key) continue;
    const lowerKey = key.toLocaleLowerCase();
    if (!rawByKey.has(lowerKey)) {
      rawByKey.set(lowerKey, skill);
    }
  }

  const consumedKeys = new Set<string>();
  const showcaseCommands: PromptSlashCommand[] = [];

  for (const spec of OFFICIAL_SKILL_SHOWCASE_SPECS) {
    let matched: RawBuiltinSkillInput | undefined;
    for (const candidate of spec.candidateSlugs) {
      const normalized = candidate.toLocaleLowerCase();
      consumedKeys.add(normalized);
      if (!matched && rawByKey.has(normalized)) {
        matched = rawByKey.get(normalized);
      }
    }

    const resolvedSlug = matched?.key.trim() || spec.fallbackSlug;
    const fallbackTitle = matched?.name?.trim() || resolvedSlug;
    const fallbackDescription = matched
      ? localizeBuiltinSkillDescription(
          resolvedSlug,
          matched.description?.trim() || "",
          translate,
        )
      : "";
    const title = translateOrFallback(spec.titleKey, fallbackTitle, translate);
    const description = translateOrFallback(
      spec.descriptionKey,
      fallbackDescription,
      translate,
    );
    const localizedKeywords = translateOrFallback(spec.keywordsKey, "", translate);

    const searchTerms = new Set<string>();
    for (const alias of spec.staticAliases) {
      searchTerms.add(alias);
    }
    searchTerms.add(resolvedSlug);
    if (matched?.name?.trim()) {
      searchTerms.add(matched.name.trim());
    }
    if (localizedKeywords) {
      searchTerms.add(localizedKeywords);
    }

    showcaseCommands.push({
      id: spec.id,
      name: resolvedSlug,
      label: title,
      description,
      inputHint: "",
      kind: "builtin-skill",
      icon: spec.icon,
      searchKeywords: Array.from(searchTerms).join(" "),
    });
  }

  const extraCommands: PromptSlashCommand[] = [];
  const hiddenCommands: PromptSlashCommand[] = [];

  for (const [lowerKey, skill] of rawByKey.entries()) {
    if (consumedKeys.has(lowerKey)) continue;
    const key = skill.key.trim();
    const label = skill.name?.trim() || key;
    const rawDescription = skill.description?.trim() || "";
    const command: PromptSlashCommand = {
      name: key,
      label,
      description: localizeBuiltinSkillDescription(key, rawDescription, translate),
      inputHint: "",
      kind: "builtin-skill",
      ...(HIDDEN_BUILTIN_SKILL_KEYS.has(lowerKey)
        ? { hiddenUnlessExplicitSearch: true }
        : {}),
    };
    if (command.hiddenUnlessExplicitSearch) {
      hiddenCommands.push(command);
    } else {
      extraCommands.push(command);
    }
  }

  if (compareLabels && extraCommands.length > 1) {
    extraCommands.sort((a, b) =>
      compareLabels(a.label || a.name, b.label || b.name),
    );
  }

  return [...showcaseCommands, ...extraCommands, ...hiddenCommands];
}

export interface PromptMentionTrigger {
  prefix: "@";
  query: string;
  start: number;
  length: number;
}

export interface PromptSlashTrigger {
  prefix: "/" | "$";
  query: string;
  start: number;
  length: number;
  atStart: boolean;
}

/** Matches a trailing `@query` at the start of input or after whitespace, punctuation, or an inline atom. */
export function promptMentionTrigger(beforeCursor: string): PromptMentionTrigger | null {
  const match = /(^|[\s,;:!?<>{}|\\'"`~()[\]\ufffc])@([^\s@[\]()]*)$/.exec(beforeCursor);
  if (!match) return null;
  const start = match.index + match[1]!.length;
  const query = match[2]!;
  return {
    prefix: "@",
    query,
    start,
    length: query.length + 1,
  };
}

export const PROMPT_SLASH_SECTIONS = [
  "prompts",
  "builtin-skills",
  "my-skills",
  "commands",
] as const;

export type PromptSlashSectionId = (typeof PROMPT_SLASH_SECTIONS)[number];

export interface PromptSlashSection {
  readonly id: PromptSlashSectionId;
  readonly items: readonly PromptSlashCommand[];
  readonly totalCount: number;
  readonly hasMore: boolean;
}

export type PromptSlashNavEntry =
  | {
      readonly kind: "item";
      readonly key: string;
      readonly groupId: PromptSlashSectionId | "footer";
      readonly item: PromptSlashCommand;
    }
  | {
      readonly kind: "expand";
      readonly key: string;
      readonly groupId: PromptSlashSectionId;
    };

export function promptSlashItemKey(item: PromptSlashCommand): string {
  return item.kind === "manage-prompts" || item.kind === "create-workflow"
    ? item.kind
    : item.kind === "prompt"
      ? `prompt:${item.id ?? item.name}`
      : `${item.kind ?? "command"}:${item.id ?? item.name}`;
}

/**
 * Builds unified non-empty slash sections in fixed display order:
 * - `$` trigger: `my-skills`, `builtin-skills`
 * - `/` trigger: `prompts`, `builtin-skills`, `my-skills`, `commands`
 * Empty query with multiple non-empty sections caps unexpanded sections to `browseLimit`
 * with in-place expand; non-empty query shows all matches and hides empty sections.
 */
export function buildUnifiedSlashSections(input: {
  readonly promptItems: readonly PromptSlashCommand[];
  readonly builtinSkills: readonly PromptSlashCommand[];
  readonly mySkills: readonly PromptSlashCommand[];
  readonly commandItems: readonly PromptSlashCommand[];
  readonly query: string;
  readonly isDollarTrigger?: boolean;
  readonly expandedGroups?: ReadonlySet<PromptSlashSectionId>;
  readonly browseLimit?: number;
}): PromptSlashSection[] {
  const candidates: readonly {
    readonly id: PromptSlashSectionId;
    readonly items: readonly PromptSlashCommand[];
  }[] = input.isDollarTrigger
    ? [
        { id: "my-skills", items: input.mySkills },
        { id: "builtin-skills", items: input.builtinSkills },
      ]
    : [
        { id: "prompts", items: input.promptItems },
        { id: "builtin-skills", items: input.builtinSkills },
        { id: "my-skills", items: input.mySkills },
        { id: "commands", items: input.commandItems },
      ];
  const nonEmpty = candidates.filter((section) => section.items.length > 0);
  const hasQuery = input.query.trim().length > 0;
  const shouldCap =
    !hasQuery && nonEmpty.length > 1 && input.browseLimit !== undefined;

  return nonEmpty.map((section) => {
    const isExpanded = input.expandedGroups?.has(section.id) ?? false;
    const cap =
      shouldCap && !isExpanded ? input.browseLimit! : section.items.length;
    const visibleItems =
      section.items.length > cap ? section.items.slice(0, cap) : section.items;
    return {
      id: section.id,
      items: visibleItems,
      totalCount: section.items.length,
      hasMore: visibleItems.length < section.items.length,
    };
  });
}

/** Flattens unified slash sections into continuous keyboard navigation order (skipping section headers). */
export function flattenSlashNavEntries(
  sections: readonly PromptSlashSection[],
  footerItem?: PromptSlashCommand,
): PromptSlashNavEntry[] {
  const entries: PromptSlashNavEntry[] = [];
  for (const section of sections) {
    for (const item of section.items) {
      entries.push({
        kind: "item",
        key: `${section.id}:${promptSlashItemKey(item)}`,
        groupId: section.id,
        item,
      });
    }
    if (section.hasMore) {
      entries.push({
        kind: "expand",
        key: `expand:${section.id}`,
        groupId: section.id,
      });
    }
  }
  if (footerItem) {
    entries.push({
      kind: "item",
      key: `footer:${promptSlashItemKey(footerItem)}`,
      groupId: "footer",
      item: footerItem,
    });
  }
  return entries;
}

export const MAX_SLASH_QUERY_LENGTH = 48;

/**
 * Matches a trailing `/query`, `$query`, `¥query` (U+00A5), or `￥query` (U+FFE5)
 * at the start of input, after whitespace, or after an inline atom. Automatically
 * terminates as soon as the query contains whitespace, punctuation (including ASCII
 * and CJK/full-width punctuation such as `，` `。` `？` `！` `：` `、` `；` `:` `.`),
 * or exceeds reasonable command-query length.
 * `¥` and `￥` normalize to `prefix: "$"` so the Workflow palette
 * and `$name` insertion behave identically to `$`. A currency sign followed by a digit
 * is an amount (`$100`, `¥100`), never a trigger.
 */
export function promptSlashTrigger(beforeCursor: string): PromptSlashTrigger | null {
  const match = /(^|[\s\ufffc])([/$\u00a5\uffe5])([\p{L}\p{N}\p{M}_-]*)$/u.exec(beforeCursor);
  if (!match) return null;
  const query = match[3]!;
  if (query.length > MAX_SLASH_QUERY_LENGTH) return null;
  if (match[2] !== "/" && /^\p{N}/u.test(query)) return null;
  const start = match.index + match[1]!.length;
  return {
    prefix: match[2] === "/" ? "/" : "$",
    query,
    start,
    length: query.length + 1,
    atStart: beforeCursor.slice(0, start).trim() === "",
  };
}

export interface SlashPaletteEnterDecision {
  readonly action: "select" | "passthrough";
  readonly item?: PromptSlashCommand;
}

/**
 * Decides whether bare `Enter` while the `/` or `$` palette is open should
 * select a matched candidate or pass through so the composer can submit.
 *
 * - Empty match lists (e.g. only footer manage buttons remain) never block Enter.
 * - A `manage-prompts` or `create-workflow` row only intercepts Enter after explicit
 *   selection via arrow keys or pointer highlight, so it never blocks an ordinary send.
 */
export function resolveSlashPaletteEnter(input: {
  items: readonly PromptSlashCommand[];
  selectedIndex: number;
  hasExplicitSelection: boolean;
}): SlashPaletteEnterDecision {
  const item =
    input.selectedIndex >= 0 && input.selectedIndex < input.items.length
      ? input.items[input.selectedIndex]
      : undefined;
  if (!item) {
    return { action: "passthrough" };
  }
  if (
    (item.kind === "manage-prompts" || item.kind === "create-workflow") &&
    !input.hasExplicitSelection
  ) {
    return { action: "passthrough" };
  }
  return { action: "select", item };
}

/**
 * Prevents held-down Enter (`event.repeat`) or repeat Enter immediately after
 * a palette selection from accidentally submitting the newly staged draft.
 */
export function shouldBlockComposerEnterSend(
  event: { readonly repeat?: boolean },
  enterConsumedByPalette: boolean,
): boolean {
  return Boolean(event.repeat || enterConsumedByPalette);
}

/**
 * Only intercept Enter inside an open `/` or `$` palette when there is a
 * selectable item or an active catalog load; 0 matches must not swallow Enter.
 */
export function shouldInterceptSlashPaletteEnter(input: {
  readonly activeItemCount: number;
  readonly loading: boolean;
}): boolean {
  return input.activeItemCount > 0 || input.loading;
}

export function filterPromptSlashCommands<T extends PromptSlashCommand>(
  commands: readonly T[],
  query: string,
  allowCommands = true,
): T[] {
  const search = query.trim().toLocaleLowerCase();
  return commands.filter((command) => {
    if (
      !allowCommands &&
      command.kind !== "skill" &&
      command.kind !== "workflow" &&
      command.kind !== "builtin-skill"
    ) {
      return false;
    }
    if (command.hiddenUnlessExplicitSearch) {
      if (!search) return false;
      const slug = command.name.toLocaleLowerCase();
      const withoutPrefix = slug.startsWith("dokod-")
        ? slug.slice("dokod-".length)
        : slug;
      return (
        (search.length >= 4 && withoutPrefix.includes(search)) ||
        (search.length >= 7 && slug.includes(search))
      );
    }
    if (!search) return true;
    return `${command.name} ${command.label ?? ""} ${command.description} ${command.searchKeywords ?? ""}`
      .toLocaleLowerCase()
      .includes(search);
  });
}

export const MANAGE_PROMPTS_SLASH_COMMAND_ID = "__manage_prompts__";

export function buildVisiblePromptSlashItems(input: {
  prompts: readonly PromptSlashCommand[];
  hasUserPrompts?: boolean;
  featuredTemplates?: readonly PromptSlashCommand[];
  matchedTemplates?: readonly PromptSlashCommand[];
  query: string;
  canManagePrompts: boolean;
}): PromptSlashCommand[] {
  const hasUserPrompts = input.hasUserPrompts ?? input.prompts.length > 0;
  if (hasUserPrompts) {
    return [...input.prompts];
  }
  const trimmedQuery = input.query.trim();
  if (trimmedQuery.length === 0) {
    if (input.featuredTemplates && input.featuredTemplates.length > 0) {
      return [...input.featuredTemplates];
    }
    if (input.canManagePrompts) {
      return [
        {
          id: MANAGE_PROMPTS_SLASH_COMMAND_ID,
          name: MANAGE_PROMPTS_SLASH_COMMAND_ID,
          description: "",
          inputHint: "",
          kind: "manage-prompts",
        },
      ];
    }
    return [];
  }
  if (input.matchedTemplates && input.matchedTemplates.length > 0) {
    return [...input.matchedTemplates];
  }
  return [];
}

export function shouldShowPromptSlashManageFooter(input: {
  canManagePrompts: boolean;
  promptItems: readonly PromptSlashCommand[];
}): boolean {
  if (!input.canManagePrompts) return false;
  return !input.promptItems.some((item) => item.kind === "manage-prompts");
}

export function slashTriggerReplaceLengthForManagePrompts(
  trigger: PromptSlashTrigger | null,
): number {
  if (!trigger || trigger.prefix !== "/") return 0;
  return trigger.query.trim().length === 0 ? trigger.length : 0;
}

export function promptForSlashCommand(
  command: PromptSlashCommand,
  prefix: "/" | "$" = "/",
): string {
  if (command.kind === "manage-prompts" || command.kind === "create-workflow") {
    return "";
  }
  if (command.kind === "prompt") {
    return command.content ?? "";
  }
  if (command.insertText !== undefined) {
    return command.insertText;
  }
  return `${prefix}${command.name} `;
}

export function movePromptHighlight(index: number, count: number, delta: number): number {
  return count > 0 ? (Math.max(0, Math.min(index, count - 1)) + delta + count) % count : 0;
}
