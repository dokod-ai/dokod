import type { BubbleMatterRef } from "../../../shared/chat/bubbleMatterContext";

function normalizeAttributionTitle(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export type TaskMatterDisplay =
  | { readonly mode: "breadcrumb"; readonly matter: BubbleMatterRef }
  | { readonly mode: "icon-only"; readonly matter: BubbleMatterRef };

/**
 * Same normalized title (single-Task Matter) renders icon-only to avoid
 * repeating the same text twice; different titles render `Matter / Task`.
 */
export function resolveTaskMatterDisplay(
  matter: BubbleMatterRef | null,
  taskTitle: string,
): TaskMatterDisplay | null {
  if (!matter?.id) return null;
  const matterTitle = normalizeAttributionTitle(matter.title);
  const normalizedTask = normalizeAttributionTitle(taskTitle);
  if (!matterTitle || (normalizedTask && matterTitle === normalizedTask)) {
    return { mode: "icon-only", matter };
  }
  return { mode: "breadcrumb", matter };
}

export function resolveBubbleMatterRefs(
  ids: readonly string[] | undefined,
  titleById: (id: string) => string | undefined,
  excludeMatterId = "",
): BubbleMatterRef[] {
  if (!ids?.length) return [];
  const seen = new Set<string>();
  const out: BubbleMatterRef[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id || id === excludeMatterId || seen.has(id)) continue;
    seen.add(id);
    const title = titleById(id);
    if (title === undefined) continue;
    out.push({ id, title });
  }
  return out;
}
