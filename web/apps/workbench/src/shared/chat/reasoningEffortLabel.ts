const EFFORT_ALIASES: Readonly<Record<string, string>> = {
  xhigh: "Extra High",
  "x-high": "Extra High",
  min: "Minimal",
};

function formatEffortSlug(raw: string): string {
  const alias = EFFORT_ALIASES[raw.toLowerCase()];
  if (alias) return alias;
  return raw
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => {
      const normalized = part === part.toUpperCase() ? part.toLowerCase() : part;
      return normalized.replace(/^[a-z]/, (char) => char.toUpperCase());
    })
    .join(" ");
}

export function formatReasoningEffortLabel(value: string, explicitLabel?: string): string {
  const raw = value.trim();
  const label = explicitLabel?.trim() ?? "";
  if (!raw) return label;
  const formatted = formatEffortSlug(raw);
  return label && formatEffortSlug(label).toLowerCase() !== formatted.toLowerCase()
    ? label
    : formatted;
}

export function resolveReasoningEffortLabel(
  value: string,
  choices: readonly { readonly value: string; readonly label?: string }[],
  defaultLabel: string,
): string {
  const raw = value.trim();
  if (!raw) return defaultLabel;
  const lower = raw.toLowerCase();
  const matched =
    choices.find((choice) => choice.value === raw) ??
    choices.find((choice) => choice.value.trim().toLowerCase() === lower);
  return formatReasoningEffortLabel(raw, matched?.label);
}
