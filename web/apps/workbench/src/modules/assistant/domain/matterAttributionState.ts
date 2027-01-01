import type { MatterRef } from "@dokod/sdk";
import type { ConversationMatterAttribution } from "../contract";

export const EMPTY_CONVERSATION_MATTER_ATTRIBUTION: ConversationMatterAttribution = {
  refsById: {},
  byInputId: {},
  byRunId: {},
  byTaskThreadId: {},
};

export interface MatterAttributionPatch {
  readonly matters?: readonly MatterRef[];
  readonly inputMattersByInputId?: Readonly<Record<string, readonly string[]>>;
  readonly runMattersByRunId?: Readonly<Record<string, readonly string[]>>;
  readonly taskMatterByThreadId?: Readonly<Record<string, string>>;
}

export interface MatterAttributionApplyOptions {
  /** Monotonic sequence captured BEFORE the request that produced `patch` started. */
  readonly seq: number;
  /** IDs explicitly queried for `byInputId`; when `replaceMissing` is true, absent IDs are cleared. */
  readonly queriedInputIds?: readonly string[];
  /** IDs explicitly queried for `byRunId`; when `replaceMissing` is true, absent IDs are cleared. */
  readonly queriedRunIds?: readonly string[];
  /** IDs explicitly queried for `byTaskThreadId`; when `replaceMissing` is true, absent IDs are cleared. */
  readonly queriedTaskThreadIds?: readonly string[];
  /** When true, queried IDs omitted from `patch` are removed (e.g. deleted/unassigned Matters). */
  readonly replaceMissing?: boolean;
}

/**
 * Tracks per-entity request sequence numbers for one Router conversation so
 * out-of-order responses never overwrite newer Matter attribution, and explicit
 * refreshes remove attribution for deleted or unassigned Matters.
 */
export class MatterAttributionTracker {
  private readonly refSeq = new Map<string, number>();
  private readonly inputSeq = new Map<string, number>();
  private readonly runSeq = new Map<string, number>();
  private readonly taskSeq = new Map<string, number>();

  apply(
    prev: ConversationMatterAttribution | undefined,
    patch: MatterAttributionPatch | null | undefined,
    options: MatterAttributionApplyOptions,
  ): ConversationMatterAttribution {
    const base = prev ?? EMPTY_CONVERSATION_MATTER_ATTRIBUTION;
    if (!patch) return base;
    const {
      seq,
      queriedInputIds = [],
      queriedRunIds = [],
      queriedTaskThreadIds = [],
      replaceMissing = false,
    } = options;

    let refsChanged = false;
    const refsById: Record<string, MatterRef> = { ...base.refsById };
    for (const m of patch.matters ?? []) {
      if (!m.id) continue;
      if (seq < (this.refSeq.get(m.id) ?? 0)) continue;
      this.refSeq.set(m.id, seq);
      const existing = refsById[m.id];
      if (!existing || existing.title !== m.title) {
        refsById[m.id] = { id: m.id, title: m.title };
        refsChanged = true;
      }
    }

    const byInputId = applyListMap(
      base.byInputId,
      patch.inputMattersByInputId,
      this.inputSeq,
      seq,
      queriedInputIds,
      replaceMissing,
    );
    const byRunId = applyListMap(
      base.byRunId,
      patch.runMattersByRunId,
      this.runSeq,
      seq,
      queriedRunIds,
      replaceMissing,
    );
    const byTaskThreadId = applyStringMap(
      base.byTaskThreadId,
      patch.taskMatterByThreadId,
      this.taskSeq,
      seq,
      queriedTaskThreadIds,
      replaceMissing,
    );

    if (
      !refsChanged &&
      byInputId === base.byInputId &&
      byRunId === base.byRunId &&
      byTaskThreadId === base.byTaskThreadId
    ) {
      return base;
    }
    return {
      refsById: refsChanged ? refsById : base.refsById,
      byInputId,
      byRunId,
      byTaskThreadId,
    };
  }
}

function sameStringList(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function applyListMap(
  base: Readonly<Record<string, readonly string[]>>,
  incoming: Readonly<Record<string, readonly string[]>> | undefined,
  seqById: Map<string, number>,
  seq: number,
  queriedIds: readonly string[],
  replaceMissing: boolean,
): Readonly<Record<string, readonly string[]>> {
  let next: Record<string, readonly string[]> | null = null;
  const ensureNext = () => {
    if (!next) next = { ...base };
    return next;
  };
  if (incoming) {
    for (const [id, raw] of Object.entries(incoming)) {
      if (!id || !raw?.length) continue;
      if (seq < (seqById.get(id) ?? 0)) continue;
      seqById.set(id, seq);
      if (!sameStringList(base[id], raw)) {
        ensureNext()[id] = [...raw];
      }
    }
  }
  if (replaceMissing) {
    for (const id of queriedIds) {
      if (!id || incoming?.[id]?.length) continue;
      if (seq < (seqById.get(id) ?? 0)) continue;
      seqById.set(id, seq);
      if (id in (next ?? base)) {
        delete ensureNext()[id];
      }
    }
  }
  return next ?? base;
}

function applyStringMap(
  base: Readonly<Record<string, string>>,
  incoming: Readonly<Record<string, string>> | undefined,
  seqById: Map<string, number>,
  seq: number,
  queriedIds: readonly string[],
  replaceMissing: boolean,
): Readonly<Record<string, string>> {
  let next: Record<string, string> | null = null;
  const ensureNext = () => {
    if (!next) next = { ...base };
    return next;
  };
  if (incoming) {
    for (const [id, value] of Object.entries(incoming)) {
      if (!id || !value) continue;
      if (seq < (seqById.get(id) ?? 0)) continue;
      seqById.set(id, seq);
      if (base[id] !== value) {
        ensureNext()[id] = value;
      }
    }
  }
  if (replaceMissing) {
    for (const id of queriedIds) {
      if (!id || incoming?.[id]) continue;
      if (seq < (seqById.get(id) ?? 0)) continue;
      seqById.set(id, seq);
      if (id in (next ?? base)) {
        delete ensureNext()[id];
      }
    }
  }
  return next ?? base;
}
