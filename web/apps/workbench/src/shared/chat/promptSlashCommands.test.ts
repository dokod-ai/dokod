import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  QUICK_PROMPT_TEMPLATE_GROUP_ORDER,
  filterSlashPromptTemplates,
  getFeaturedSlashPromptTemplates,
  getQuickPromptTemplateGroups,
  getQuickPromptTemplates,
} = await import("./quickPromptTemplates.ts");
const {
  BUILTIN_DEV_SKILL_DESCRIPTION_KEYS,
  HIDDEN_BUILTIN_SKILL_KEYS,
  MANAGE_PROMPTS_SLASH_COMMAND_ID,
  MAX_SLASH_QUERY_LENGTH,
  OFFICIAL_SKILL_SHOWCASE_SPECS,
  PROMPT_SLASH_SECTIONS,
  buildCuratedBuiltinSkillCommands,
  buildUnifiedSlashSections,
  buildVisiblePromptSlashItems,
  filterPromptSlashCommands,
  flattenSlashNavEntries,
  localizeBuiltinSkillDescription,
  movePromptHighlight,
  promptForSlashCommand,
  promptSlashTrigger,
  resolveSlashPaletteEnter,
  shouldBlockComposerEnterSend,
  shouldInterceptSlashPaletteEnter,
  shouldShowPromptSlashManageFooter,
  slashTriggerReplaceLengthForManagePrompts,
} = await import("./promptSlashCommands.ts");
const {
  PROMPT_MENTION_SECTIONS,
  buildUnifiedMentionSections,
  flattenMentionNavEntries,
} = await import("./promptMentionHelpers.ts");
const { zhCNCommon } = await import("../../i18n/locales/zh-CN.common.ts");
const { enCommon } = await import("../../i18n/locales/en.common.ts");
import type { PromptSlashCommand } from "./promptTypes.ts";

const SAMPLE_PROMPT: PromptSlashCommand = {
  id: "prompt-1",
  name: "prompt-1",
  label: "Review PR",
  description: "Review all changed files carefully",
  inputHint: "",
  content: "Review all changed files carefully",
  kind: "prompt",
};

describe("buildVisiblePromptSlashItems", () => {
  it("returns saved prompt items directly when matches exist", () => {
    const items = buildVisiblePromptSlashItems({
      prompts: [SAMPLE_PROMPT],
      query: "",
      canManagePrompts: true,
    });
    assert.deepEqual(items, [SAMPLE_PROMPT]);
    assert.equal(
      shouldShowPromptSlashManageFooter({
        canManagePrompts: true,
        promptItems: items,
      }),
      true,
    );
  });

  it("returns a single inline manage-prompts entry when prompts are empty with no search query", () => {
    const items = buildVisiblePromptSlashItems({
      prompts: [],
      query: "   ",
      canManagePrompts: true,
    });
    assert.equal(items.length, 1);
    assert.equal(items[0]?.kind, "manage-prompts");
    assert.equal(items[0]?.id, MANAGE_PROMPTS_SLASH_COMMAND_ID);
    assert.equal(
      shouldShowPromptSlashManageFooter({
        canManagePrompts: true,
        promptItems: items,
      }),
      false,
    );
    assert.equal(movePromptHighlight(0, items.length, 1), 0);
    assert.equal(movePromptHighlight(0, items.length, -1), 0);
    assert.equal(promptForSlashCommand(items[0]!), "");
  });

  it("keeps search no-match empty in the main list and shows only the footer manage entry", () => {
    const items = buildVisiblePromptSlashItems({
      prompts: [],
      query: "nonexistent",
      canManagePrompts: true,
    });
    assert.deepEqual(items, []);
    assert.equal(
      shouldShowPromptSlashManageFooter({
        canManagePrompts: true,
        promptItems: items,
      }),
      true,
    );
  });

  it("omits both inline entry and footer when prompt management is unavailable", () => {
    const items = buildVisiblePromptSlashItems({
      prompts: [],
      query: "",
      canManagePrompts: false,
    });
    assert.deepEqual(items, []);
    assert.equal(
      shouldShowPromptSlashManageFooter({
        canManagePrompts: false,
        promptItems: items,
      }),
      false,
    );
  });
});

describe("slashTriggerReplaceLengthForManagePrompts", () => {

});

