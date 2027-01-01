export type PaletteActionGroup =
  | "tasks"
  | "compute"
  | "integrations"
  | "assistant"
  | "system";

/** Display and priority order for command-palette action modules. */
export const PALETTE_ACTION_GROUPS: readonly PaletteActionGroup[] = [
  "tasks",
  "compute",
  "integrations",
  "assistant",
  "system",
];
