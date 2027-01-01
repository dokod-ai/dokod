export const assistantSettingsSections = [
  "general",
  "persona",
  "preferences",
  "memory",
  "proactive",
] as const;

export type AssistantSettingsSection = (typeof assistantSettingsSections)[number];

const memorySectionAliases = new Set([
  "instructions",
  "documents",
  "memory",
]);

const sectionAliases: Readonly<Record<string, AssistantSettingsSection>> = {
  general: "general",
  identity: "general",
  "1": "general",
  true: "general",
  persona: "persona",
  personas: "persona",
  instructions: "memory",
  documents: "memory",
  memory: "memory",
  other: "general",
  preferences: "preferences",
  routing: "preferences",
  proactive: "proactive",
  suggestions: "proactive",
  proactive_suggestions: "proactive",
};

export function resolveAssistantSettingsSection(
  raw: string | null | undefined,
): AssistantSettingsSection {
  if (!raw) return "general";
  return sectionAliases[raw.trim().toLowerCase()] ?? "general";
}

export function isMemorySettingsAlias(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return memorySectionAliases.has(raw.trim().toLowerCase());
}

export function resolveAssistantSettingsUrlIntent(location: {
  readonly surface: string;
  readonly assistantSettings?: string;
  readonly memoryPath?: string;
}): {
  readonly section: AssistantSettingsSection;
  readonly memoryPath: string;
} | null {
  if (location.surface !== "home" || !location.assistantSettings) return null;
  const memoryPath = location.memoryPath ?? "";
  return {
    section: memoryPath
      ? "memory"
      : resolveAssistantSettingsSection(location.assistantSettings),
    memoryPath,
  };
}