describe("unified tab-free slash and mention section builders", () => {

  it("caps multi-section slash browse lists with in-place expand, shows all matches on search, and hides empty sections", () => {
    const prompts: PromptSlashCommand[] = [1, 2, 3, 4].map((n) => ({
      id: `p-${n}`,
      name: `p-${n}`,
      label: `Prompt ${n}`,
      description: "",
      inputHint: "",
      content: `Prompt ${n}`,
      kind: "prompt",
    }));
    const builtinSkills: PromptSlashCommand[] = [1, 2, 3, 4, 5].map((n) => ({
      id: `b-${n}`,
      name: `dokod-skill-${n}`,
      label: `Skill ${n}`,
      description: "",
      inputHint: "",
      kind: "builtin-skill",
    }));
    const commands: PromptSlashCommand[] = [
      { id: "c-1", name: "clear", description: "clear", inputHint: "", kind: "command" },
    ];

    const uncapped = buildUnifiedSlashSections({
      promptItems: prompts,
      builtinSkills,
      mySkills: [],
      commandItems: commands,
      query: "",
    });
    assert.deepEqual(
      uncapped.map((s) => ({
        id: s.id,
        visible: s.items.length,
        total: s.totalCount,
        hasMore: s.hasMore,
      })),
      [
        { id: "prompts", visible: 4, total: 4, hasMore: false },
        { id: "builtin-skills", visible: 5, total: 5, hasMore: false },
        { id: "commands", visible: 1, total: 1, hasMore: false },
      ],
    );

    const capped = buildUnifiedSlashSections({
      promptItems: prompts,
      builtinSkills,
      mySkills: [],
      commandItems: commands,
      query: "",
      browseLimit: 3,
    });
    assert.deepEqual(
      capped.map((s) => ({
        id: s.id,
        visible: s.items.length,
        total: s.totalCount,
        hasMore: s.hasMore,
      })),
      [
        { id: "prompts", visible: 3, total: 4, hasMore: true },
        { id: "builtin-skills", visible: 3, total: 5, hasMore: true },
        { id: "commands", visible: 1, total: 1, hasMore: false },
      ],
    );

    const flat = flattenSlashNavEntries(capped);
    assert.deepEqual(
      flat.map((e) => e.key),
      [
        "prompts:prompt:p-1",
        "prompts:prompt:p-2",
        "prompts:prompt:p-3",
        "expand:prompts",
        "builtin-skills:builtin-skill:b-1",
        "builtin-skills:builtin-skill:b-2",
        "builtin-skills:builtin-skill:b-3",
        "expand:builtin-skills",
        "commands:command:c-1",
      ],
    );

    // Expanding a group reveals all its items in-place without affecting other sections.
    const expanded = buildUnifiedSlashSections({
      promptItems: prompts,
      builtinSkills,
      mySkills: [],
      commandItems: commands,
      query: "",
      browseLimit: 3,
      expandedGroups: new Set(["prompts"]),
    });
    assert.equal(expanded[0]?.items.length, 4);
    assert.equal(expanded[0]?.hasMore, false);
    assert.equal(expanded[1]?.items.length, 3);
    assert.equal(expanded[1]?.hasMore, true);

    // Non-empty query disables browse capping and omits empty sections.
    const searched = buildUnifiedSlashSections({
      promptItems: prompts,
      builtinSkills,
      mySkills: [],
      commandItems: [],
      query: "skill",
    });
    assert.deepEqual(
      searched.map((s) => ({ id: s.id, visible: s.items.length, hasMore: s.hasMore })),
      [
        { id: "prompts", visible: 4, hasMore: false },
        { id: "builtin-skills", visible: 5, hasMore: false },
      ],
    );

    // Dollar trigger restricts to skills only and does not cap when only one section is non-empty.
    const dollarOnly = buildUnifiedSlashSections({
      promptItems: prompts,
      builtinSkills,
      mySkills: [],
      commandItems: commands,
      query: "",
      isDollarTrigger: true,
    });
    assert.deepEqual(
      dollarOnly.map((s) => ({ id: s.id, visible: s.items.length, hasMore: s.hasMore })),
      [{ id: "builtin-skills", visible: 5, hasMore: false }],
    );
  });

  it("caps multi-section mention browse lists (prompts & my-skills), flattens continuous navigation across sections, and shows all matches on query", () => {
    const promptItems: PromptSlashCommand[] = [1, 2, 3, 4].map((n) => ({
      id: `p-${n}`,
      name: `p-${n}`,
      label: `Prompt ${n}`,
      description: `Prompt body ${n}`,
      inputHint: "",
      content: `Prompt body ${n}`,
      kind: "prompt",
    }));
    const mySkills: PromptSlashCommand[] = [1, 2, 3, 4].map((n) => ({
      name: `skill-${n}`,
      label: `Skill ${n}`,
      description: `Skill desc ${n}`,
      inputHint: "",
      kind: "skill",
    }));

    const uncapped = buildUnifiedMentionSections({
      promptItems,
      mySkills,
      query: "",
    });
    assert.deepEqual(
      uncapped.map((s) => ({ id: s.id, visible: s.items.length, total: s.totalCount, hasMore: s.hasMore })),
      [
        { id: "prompts", visible: 4, total: 4, hasMore: false },
        { id: "my-skills", visible: 4, total: 4, hasMore: false },
      ],
    );

    const capped = buildUnifiedMentionSections({
      promptItems,
      mySkills,
      query: "",
      browseLimit: 3,
    });
    assert.deepEqual(
      capped.map((s) => ({ id: s.id, visible: s.items.length, total: s.totalCount, hasMore: s.hasMore })),
      [
        { id: "prompts", visible: 3, total: 4, hasMore: true },
        { id: "my-skills", visible: 3, total: 4, hasMore: true },
      ],
    );

    const flat = flattenMentionNavEntries(capped);
    assert.equal(flat[3]?.kind, "expand");
    assert.equal(flat[3]?.key, "expand:prompts");
    assert.equal(flat[4]?.key, "my-skills:skill:skill-1");
    assert.equal(flat[flat.length - 1]?.key, "expand:my-skills");
    // Continuous ArrowDown crosses from Prompts expand into My Skills and wraps cleanly.
    assert.equal(movePromptHighlight(3, flat.length, 1), 4);
    assert.equal(movePromptHighlight(flat.length - 1, flat.length, 1), 0);

    // Search disables browse cap and hides empty sections.
    const searched = buildUnifiedMentionSections({
      promptItems: [],
      mySkills,
      query: "skill",
    });
    assert.deepEqual(
      searched.map((s) => ({ id: s.id, visible: s.items.length, hasMore: s.hasMore })),
      [
        { id: "my-skills", visible: 4, hasMore: false },
      ],
    );
  });

  it("filters skills and builtin skills for inline triggers while excluding native commands", () => {
    const commands: PromptSlashCommand[] = [
      {
        name: "my-skill",
        label: "My Skill",
        description: "desc",
        inputHint: "",
        kind: "skill",
      },
      {
        name: "dokod-debug",
        label: "Bug Fix",
        description: "desc",
        inputHint: "",
        kind: "builtin-skill",
      },
      {
        name: "compact",
        description: "compact history",
        inputHint: "",
        kind: "command",
      },
    ];
    assert.deepEqual(
      filterPromptSlashCommands(commands, "", false).map((item) => item.name),
      ["my-skill", "dokod-debug"],
    );
    assert.deepEqual(
      filterPromptSlashCommands(commands, "", true).map((item) => item.name),
      ["my-skill", "dokod-debug", "compact"],
    );
  });
});

