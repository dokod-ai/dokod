export interface SpeedChoiceOption {
  readonly value: string;
  readonly label?: string;
  readonly description?: string;
}

export interface SpeedLocalizedLabels {
  readonly standard: string;
  readonly fast: string;
  readonly ultrafast: string;
}

function formatSpeedSlug(raw: string): string {
  return raw
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => {
      const normalized = part === part.toUpperCase() ? part.toLowerCase() : part;
      return normalized.replace(/^[a-z]/, (char) => char.toUpperCase());
    })
    .join(" ");
}

export function normalizeSpeedChoices(
  choices: readonly SpeedChoiceOption[] | undefined,
): readonly SpeedChoiceOption[] {
  if (!choices || choices.length === 0) return [];
  const result: SpeedChoiceOption[] = [];
  const seen = new Set<string>();
  for (const choice of choices) {
    const value = choice.value.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      value,
      label: choice.label?.trim() || undefined,
      description: choice.description?.trim() || undefined,
    });
  }
  return result;
}

function findChoice(
  choices: readonly SpeedChoiceOption[],
  candidate: string | undefined,
): SpeedChoiceOption | undefined {
  const trimmed = candidate?.trim() ?? "";
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  return (
    choices.find((choice) => choice.value === trimmed) ??
    choices.find((choice) => choice.value.toLowerCase() === lower)
  );
}

export function resolveSelectedSpeed(
  value: string,
  choices: readonly SpeedChoiceOption[],
  defaultValue?: string,
): string {
  const matchedValue = findChoice(choices, value);
  if (matchedValue) return matchedValue.value;
  const trimmed = value.trim();
  if (trimmed) return trimmed;
  const matchedDefault = findChoice(choices, defaultValue);
  if (matchedDefault) return matchedDefault.value;
  return choices[0]?.value ?? "";
}

export function isAcceleratedSpeed(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return lower === "fast" || lower === "priority" || lower === "ultrafast" || lower.includes("fast");
}

export function formatSpeedLabel(
  choice: SpeedChoiceOption,
  labels: SpeedLocalizedLabels,
): string {
  const lower = choice.value.trim().toLowerCase();
  if (lower === "standard" || lower === "default") return labels.standard;
  if (lower === "fast" || lower === "priority") return labels.fast;
  if (lower === "ultrafast") return labels.ultrafast;
  if (choice.label?.trim()) return choice.label.trim();
  return formatSpeedSlug(choice.value.trim());
}
