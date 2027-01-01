import { getLocalReadCacheAccount } from "../localReadCache";

const STORAGE_KEY_PREFIX = "dokod.workbench.agentLastModel.v1";

function activeStorageKey(): string {
  const accountId = getLocalReadCacheAccount();
  return accountId ? `${STORAGE_KEY_PREFIX}:${accountId}` : "";
}

export interface ReasoningEffortCapability {
  readonly reasoningKnown?: boolean;
  readonly reasoningEfforts?: readonly { readonly value: string }[];
}

/**
 * Retains a previously selected reasoning effort only when the destination
 * model catalog explicitly confirms support; otherwise resets to Default ("").
 */
export function carryReasoningEffort(
  previous: string | undefined,
  target: ReasoningEffortCapability | undefined,
): string {
  const value = previous?.trim();
  if (!value || value.toLowerCase() === "default" || !target?.reasoningKnown) return "";
  return target.reasoningEfforts?.some((option) => option.value === value) ? value : "";
}

export function buildRouterModelSwitchPatch({
  modelSourceId,
  model,
  previousReasoningEffort,
  targetModel,
}: {
  readonly modelSourceId: string;
  readonly model: string;
  readonly previousReasoningEffort: string | undefined;
  readonly targetModel: ReasoningEffortCapability | undefined;
}): {
  readonly modelSourceId: string;
  readonly model: string;
  readonly reasoningEffort: string;
  readonly speed: string;
  readonly compactThreshold: string;
} {
  return {
    modelSourceId,
    model,
    reasoningEffort: carryReasoningEffort(previousReasoningEffort, targetModel),
    speed: "",
    compactThreshold: "0",
  };
}

export interface RememberedAgentModel {
  readonly modelSourceId: string;
  readonly model: string;
}

interface StoredAgentModelEntry extends RememberedAgentModel {
  readonly updatedAt: number;
}

type StoredAgentModelMap = Record<string, StoredAgentModelEntry>;

function readStore(): StoredAgentModelMap {
  if (typeof window === "undefined") return {};
  const key = activeStorageKey();
  if (!key) return {};
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as StoredAgentModelMap;
  } catch {
    return {};
  }
}

function writeStore(next: StoredAgentModelMap): void {
  if (typeof window === "undefined") return;
  const key = activeStorageKey();
  if (!key) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY_PREFIX);
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {}
}

function computerAgentKey(computerId: string, agentKey: string): string {
  return `${computerId}/${agentKey}`;
}

function bareAgentKey(agentKey: string): string {
  return `agent:${agentKey}`;
}

/**
 * Persists the last-used model for an Agent so switching back restores it across
 * views and page reloads.
 */
export function rememberAgentModel({
  computerId,
  agentKey,
  modelSourceId,
  model,
}: {
  computerId?: string;
  agentKey?: string;
  modelSourceId?: string;
  model?: string;
}): void {
  const normalizedAgent = agentKey?.trim() ?? "";
  const normalizedSource = modelSourceId?.trim() ?? "";
  const normalizedModel = model?.trim() ?? "";
  if (!normalizedAgent || !normalizedSource || !normalizedModel) return;

  const entry: StoredAgentModelEntry = {
    modelSourceId: normalizedSource,
    model: normalizedModel,
    updatedAt: Date.now(),
  };
  const current = readStore();
  const normalizedComputerId = computerId?.trim() ?? "";
  if (normalizedComputerId) {
    current[computerAgentKey(normalizedComputerId, normalizedAgent)] = entry;
  }
  current[bareAgentKey(normalizedAgent)] = entry;
  writeStore(current);
}

/**
 * Recalls the last-used model for an Agent (exact computer + agent first, then
 * agent-level fallback). Callers must still validate the source against the
 * target's current model groups before trusting it.
 */
export function recallAgentModel({
  computerId,
  agentKey,
}: {
  computerId?: string;
  agentKey?: string;
}): RememberedAgentModel | undefined {
  const normalizedAgent = agentKey?.trim() ?? "";
  if (!normalizedAgent) return undefined;
  const current = readStore();
  const normalizedComputerId = computerId?.trim() ?? "";
  const hit =
    (normalizedComputerId ? current[computerAgentKey(normalizedComputerId, normalizedAgent)] : undefined) ??
    current[bareAgentKey(normalizedAgent)];
  if (!hit?.modelSourceId || !hit?.model) return undefined;
  return {
    modelSourceId: hit.modelSourceId,
    model: hit.model,
  };
}

export interface SelectableModelOption {
  readonly value: string;
  readonly label?: string;
  /** Set on a model the plan does not include; it is never chosen for the user. */
  readonly extraUsage?: "off" | "on";
}

export interface SelectableModelGroup {
  readonly value: string;
  readonly kind?: string;
  readonly defaultModelId?: string;
  readonly models: readonly SelectableModelOption[];
  readonly error?: unknown;
}

function pickGroupDefault(group: SelectableModelGroup): SelectableModelOption | undefined {
  if (group.defaultModelId) {
    const match = group.models.find((item) => item.value === group.defaultModelId && !item.extraUsage);
    if (match) return match;
  }
  return group.models.find((item) => Boolean(item.value) && !item.extraUsage);
}

export interface DefaultAgentModelOptions {
  readonly agentKey?: string;
  readonly recommended?: { readonly agentKey?: string; readonly modelSourceId?: string; readonly model?: string } | null;
}

export function pickDefaultAgentModel(
  groups: readonly SelectableModelGroup[],
  options?: DefaultAgentModelOptions,
): { readonly modelSourceId: string; readonly model: string } | null {
  const rec = options?.recommended;
  if (rec?.modelSourceId && rec.model && (!options?.agentKey || !rec.agentKey || rec.agentKey === options.agentKey)) {
    const group = groups.find((g) => !g.error && g.value === rec.modelSourceId);
    if (group?.models.some((m) => m.value === rec.model && !m.extraUsage)) {
      return { modelSourceId: group.value, model: rec.model };
    }
  }
  const official = groups.find((g) => g.kind === "official_subscription" && !g.error && g.models.length > 0);
  if (official) {
    const pick = pickGroupDefault(official);
    if (pick) return { modelSourceId: official.value, model: pick.value };
  }
  for (const g of groups) {
    if (g.error) continue;
    const pick = pickGroupDefault(g);
    if (pick) return { modelSourceId: g.value, model: pick.value };
  }
  return null;
}