describe("built-in skill description localization", () => {
});

function createTranslator(root: Record<string, unknown>): (key: string) => string {
  return (key: string) => {
    const parts = key.split(".");
    let current: unknown = root;
    for (const part of parts) {
      if (!current || typeof current !== "object" || !(part in current)) {
        return key;
      }
      current = (current as Record<string, unknown>)[part];
    }
    return typeof current === "string" ? current : key;
  };
}

describe("curated official skills showcase", () => {
  const tZh = createTranslator({ common: zhCNCommon });
  const tEn = createTranslator({ common: enCommon });

  const CURRENT_BACKEND_SKILLS = [
    { key: "dokod-architect", name: "dokod-architect", description: "Raw architect" },
    { key: "dokod-code-review", name: "dokod-code-review", description: "Raw code review" },
    { key: "dokod-computer-use", name: "dokod-computer-use", description: "Raw computer use" },
    { key: "dokod-debug", name: "dokod-debug", description: "Raw debug" },
    { key: "dokod-disk-cleanup", name: "dokod-disk-cleanup", description: "Raw disk cleanup" },
    { key: "dokod-perf", name: "dokod-perf", description: "Raw perf" },
    { key: "dokod-pr", name: "dokod-pr", description: "Raw pr" },
    { key: "dokod-prototype", name: "dokod-prototype", description: "Raw prototype" },
    { key: "dokod-tdd", name: "dokod-tdd", description: "Raw tdd" },
    { key: "dokod-ui-visual", name: "dokod-ui-visual", description: "Raw ui visual" },
  ] as const;

  it("keeps hidden composable skills hidden on generic dokod queries but matches explicit searches", () => {
    const commands = buildCuratedBuiltinSkillCommands({
      builtinSkills: CURRENT_BACKEND_SKILLS,
      translate: tZh,
    });

    assert.equal(
      filterPromptSlashCommands(commands, "dokod", true).some(
        (item) =>
          item.name === "dokod-architect" ||
          item.name === "dokod-disk-cleanup" ||
          item.name === "dokod-perf",
      ),
      false,
    );
    assert.equal(
      filterPromptSlashCommands(commands, "disk-cleanup", true).some(
        (item) => item.name === "dokod-disk-cleanup",
      ),
      true,
    );
    assert.equal(
      filterPromptSlashCommands(commands, "dokod-architect", true).some(
        (item) => item.name === "dokod-architect",
      ),
      true,
    );
    assert.equal(
      filterPromptSlashCommands(commands, "architect", true).some(
        (item) => item.name === "dokod-architect",
      ),
      true,
    );
    assert.equal(
      filterPromptSlashCommands(commands, "perf", true).some(
        (item) => item.name === "dokod-perf",
      ),
      true,
    );
  });

  it("deduplicates dokod-browser and dokod-inline-html when backend provides them explicitly", () => {
    const commands = buildCuratedBuiltinSkillCommands({
      builtinSkills: [
        ...CURRENT_BACKEND_SKILLS,
        { key: "dokod-browser", name: "dokod-browser", description: "Raw browser" },
        { key: "dokod-inline-html", name: "dokod-inline-html", description: "Raw inline html" },
      ],
      translate: tEn,
    });

    const visibleDefault = filterPromptSlashCommands(commands, "", true);
    assert.equal(visibleDefault.length, 6);
    const browserItem = visibleDefault.find((item) => item.id === "cloud-browser-qa");
    assert.equal(browserItem?.name, "dokod-browser");
  });

  it("provides frontend preset fallbacks when backend built-in list is empty and preserves unknown future skills", () => {
    const fallbackCommands = buildCuratedBuiltinSkillCommands({
      builtinSkills: [],
      translate: tZh,
    });
    assert.deepEqual(
      fallbackCommands.map((item) => item.name),
      [
        "dokod-browser",
        "dokod-code-review",
        "dokod-ui-visual",
        "dokod-computer-use",
        "dokod-inline-html",
        "dokod-debug",
      ],
    );

    const withFuture = buildCuratedBuiltinSkillCommands({
      builtinSkills: [
        ...CURRENT_BACKEND_SKILLS,
        { key: "dokod-future-skill", name: "Future Skill", description: "Future desc" },
      ],
      translate: tZh,
    });
    const visibleDefault = filterPromptSlashCommands(withFuture, "", true);
    assert.equal(visibleDefault.length, 7);
    assert.equal(visibleDefault[6]?.name, "dokod-future-skill");
  });

  it("keeps insertion text contract runnable for both backend-mapped and frontend preset skills", () => {
    const commands = buildCuratedBuiltinSkillCommands({
      builtinSkills: CURRENT_BACKEND_SKILLS,
      translate: tZh,
    });
    const visible = filterPromptSlashCommands(commands, "", true);

    assert.deepEqual(
      visible.map((item) => promptForSlashCommand(item, "/")),
      [
        "/dokod-browser ",
        "/dokod-code-review ",
        "/dokod-ui-visual ",
        "/dokod-computer-use ",
        "/dokod-inline-html ",
        "/dokod-debug ",
      ],
    );
    assert.equal(promptForSlashCommand(visible[0]!, "$"), "$dokod-browser ");
    assert.equal(
      promptForSlashCommand(
        { ...visible[4]!, insertText: "/dokod-inline-html 生成架构图 " },
        "/",
      ),
      "/dokod-inline-html 生成架构图 ",
    );
  });

});

