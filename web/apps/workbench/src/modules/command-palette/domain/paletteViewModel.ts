import type { PaletteGroup, PaletteItem, PaletteTab } from "../contract";
import { PALETTE_TABS } from "../contract";
import { PALETTE_ACTION_GROUPS, type PaletteActionGroup } from "./actionGroups";
import type { PaletteArchivedItem } from "./paletteArchived";
import type { PaletteOutputItem } from "./paletteOutputs";
import type { AuxSourceKind, PaletteSourceItem } from "./paletteSources";

export const PALETTE_SOURCE_GROUPS: readonly AuxSourceKind[] = [
  "workspace",
  "channel",
  "connector",
  "repository",
];

export type PaletteDisplayItem =
  | PaletteItem
  | { readonly kind: "output"; readonly key: string; readonly output: PaletteOutputItem }
  | { readonly kind: "source"; readonly key: string; readonly source: PaletteSourceItem }
  | { readonly kind: "archived"; readonly key: string; readonly archived: PaletteArchivedItem };

export type PaletteActionDisplayGroupId = `actionGroup:${PaletteActionGroup}`;
export type PaletteSourceDisplayGroupId = `sourceGroup:${AuxSourceKind}`;

export type PaletteDisplayGroupId =
  | PaletteGroup["id"]
  | PaletteActionDisplayGroupId
  | PaletteSourceDisplayGroupId
  | "outputs"
  | "sources"
  | "archivedTasks"
  | "archivedProjects";

export interface PaletteDisplayGroup {
  readonly id: PaletteDisplayGroupId;
  readonly label: string;
  readonly items: readonly PaletteDisplayItem[];
}

export interface ComposePaletteTabViewInput {
  readonly activeTab: PaletteTab;
  readonly serviceGroups: readonly PaletteGroup[];
  readonly outputs: readonly PaletteOutputItem[];
  readonly sources: readonly PaletteSourceItem[];
  readonly archived?: readonly PaletteArchivedItem[];
  readonly searching: boolean;
  readonly labels: {
    readonly outputsGroup: string;
    readonly sourcesGroup: string;
    readonly sourceGroups?: Readonly<Record<AuxSourceKind, string>>;
    readonly archivedTasksGroup?: string;
    readonly archivedProjectsGroup?: string;
    readonly actionGroups?: Readonly<Record<PaletteActionGroup, string>>;
  };
}

export interface PaletteTabView {
  readonly groups: readonly PaletteDisplayGroup[];
  readonly items: readonly PaletteDisplayItem[];
  readonly counts: Readonly<Record<PaletteTab, number>>;
}

/** Cycles across the 4 palette category tabs in keyboard Tab / Shift+Tab order. */
export function nextPaletteTab(current: PaletteTab, delta: 1 | -1): PaletteTab {
  const index = PALETTE_TABS.indexOf(current);
  const safeIndex = index < 0 ? 0 : index;
  return PALETTE_TABS[(safeIndex + delta + PALETTE_TABS.length) % PALETTE_TABS.length]!;
}

/**
 * Projects the visible groups, flattened navigable items, and per-tab badge
 * counts for the active `⌘K` tab across Tasks, Outputs, Sources, and Actions.
 */
