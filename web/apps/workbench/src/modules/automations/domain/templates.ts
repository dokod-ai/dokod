import type {
  AutomationGitHubEvent,
  AutomationGitHubFilters,
} from "@dokod/sdk";
import { getDokodRuntime, supportedDokodLocales, t } from "../../../i18n";
import type { AutomationFrequency } from "./schedule";

export type AutomationExampleSceneId =
  | "all"
  | "github"
  | "insights"
  | "collaboration"
  | "maintenance"
  | "analytics"
  | "engineering";

export type AutomationExampleId =
  | "github-pr-ready-review"
  | "github-ci-failure-triage"
  | "technology-brief"
  | "workspace-weekly"
  | "storage-check"
  | "daily-review"
  | "site-observer"
  | "data-digest"
  | "repository-health"
  | "quality-check"
  | "change-review";

export interface AutomationExample {
  id: AutomationExampleId;
  title: string;
  summary: string;
  sceneId: Exclude<AutomationExampleSceneId, "all">;
  scene: string;
  prompt: string;
  triggerKind?: "schedule" | "github";
  githubEvent?: AutomationGitHubEvent;
  githubFilters?: Partial<AutomationGitHubFilters>;
  frequency: AutomationFrequency;
  hour: number;
  excludedWeekdays?: readonly number[];
  repository: boolean;
}

const automationExampleSpecs: readonly {
  id: AutomationExampleId;
  sceneId: Exclude<AutomationExampleSceneId, "all">;
  triggerKind?: "schedule" | "github";
  githubEvent?: AutomationGitHubEvent;
  githubFilters?: Partial<AutomationGitHubFilters>;
  frequency: AutomationFrequency;
  hour: number;
  excludedWeekdays?: readonly number[];
  repository: boolean;
}[] = [
  {
    id: "github-pr-ready-review",
    sceneId: "github",
    triggerKind: "github",
    githubEvent: "pr_ready",
    frequency: "daily",
    hour: 9,
    repository: false,
  },
  {
    id: "github-ci-failure-triage",
    sceneId: "github",
    triggerKind: "github",
    githubEvent: "pr_ci_completed",
    githubFilters: { outcomes: ["failure"] },
    frequency: "daily",
    hour: 9,
    repository: false,
  },
  {
    id: "technology-brief",
    sceneId: "insights",
    frequency: "daily",
    hour: 9,
    excludedWeekdays: [0, 6],
    repository: false,
  },
  {
    id: "workspace-weekly",
    sceneId: "collaboration",
    frequency: "weekly",
    hour: 17,
    repository: false,
  },
  {
    id: "storage-check",
    sceneId: "maintenance",
    frequency: "daily",
    hour: 10,
    repository: false,
  },
  {
    id: "daily-review",
    sceneId: "collaboration",
    frequency: "daily",
    hour: 9,
    repository: false,
  },
  {
    id: "site-observer",
    sceneId: "insights",
    frequency: "daily",
    hour: 10,
    repository: false,
  },
  {
    id: "data-digest",
    sceneId: "analytics",
    frequency: "daily",
    hour: 9,
    repository: false,
  },
  {
    id: "repository-health",
    sceneId: "engineering",
    frequency: "daily",
    hour: 9,
    excludedWeekdays: [0, 6],
    repository: true,
  },
  {
    id: "quality-check",
    sceneId: "engineering",
    frequency: "daily",
    hour: 18,
    excludedWeekdays: [0, 6],
    repository: true,
  },
  {
    id: "change-review",
    sceneId: "engineering",
    frequency: "daily",
    hour: 9,
    repository: true,
  },
];

function resolveAutomationTemplateCopy(key: string): string {
  const value = t(key);
  const trimmed = value.trim();
  if (!trimmed || trimmed === key || trimmed.startsWith("automations.templates.")) {
    return "";
  }
  return value;
}

export function getAutomationExampleSceneLabel(
  sceneId: AutomationExampleSceneId,
): string {
  return t(`automations.templates.scenes.${sceneId}`);
}

export function getAutomationExamples(): AutomationExample[] {
  return automationExampleSpecs.map((spec) => ({
    ...spec,
    title: resolveAutomationTemplateCopy(`automations.templates.items.${spec.id}.title`),
    summary: resolveAutomationTemplateCopy(`automations.templates.items.${spec.id}.summary`),
    scene: getAutomationExampleSceneLabel(spec.sceneId),
    prompt: resolveAutomationTemplateCopy(`automations.templates.items.${spec.id}.prompt`),
  }));
}

export function getAutomationExample(
  id: string | undefined,
): AutomationExample | undefined {
  if (!id) return undefined;
  const spec = automationExampleSpecs.find((item) => item.id === id);
  if (!spec) return undefined;
  return {
    ...spec,
    title: resolveAutomationTemplateCopy(`automations.templates.items.${spec.id}.title`),
    summary: resolveAutomationTemplateCopy(`automations.templates.items.${spec.id}.summary`),
    scene: getAutomationExampleSceneLabel(spec.sceneId),
    prompt: resolveAutomationTemplateCopy(`automations.templates.items.${spec.id}.prompt`),
  };
}

const knownTemplatePlaceholderPrefixes: readonly string[] = [
  "[Fill in:",
  "【填写：",
  "【入力：",
  "[Completar:",
  "[Preencher:",
  "[입력:",
  "[Ausfüllen:",
  "[À compléter :",
  "[Compila:",
  "[Doldurun:",
  "[Заполните:",
];

function templatePlaceholderPrefixes(): string[] {
  const prefixes = new Set<string>(knownTemplatePlaceholderPrefixes);
  for (const locale of supportedDokodLocales) {
    const runtime = getDokodRuntime(locale);
    if (!runtime.has("automations.templates.placeholderPrefix")) continue;
    const marker = runtime.t("automations.templates.placeholderPrefix");
    if (marker.length > 0) prefixes.add(marker);
  }
  return [...prefixes];
}

export function extractUnfilledTemplatePlaceholders(prompt: string): string[] {
  if (!prompt) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const prefix of templatePlaceholderPrefixes()) {
    const closing = prefix.startsWith("【") ? "】" : "]";
    let cursor = 0;
    while (cursor < prompt.length) {
      const start = prompt.indexOf(prefix, cursor);
      if (start === -1) break;
      const end = prompt.indexOf(closing, start + prefix.length);
      const token =
        end === -1
          ? prompt.slice(start, Math.min(prompt.length, start + 64)).trim()
          : prompt.slice(start, end + closing.length).trim();
      if (token && !seen.has(token)) {
        seen.add(token);
        found.push(token);
      }
      cursor = end === -1 ? start + prefix.length : end + closing.length;
    }
  }
  return found;
}

export function hasUnfilledTemplatePlaceholder(prompt: string): boolean {
  if (knownTemplatePlaceholderPrefixes.some((marker) => prompt.includes(marker))) {
    return true;
  }
  return supportedDokodLocales.some((locale) => {
    const runtime = getDokodRuntime(locale);
    if (!runtime.has("automations.templates.placeholderPrefix")) return false;
    const marker = runtime.t("automations.templates.placeholderPrefix");
    return marker.length > 0 && prompt.includes(marker);
  });
}