describe("promptSlashTrigger punctuation boundaries and Enter passthrough", () => {
  it("terminates slash trigger when CJK or ASCII punctuation follows a command without space", () => {
    assert.equal(
      promptSlashTrigger("/dokod-code-review，这个是真的会跨模型吗"),
      null,
    );

    const punctuatedCases = [
      "/dokod-code-review。",
      "/dokod-code-review？是真的吗",
      "/dokod-code-review！帮我看一下",
      "/dokod-code-review：检查下这个文件",
      "/dokod-code-review、顺便看看别的",
      "/dokod-code-review；然后继续",
      "/dokod-code-review（备注）",
      "/dokod-code-review, check this",
      "/dokod-code-review.done",
      "/dokod-code-review?help",
      "/dokod-code-review!now",
      "/dokod-code-review:please",
      "/dokod-code-review;next",
    ];
    for (const input of punctuatedCases) {
      assert.equal(
        promptSlashTrigger(input),
        null,
        `expected slash trigger to close for "${input}"`,
      );
    }
  });

  it("still triggers for valid ASCII slugs, underscores, and CJK keyword queries", () => {
    assert.equal(promptSlashTrigger("/dokod-code-review")?.query, "dokod-code-review");
    assert.equal(promptSlashTrigger("/my_skill_2")?.query, "my_skill_2");
    assert.equal(promptSlashTrigger("/独立代码评审")?.query, "独立代码评审");
    assert.equal(promptSlashTrigger("请用 /看板")?.query, "看板");
    assert.equal(promptSlashTrigger("inline $dokod-ui-visual")?.query, "dokod-ui-visual");
  });

  it("treats a currency sign followed by a digit as an amount, not a trigger", () => {
    assert.equal(promptSlashTrigger("$")?.prefix, "$");
    for (const amount of ["$1", "$100", "预算 $5k", "about $20", "¥100", "预算 ￥5"]) {
      assert.equal(promptSlashTrigger(amount), null, amount);
    }
  });

  it("triggers skill-only palette with ¥ (U+00A5) and full-width ￥ (U+FFE5), normalizing prefix to $", () => {
    assert.deepEqual(promptSlashTrigger("¥"), {
      prefix: "$",
      query: "",
      start: 0,
      length: 1,
      atStart: true,
    });
    assert.deepEqual(promptSlashTrigger("￥"), {
      prefix: "$",
      query: "",
      start: 0,
      length: 1,
      atStart: true,
    });
    assert.deepEqual(promptSlashTrigger("请用 ¥dokod-ui-visual"), {
      prefix: "$",
      query: "dokod-ui-visual",
      start: 3,
      length: 16,
      atStart: false,
    });
    assert.deepEqual(promptSlashTrigger("请用 ￥看板"), {
      prefix: "$",
      query: "看板",
      start: 3,
      length: 3,
      atStart: false,
    });
    assert.deepEqual(promptSlashTrigger("hello \ufffc￥ui"), {
      prefix: "$",
      query: "ui",
      start: 7,
      length: 3,
      atStart: false,
    });
    assert.equal(promptSlashTrigger("¥你好，世界"), null);
    assert.equal(promptSlashTrigger("￥foo?"), null);
    const skill: PromptSlashCommand = {
      id: "dokod-ui-visual",
      name: "dokod-ui-visual",
      description: "UI",
      inputHint: "",
      kind: "skill",
    };
    const trigger = promptSlashTrigger("请用 ￥ui");
    assert.ok(trigger);
    assert.equal(promptForSlashCommand(skill, trigger.prefix), "$dokod-ui-visual ");
  });

  it("lets Enter pass through to send when current slash tab has zero matched items", () => {
    assert.deepEqual(
      resolveSlashPaletteEnter({
        items: [],
        selectedIndex: 0,
        hasExplicitSelection: false,
      }),
      { action: "passthrough" },
    );
    assert.deepEqual(
      resolveSlashPaletteEnter({
        items: [],
        selectedIndex: 0,
        hasExplicitSelection: true,
      }),
      { action: "passthrough" },
    );
  });

  it("does not open manage-prompts on bare Enter unless explicitly selected via keyboard or pointer", () => {
    const manageOnlyItems = buildVisiblePromptSlashItems({
      prompts: [],
      query: "",
      canManagePrompts: true,
    });
    assert.equal(manageOnlyItems[0]?.kind, "manage-prompts");

    assert.deepEqual(
      resolveSlashPaletteEnter({
        items: manageOnlyItems,
        selectedIndex: 0,
        hasExplicitSelection: false,
      }),
      { action: "passthrough" },
    );
    assert.deepEqual(
      resolveSlashPaletteEnter({
        items: manageOnlyItems,
        selectedIndex: 0,
        hasExplicitSelection: true,
      }),
      { action: "select", item: manageOnlyItems[0] },
    );
  });

  it("keeps the create entry last and off bare Enter unless explicitly selected", () => {
    const create: PromptSlashCommand = {
      name: "create-workflow",
      description: "",
      inputHint: "",
      kind: "create-workflow",
    };
    const entries = flattenSlashNavEntries([], create);
    assert.deepEqual(entries.map((entry) => entry.key), ["footer:create-workflow"]);
    assert.deepEqual(
      resolveSlashPaletteEnter({ items: [create], selectedIndex: 0, hasExplicitSelection: false }),
      { action: "passthrough" },
    );
    assert.deepEqual(
      resolveSlashPaletteEnter({ items: [create], selectedIndex: 0, hasExplicitSelection: true }),
      { action: "select", item: create },
    );
  });

  it("still selects a real matched prompt or skill on bare Enter", () => {
    const decision = resolveSlashPaletteEnter({
      items: [SAMPLE_PROMPT],
      selectedIndex: 0,
      hasExplicitSelection: false,
    });
    assert.deepEqual(decision, { action: "select", item: SAMPLE_PROMPT });
  });
});