export function composePaletteTabView(input: ComposePaletteTabViewInput): PaletteTabView {
  const { activeTab, serviceGroups, outputs, sources, archived = [], searching, labels } = input;

  const groupById = new Map<PaletteGroup["id"], PaletteGroup>(
    serviceGroups.map((group) => [group.id, group]),
  );

  const taskCount =
    (groupById.get("recent")?.items.length ?? 0) +
    (groupById.get("assistantThreads")?.items.length ?? 0) +
    (groupById.get("threads")?.items.length ?? 0);
  const actionCount = groupById.get("actions")?.items.length ?? 0;

  const outputDisplayItems: PaletteDisplayItem[] = outputs.map((output) => ({
    kind: "output",
    key: `output:${output.id}`,
    output,
  }));
  const sourceDisplayItems: PaletteDisplayItem[] = sources.map((source) => ({
    kind: "source",
    key: `source:${source.id}`,
    source,
  }));
  const archivedTaskItems: PaletteDisplayItem[] = archived
    .filter((entry) => entry.kind === "task")
    .map((entry) => ({
      kind: "archived",
      key: `archived:task:${entry.id}`,
      archived: entry,
    }));
  const archivedProjectItems: PaletteDisplayItem[] = archived
    .filter((entry) => entry.kind === "project")
    .map((entry) => ({
      kind: "archived",
      key: `archived:project:${entry.id}`,
      archived: entry,
    }));

  let groups: PaletteDisplayGroup[] = [];

  if (activeTab === "outputs") {
    if (outputDisplayItems.length > 0) {
      groups = [{ id: "outputs", label: labels.outputsGroup, items: outputDisplayItems }];
    }
  } else if (activeTab === "sources") {
    if (sourceDisplayItems.length > 0) {
      if (!searching && labels.sourceGroups) {
        const buckets = new Map<AuxSourceKind, PaletteDisplayItem[]>();
        for (const item of sourceDisplayItems) {
          if (item.kind !== "source") continue;
          const bucket = buckets.get(item.source.kind);
          if (bucket) bucket.push(item);
          else buckets.set(item.source.kind, [item]);
        }
        const ordered: PaletteDisplayGroup[] = [];
        for (const kind of PALETTE_SOURCE_GROUPS) {
          const groupItems = buckets.get(kind);
          if (groupItems && groupItems.length > 0) {
            ordered.push({
              id: `sourceGroup:${kind}`,
              label: labels.sourceGroups[kind],
              items: groupItems,
            });
          }
        }
        groups = ordered;
      } else {
        groups = [{ id: "sources", label: labels.sourcesGroup, items: sourceDisplayItems }];
      }
    }
  } else if (activeTab === "actions") {
    const actionsGroup = groupById.get("actions");
    const quickAskGroup = groupById.get("quickAsk");
    if (!searching && actionsGroup && labels.actionGroups) {
      const buckets = new Map<PaletteActionGroup, PaletteDisplayItem[]>();
      const ungrouped: PaletteDisplayItem[] = [];
      for (const item of actionsGroup.items) {
        if (item.kind === "action" && item.action.group) {
          const bucket = buckets.get(item.action.group);
          if (bucket) bucket.push(item);
          else buckets.set(item.action.group, [item]);
        } else {
          ungrouped.push(item);
        }
      }
      const ordered: PaletteDisplayGroup[] = [];
      for (const groupId of PALETTE_ACTION_GROUPS) {
        const groupItems = buckets.get(groupId);
        if (groupItems && groupItems.length > 0) {
          ordered.push({
            id: `actionGroup:${groupId}`,
            label: labels.actionGroups[groupId],
            items: groupItems,
          });
        }
      }
      if (ungrouped.length > 0) {
        ordered.push({
          id: "actions",
          label: actionsGroup.label,
          items: ungrouped,
        });
      }
      if (quickAskGroup && quickAskGroup.items.length > 0) {
        ordered.push(quickAskGroup);
      }
      groups = ordered;
    } else {
      groups = serviceGroups.filter(
        (group) => group.id === "actions" || group.id === "quickAsk",
      );
    }
  } else if (activeTab === "archived") {
    const ordered: PaletteDisplayGroup[] = [];
    if (archivedTaskItems.length > 0) {
      ordered.push({
        id: "archivedTasks",
        label: labels.archivedTasksGroup ?? "Tasks",
        items: archivedTaskItems,
      });
    }
    if (archivedProjectItems.length > 0) {
      ordered.push({
        id: "archivedProjects",
        label: labels.archivedProjectsGroup ?? "Conversations",
        items: archivedProjectItems,
      });
    }
    groups = ordered;
  } else {
    groups = serviceGroups.filter(
      (group) =>
        group.id === "recent" ||
        group.id === "assistantThreads" ||
        group.id === "threads",
    );
  }

  return {
    groups,
    items: groups.flatMap((group) => group.items),
    counts: {
      tasks: taskCount,
      outputs: outputs.length,
      sources: sources.length,
      actions: actionCount,
      archived: archived.length,
    },
  };
}
