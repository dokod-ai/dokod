export type PaletteArchivedKind = "project" | "task";

export interface PaletteArchivedItem {
  readonly kind: PaletteArchivedKind;
  readonly id: string;
  readonly threadId: string;
  readonly threadOrigin?: string;
  readonly title: string;
  readonly timestampMs: number;
  readonly workspaceComputerId?: string;
  readonly snippet?: string;
  readonly messageId?: string;
  readonly runId?: string;
  readonly authorRole?: string;
}