describe("P0-1 / P0-2 / P2-7 quick prompt templates, slash boundaries, and repeat Enter guard", () => {
  const mockTranslate = (key: string) => key;

  it("restricts slash trigger to Unicode word tokens, terminates on punctuation or length > 48, and does not intercept Enter on 0 matches", () => {
    assert.equal(promptSlashTrigger("/")?.query, "");
    assert.equal(promptSlashTrigger("/便宜")?.query, "便宜");
    assert.equal(promptSlashTrigger("/dokod-debug")?.query, "dokod-debug");
    assert.equal(promptSlashTrigger("/my_skill-2")?.query, "my_skill-2");
    assert.equal(promptSlashTrigger("/."), null);
    assert.equal(promptSlashTrigger("/hello."), null);
    assert.equal(promptSlashTrigger("/你好，世界"), null);
    assert.equal(promptSlashTrigger("/foo?"), null);
    assert.equal(
      promptSlashTrigger(`/${"a".repeat(MAX_SLASH_QUERY_LENGTH)}`)?.query.length,
      MAX_SLASH_QUERY_LENGTH,
    );
    assert.equal(
      promptSlashTrigger(`/${"a".repeat(MAX_SLASH_QUERY_LENGTH + 1)}`),
      null,
    );

    // P2-7: 0 matches when not loading must not swallow Enter.
    assert.equal(
      shouldInterceptSlashPaletteEnter({ activeItemCount: 0, loading: false }),
      false,
    );
    assert.equal(
      shouldInterceptSlashPaletteEnter({ activeItemCount: 0, loading: true }),
      true,
    );
    assert.equal(
      shouldInterceptSlashPaletteEnter({ activeItemCount: 2, loading: false }),
      true,
    );

    // P0-1: held Enter or post-palette repeat Enter must not submit.
    assert.equal(shouldBlockComposerEnterSend({ repeat: true }, false), true);
    assert.equal(shouldBlockComposerEnterSend({ repeat: false }, true), true);
    assert.equal(shouldBlockComposerEnterSend({ repeat: false }, false), false);
  });

  it("matches slash template search against title/description/skillTags without punctuation false positives", () => {
    const sample = [
      {
        id: "tpl-cloud-browser-verify",
        group: "builtinSkills" as const,
        featuredInSlash: false,
        title: "云浏览器实景验收",
        description: "使用 dokod-browser 云浏览器工具实景验证",
        content: "很长正文里含句号.和逗号，不应被标点命中。",
        skillTags: ["dokod-browser"],
      },
      {
        id: "tpl-cross-model-peer-review",
        group: "modelAndReview" as const,
        featuredInSlash: false,
        title: "跨模型互审",
        content: "复杂任务做完了先让其他 SOTA 模型审阅。",
      },
    ];
    assert.deepEqual(
      filterSlashPromptTemplates(sample, "dokod-browser").map((t) => t.id),
      ["tpl-cloud-browser-verify"],
    );
    assert.deepEqual(
      filterSlashPromptTemplates(sample, "互审").map((t) => t.id),
      ["tpl-cross-model-peer-review"],
    );
    assert.deepEqual(filterSlashPromptTemplates(sample, "."), []);
    assert.deepEqual(filterSlashPromptTemplates(sample, "，"), []);
    // Body-only word not in title/description/skillTags must not falsely match.
    assert.deepEqual(filterSlashPromptTemplates(sample, "句号"), []);
  });

  it("shows 3 featured example templates when user has 0 prompts and query is empty, searches all 9 when querying, and retires completely once user creates 1 prompt", () => {
    const featured: PromptSlashCommand[] = [
      {
        id: "tpl-cheap-fast-model",
        name: "tpl-cheap-fast-model",
        label: "便宜快速模型",
        description: "找一个便宜和快速的模型来做",
        inputHint: "",
        content: "找一个便宜和快速的模型来做",
        kind: "prompt",
        isExample: true,
      },
      {
        id: "tpl-claude-code-codex-review",
        name: "tpl-claude-code-codex-review",
        label: "Claude Code 执行，Codex 评审",
        description: "评审",
        inputHint: "",
        content: "评审",
        kind: "prompt",
        isExample: true,
      },
      {
        id: "tpl-heading-out",
        name: "tpl-heading-out",
        label: "我出门了",
        description: "云端执行",
        inputHint: "",
        content: "云端执行",
        kind: "prompt",
        isExample: true,
      },
    ];
    const searchHit: PromptSlashCommand = {
      id: "tpl-cloud-browser-verify",
      name: "tpl-cloud-browser-verify",
      label: "用云浏览器实景验收",
      description: "云浏览器",
      inputHint: "",
      content: "云浏览器",
      kind: "prompt",
      isExample: true,
    };

    // 0 user prompts + empty query -> 3 featured examples + footer link.
    const emptyQueryItems = buildVisiblePromptSlashItems({
      prompts: [],
      hasUserPrompts: false,
      featuredTemplates: featured,
      matchedTemplates: [],
      query: "",
      canManagePrompts: true,
    });
    assert.equal(emptyQueryItems.length, 3);
    assert.equal(emptyQueryItems.every((item) => item.isExample), true);
    assert.equal(
      shouldShowPromptSlashManageFooter({
        canManagePrompts: true,
        promptItems: emptyQueryItems,
      }),
      true,
    );

    // 0 user prompts + search query -> matches from all 9 templates.
    const queryItems = buildVisiblePromptSlashItems({
      prompts: [],
      hasUserPrompts: false,
      featuredTemplates: featured,
      matchedTemplates: [searchHit],
      query: "云浏览器",
      canManagePrompts: true,
    });
    assert.deepEqual(queryItems, [searchHit]);

    // >= 1 user prompt -> 100% retired to user prompts only (never leaks examples even on search miss).
    const userOwnedItems = buildVisiblePromptSlashItems({
      prompts: [SAMPLE_PROMPT],
      hasUserPrompts: true,
      featuredTemplates: featured,
      matchedTemplates: [searchHit],
      query: "",
      canManagePrompts: true,
    });
    assert.deepEqual(userOwnedItems, [SAMPLE_PROMPT]);

    const userSearchMiss = buildVisiblePromptSlashItems({
      prompts: [],
      hasUserPrompts: true,
      featuredTemplates: featured,
      matchedTemplates: [searchHit],
      query: "云浏览器",
      canManagePrompts: true,
    });
    assert.deepEqual(userSearchMiss, []);
  });
});
