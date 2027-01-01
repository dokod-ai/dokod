import type { DokodTranslateFn } from "../../i18n";
import type { QuickPromptItem } from "./quickPromptsStore";

export type QuickPromptTemplateGroupId =
  | "modelAndReview"
  | "builtinSkills"
  | "multiMachineAndWorkspace"
  | "automationAndVerification";

export const QUICK_PROMPT_TEMPLATE_GROUP_ORDER: readonly QuickPromptTemplateGroupId[] = [
  "multiMachineAndWorkspace",
  "modelAndReview",
  "builtinSkills",
  "automationAndVerification",
] as const;

export interface QuickPromptTemplateSpec {
  readonly id: string;
  readonly key:
    | "cheapFastModel"
    | "claudeCodeCodexReview"
    | "crossModelPeerReview"
    | "realEnvScreenshotVerify"
    | "rememberLongTermHabit"
    | "saveToInbox"
    | "skillUiVisual"
    | "cloudBrowserVerify"
    | "skillComputerUse"
    | "skillInlineHtml"
    | "skillCodeReview"
    | "skillBugFix"
    | "headingOut"
    | "backHome"
    | "mergeAndPullLatest"
    | "checkDiskUsage"
    | "parallelExecuteAll"
    | "dailyScheduledCheck";
  readonly group: QuickPromptTemplateGroupId;
  readonly featuredInSlash?: boolean;
  readonly hasDescription?: boolean;
  readonly skillTags?: readonly string[];
}

export const QUICK_PROMPT_TEMPLATE_IDS = [
  // Model & Collaboration Habits
  {
    id: "tpl-cheap-fast-model",
    key: "cheapFastModel",
    group: "modelAndReview",
    featuredInSlash: true,
  },
  {
    id: "tpl-claude-code-codex-review",
    key: "claudeCodeCodexReview",
    group: "modelAndReview",
    featuredInSlash: true,
  },
  {
    id: "tpl-cross-model-peer-review",
    key: "crossModelPeerReview",
    group: "modelAndReview",
  },
  {
    id: "tpl-real-env-screenshot-verify",
    key: "realEnvScreenshotVerify",
    group: "modelAndReview",
  },
  {
    id: "tpl-remember-long-term-habit",
    key: "rememberLongTermHabit",
    group: "modelAndReview",
  },
  {
    id: "tpl-save-to-inbox",
    key: "saveToInbox",
    group: "modelAndReview",
  },
  // Built-in Skills & Tools (deduplicated with tpl-cloud-browser-verify)
  {
    id: "tpl-skill-ui-visual",
    key: "skillUiVisual",
    group: "builtinSkills",
    hasDescription: true,
    skillTags: ["dokod-ui-visual"],
  },
  {
    id: "tpl-cloud-browser-verify",
    key: "cloudBrowserVerify",
    group: "builtinSkills",
    hasDescription: true,
    skillTags: ["dokod-browser"],
  },
  {
    id: "tpl-skill-computer-use",
    key: "skillComputerUse",
    group: "builtinSkills",
    hasDescription: true,
    skillTags: ["dokod-computer-use"],
  },
  {
    id: "tpl-skill-inline-html",
    key: "skillInlineHtml",
    group: "builtinSkills",
    hasDescription: true,
    skillTags: ["dokod-inline-html"],
  },
  {
    id: "tpl-skill-code-review",
    key: "skillCodeReview",
    group: "builtinSkills",
    hasDescription: true,
    skillTags: ["dokod-code-review"],
  },
  {
    id: "tpl-skill-bug-fix",
    key: "skillBugFix",
    group: "builtinSkills",
    hasDescription: true,
    skillTags: ["dokod-debug"],
  },
  // Multi-machine & Workspace
  {
    id: "tpl-heading-out",
    key: "headingOut",
    group: "multiMachineAndWorkspace",
    featuredInSlash: true,
  },
  {
    id: "tpl-back-home",
    key: "backHome",
    group: "multiMachineAndWorkspace",
  },
  {
    id: "tpl-merge-and-pull-latest",
    key: "mergeAndPullLatest",
    group: "multiMachineAndWorkspace",
  },
  {
    id: "tpl-check-disk-usage",
    key: "checkDiskUsage",
    group: "multiMachineAndWorkspace",
  },
  {
    id: "tpl-parallel-execute-all",
    key: "parallelExecuteAll",
    group: "multiMachineAndWorkspace",
  },
  // Automation
  {
    id: "tpl-daily-scheduled-check",
    key: "dailyScheduledCheck",
    group: "automationAndVerification",
  },
] as const satisfies readonly QuickPromptTemplateSpec[];

