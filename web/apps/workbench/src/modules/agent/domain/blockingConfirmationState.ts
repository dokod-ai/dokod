export type BlockingConfirmationKind =
  | "interaction"
  | "request-card"
  | "question-card";

export interface BlockingConfirmationItem {
  readonly kind: BlockingConfirmationKind;
  readonly id: string;
  readonly runId?: string;
}

export interface BlockingConfirmationInteractionLike {
  readonly id: string;
  readonly status: string;
  readonly runId?: string;
}

const EMPTY_ITEMS: readonly BlockingConfirmationItem[] = [];

/**
 * Minimal confirmation resolver for individual Task drawers: surfaces only
 * open native `interaction` prompts (approvals, plan confirmations, ask_user).
 *
 * Main Router conversations pass pre-derived items directly from the unified
 * `Needs you` selector instead of guessing over loaded transcript pages.
 */
export function resolvePendingInteractionConfirmations(input: {
  readonly snapshotAuthoritative: boolean;
  readonly readOnly?: boolean;
  readonly interactions: readonly BlockingConfirmationInteractionLike[];
}): readonly BlockingConfirmationItem[] {
  if (!input.snapshotAuthoritative || input.readOnly) {
    return EMPTY_ITEMS;
  }
  const items: BlockingConfirmationItem[] = [];
  const seen = new Set<string>();
  for (const interaction of input.interactions) {
    if (interaction.status !== "pending" || !interaction.id || seen.has(interaction.id)) {
      continue;
    }
    seen.add(interaction.id);
    items.push({
      kind: "interaction",
      id: interaction.id,
      ...(interaction.runId ? { runId: interaction.runId } : {}),
    });
  }
  return items.length > 0 ? items : EMPTY_ITEMS;
}

export function resolveActiveBlockingConfirmationItem(
  items: readonly BlockingConfirmationItem[],
  preferredId: string | null,
): BlockingConfirmationItem | null {
  if (items.length === 0) return null;
  if (preferredId) {
    const match = items.find((item) => item.id === preferredId);
    if (match) return match;
  }
  return items[items.length - 1] ?? null;
}

export function nextBlockingConfirmationTargetId(
  items: readonly BlockingConfirmationItem[],
  currentId: string | null,
): string | null {
  if (items.length === 0) return null;
  if (items.length === 1) return items[0]!.id;
  const currentIndex = currentId
    ? items.findIndex((item) => item.id === currentId)
    : items.length - 1;
  if (currentIndex < 0) return items[items.length - 1]!.id;
  const nextIndex = currentIndex - 1 < 0 ? items.length - 1 : currentIndex - 1;
  return items[nextIndex]!.id;
}

export function blockingConfirmationItemsEqual(
  a: readonly BlockingConfirmationItem[],
  b: readonly BlockingConfirmationItem[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.kind !== right.kind ||
      left.id !== right.id ||
      left.runId !== right.runId
    ) {
      return false;
    }
  }
  return true;
}