export type QuickPromptTemplateId =
  (typeof QUICK_PROMPT_TEMPLATE_IDS)[number]["id"];

/**
 * Library template IDs pre-populated in "My Prompts" for new users whose
 * quick-prompt store has not been initialized yet.
 */
export const DEFAULT_QUICK_PROMPT_TEMPLATE_IDS: readonly QuickPromptTemplateId[] = [
  "tpl-heading-out",
  "tpl-back-home",
  "tpl-merge-and-pull-latest",
  "tpl-check-disk-usage",
  "tpl-parallel-execute-all",
  "tpl-cheap-fast-model",
  "tpl-cross-model-peer-review",
] as const;

export interface QuickPromptTemplateItem extends QuickPromptItem {
  readonly group: QuickPromptTemplateGroupId;
  readonly featuredInSlash: boolean;
  readonly description?: string;
  readonly skillTags?: readonly string[];
}

export interface QuickPromptTemplateGroup {
  readonly id: QuickPromptTemplateGroupId;
  readonly label: string;
  readonly items: readonly QuickPromptTemplateItem[];
}

export function getQuickPromptTemplates(
  t: DokodTranslateFn,
): readonly QuickPromptTemplateItem[] {
  return QUICK_PROMPT_TEMPLATE_IDS.map(
    ({
      id,
      key,
      group,
      featuredInSlash,
      hasDescription,
      skillTags,
    }: QuickPromptTemplateSpec) => {
      const descKey = `common.chat.composer.promptLibrary.templates.${key}.description`;
      const rawDescription = hasDescription ? t(descKey).trim() : "";
      const description =
        rawDescription && rawDescription !== descKey ? rawDescription : undefined;
      return {
        id,
        group,
        featuredInSlash: Boolean(featuredInSlash),
        title: t(`common.chat.composer.promptLibrary.templates.${key}.title`),
        content: t(`common.chat.composer.promptLibrary.templates.${key}.content`),
        ...(description ? { description } : {}),
        ...(skillTags && skillTags.length > 0 ? { skillTags } : {}),
      };
    },
  );
}

export function getQuickPromptTemplateGroups(
  t: DokodTranslateFn,
): readonly QuickPromptTemplateGroup[] {
  const templates = getQuickPromptTemplates(t);
  return QUICK_PROMPT_TEMPLATE_GROUP_ORDER.map((groupId) => ({
    id: groupId,
    label: t(`common.chat.composer.promptLibrary.templateGroups.${groupId}`),
    items: templates.filter((item) => item.group === groupId),
  })).filter((group) => group.items.length > 0);
}

export function getFeaturedSlashPromptTemplates(
  t: DokodTranslateFn,
): readonly QuickPromptTemplateItem[] {
  return getQuickPromptTemplates(t).filter((item) => item.featuredInSlash);
}

export function getDefaultQuickPrompts(
  t: DokodTranslateFn,
): readonly QuickPromptItem[] {
  return DEFAULT_QUICK_PROMPT_TEMPLATE_IDS.map(id => {
    const { key } = QUICK_PROMPT_TEMPLATE_IDS.find(template => template.id === id)!;
    return {
      id,
      title: t(`common.chat.composer.promptLibrary.templates.${key}.title`),
      content: t(`common.chat.composer.promptLibrary.templates.${key}.content`),
    };
  });
}

/**
 * Filters prompt templates for `/` slash lookup by matching against concise
 * metadata (`title`, `description`, `skillTags`) rather than raw long template
 * bodies, preventing punctuation or filler text from causing unintended matches.
 */
export function filterSlashPromptTemplates(
  templates: readonly QuickPromptTemplateItem[],
  query: string,
): QuickPromptTemplateItem[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized || !/[\p{L}\p{N}]/u.test(normalized)) {
    return [];
  }
  return templates.filter((template) => {
    const haystack = [
      template.title,
      template.description ?? "",
      ...(template.skillTags ?? []),
    ]
      .join(" ")
      .toLocaleLowerCase();
    return haystack.includes(normalized);
  });
}
