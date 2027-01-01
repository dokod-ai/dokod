import { proxy } from "valtio/vanilla";
import {
  DokodRequestError,
  DokodServerError,
  type ModelInputSnapshot,
  type PromptDebugClient,
  type PromptDebugSettings,
  type PromptDebugSkillOverride,
} from "@dokod/sdk";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";

export const PROMPT_DEBUG_POLICY_KEYS = [
  "router",
  "development",
  "subtask",
  "guest_router",
  "guest_chat",
] as const;
export type PromptDebugPolicyKey = (typeof PROMPT_DEBUG_POLICY_KEYS)[number];

export const PROMPT_DEBUG_SKILL_ROOTS = ["task", "common", "router"] as const;
export type PromptDebugSkillRoot = (typeof PROMPT_DEBUG_SKILL_ROOTS)[number];

export interface PromptDebugPolicyDraft {
  enabled: boolean;
  text: string;
}

export interface PromptDebugSkillDraft {
  id: string;
  root: PromptDebugSkillRoot;
  name: string;
  content: string;
  extraFiles: ReadonlyArray<readonly [string, string]>;
  expanded: boolean;
}

function emptyPolicyDrafts(): Record<PromptDebugPolicyKey, PromptDebugPolicyDraft> {
  return {
    router: { enabled: false, text: "" },
    development: { enabled: false, text: "" },
    subtask: { enabled: false, text: "" },
    guest_router: { enabled: false, text: "" },
    guest_chat: { enabled: false, text: "" },
  };
}

function normalizeRoot(root: string): PromptDebugSkillRoot {
  return root === "common" || root === "router" || root === "task" ? root : "task";
}

function defineFileEntries(
  extraFiles: ReadonlyArray<readonly [string, string]>,
  skillMarkdown: string,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [rel, body] of extraFiles) {
    Object.defineProperty(files, rel, {
      value: body,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  Object.defineProperty(files, "SKILL.md", {
    value: skillMarkdown,
    enumerable: true,
    configurable: true,
    writable: true,
  });
  return files;
}

function settingsSignature(value: PromptDebugSettings): string {
  const policies: Record<string, string> = {};
  for (const key of PROMPT_DEBUG_POLICY_KEYS) {
    const text = value.policyOverrides?.[key];
    if (typeof text === "string") policies[key] = text;
  }
  if (value.systemPrompt != null && policies.router === undefined) {
    policies.router = value.systemPrompt;
  }
  const skills = [...(value.skillOverrides ?? [])]
    .map((s) => ({
      root: s.root,
      name: s.name.trim(),
      files: Object.entries(s.files).sort(([a], [b]) => a.localeCompare(b)),
    }))
    .sort((a, b) => a.root.localeCompare(b.root) || a.name.localeCompare(b.name));
  return JSON.stringify({ captureInput: value.captureInput, policies, skills });
}

export class PromptDebugService {
  readonly _serviceBrand = undefined;
  readonly store = proxy({
    loaded: false,
    loading: false,
    saving: false,
    error: "",
    saved: false,
    dirty: false,
    captureInput: false,
    activePolicy: "router" as PromptDebugPolicyKey,
    policies: emptyPolicyDrafts(),
    skills: [] as PromptDebugSkillDraft[],
    inputInspectionEnabled: false,
    input: {
      open: false,
      loading: false,
      error: "",
      threadId: "",
      runId: "",
      snapshot: null as ModelInputSnapshot | null,
    },
  });
  private lifetime = new AbortController();
  private observation: AbortController | null = null;
  private baselineSignature: string | null = null;
  private nextDraftSeq = 1;
  private draftVersion = 0;

  constructor(private readonly api: PromptDebugClient) {}

  private buildSubmission(): PromptDebugSettings {
    const policyOverrides: Record<string, string> = {};
    for (const key of PROMPT_DEBUG_POLICY_KEYS) {
      const entry = this.store.policies[key];
      if (entry.enabled) policyOverrides[key] = entry.text;
    }
    const skillOverrides: PromptDebugSkillOverride[] = this.store.skills.map((s) => ({
      root: s.root,
      name: s.name.trim(),
      files: defineFileEntries(s.extraFiles, s.content),
    }));
    return {
      systemPrompt: policyOverrides.router ?? null,
      captureInput: this.store.captureInput,
      ...(Object.keys(policyOverrides).length > 0 ? { policyOverrides } : {}),
      ...(skillOverrides.length > 0 ? { skillOverrides } : {}),
    };
  }

  private markDraftMutated(): void {
    this.draftVersion += 1;
    this.store.saved = false;
    this.store.error = "";
    this.store.dirty =
      this.baselineSignature !== null &&
      settingsSignature(this.buildSubmission()) !== this.baselineSignature;
  }

  selectPolicy(key: PromptDebugPolicyKey): void {
    this.store.activePolicy = key;
  }

  async importPolicyPrompt(key: PromptDebugPolicyKey, file: File): Promise<void> {
    const startVersion = this.draftVersion;
    try {
      const text = await file.text();
      if (this.lifetime.signal.aborted || this.draftVersion !== startVersion) return;
      this.store.policies[key].enabled = true;
      this.store.policies[key].text = text;
      this.markDraftMutated();
    } catch (error) {
      if (!this.lifetime.signal.aborted) this.store.error = message(error);
    }
  }

  changePolicyText(key: PromptDebugPolicyKey, text: string): void {
    if (text === this.store.policies[key].text) return;
    this.store.policies[key].text = text;
    this.markDraftMutated();
  }

  changePolicyOverride(key: PromptDebugPolicyKey, enabled: boolean): void {
    if (this.store.policies[key].enabled === enabled) return;
    this.store.policies[key].enabled = enabled;
    this.markDraftMutated();
  }

  changeCapture(enabled: boolean): void {
    if (this.store.captureInput === enabled) return;
    this.store.captureInput = enabled;
    this.markDraftMutated();
  }

  addSkillOverride(): void {
    this.store.skills.push({
      id: `skill-draft-${this.nextDraftSeq++}`,
      root: "task",
      name: "",
      content: "",
      extraFiles: [],
      expanded: true,
    });
    this.markDraftMutated();
  }

  updateSkillRoot(id: string, root: PromptDebugSkillRoot): void {
    const item = this.store.skills.find((s) => s.id === id);
    if (!item || item.root === root) return;
    item.root = root;
    this.markDraftMutated();
  }

  updateSkillName(id: string, name: string): void {
    const item = this.store.skills.find((s) => s.id === id);
    if (!item || item.name === name) return;
    item.name = name;
    this.markDraftMutated();
  }

  updateSkillContent(id: string, content: string): void {
    const item = this.store.skills.find((s) => s.id === id);
    if (!item || item.content === content) return;
    item.content = content;
    this.markDraftMutated();
  }

  async importSkillMarkdown(id: string, file: File): Promise<void> {
    const startVersion = this.draftVersion;
    try {
      const text = await file.text();
      if (this.lifetime.signal.aborted || this.draftVersion !== startVersion) return;
      this.updateSkillContent(id, text);
    } catch (error) {
      if (!this.lifetime.signal.aborted) this.store.error = message(error);
    }
  }

  toggleSkillExpanded(id: string): void {
    const item = this.store.skills.find((s) => s.id === id);
    if (item) item.expanded = !item.expanded;
  }

  removeSkillOverride(id: string): void {
    const index = this.store.skills.findIndex((s) => s.id === id);
    if (index < 0) return;
    this.store.skills.splice(index, 1);
    this.markDraftMutated();
  }

  async resetAllOverrides(): Promise<void> {
    await this.commitSubmission({ systemPrompt: null, captureInput: this.store.captureInput });
  }

  async load(): Promise<void> {
    if (this.store.loading || this.store.loaded) return;
    this.store.loading = true;
    try {
      const value = await this.api.get(this.lifetime.signal);
      if (!this.lifetime.signal.aborted) this.accept(value);
    } catch (error) {
      if (!this.lifetime.signal.aborted) this.store.error = message(error);
    } finally {
      if (!this.lifetime.signal.aborted) this.store.loading = false;
    }
  }

  private validateDraft(): string | null {
    for (const key of PROMPT_DEBUG_POLICY_KEYS) {
      const entry = this.store.policies[key];
      if (entry.enabled && !entry.text.trim()) {
        return t("assistant.developer.promptDebug.emptyPromptError");
      }
    }
    const seen = new Set<string>();
    for (const s of this.store.skills) {
      const name = s.name.trim();
      if (!name) return t("assistant.developer.promptDebug.emptySkillNameError");
      if (!s.content.trim()) return t("assistant.developer.promptDebug.emptySkillContentError");
      const pair = `${s.root}/${name}`;
      if (seen.has(pair)) return t("assistant.developer.promptDebug.duplicateSkillError");
      seen.add(pair);
    }
    return null;
  }

  async save(): Promise<void> {
    if (this.store.saving || !this.store.loaded) return;
    const validationError = this.validateDraft();
    if (validationError) {
      this.store.error = validationError;
      return;
    }
    await this.commitSubmission(this.buildSubmission());
  }

  private async commitSubmission(submitted: PromptDebugSettings): Promise<void> {
    if (this.store.saving || !this.store.loaded) return;
    this.store.saving = true;
    this.store.error = "";
    this.store.saved = false;
    const submittedSig = settingsSignature(submitted);
    try {
      const value = await this.api.save(submitted, this.lifetime.signal);
      if (!this.lifetime.signal.aborted) {
        this.accept(value);
        this.store.saved = true;
      }
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      this.store.error = message(error);
      if (!(error instanceof DokodRequestError) || error.uncertain) {
        try {
          const current = await this.api.get(this.lifetime.signal);
          if (!this.lifetime.signal.aborted && settingsSignature(current) === submittedSig) {
            this.accept(current);
            this.store.saved = true;
          }
        } catch {
          /* The draft remains intact for an explicit retry. */
        }
      }
    } finally {
      if (!this.lifetime.signal.aborted) this.store.saving = false;
    }
  }

  private accept(value: PromptDebugSettings): void {
    const policies = emptyPolicyDrafts();
    for (const key of PROMPT_DEBUG_POLICY_KEYS) {
      const text = value.policyOverrides?.[key];
      if (typeof text === "string") policies[key] = { enabled: true, text };
    }
    if (value.systemPrompt != null && !policies.router.enabled) {
      policies.router = { enabled: true, text: value.systemPrompt };
    }
    const skills: PromptDebugSkillDraft[] = (value.skillOverrides ?? []).map((s) => {
      const extraFiles: Array<readonly [string, string]> = [];
      let content = "";
      for (const [rel, body] of Object.entries(s.files)) {
        if (rel === "SKILL.md") content = body;
        else extraFiles.push([rel, body]);
      }
      return {
        id: `skill-${this.nextDraftSeq++}`,
        root: normalizeRoot(s.root),
        name: s.name,
        content,
        extraFiles,
        expanded: false,
      };
    });
    this.draftVersion += 1;
    this.baselineSignature = settingsSignature(value);
    Object.assign(this.store, {
      loaded: true,
      error: "",
      dirty: false,
      policies,
      skills,
      captureInput: value.captureInput,
      inputInspectionEnabled: value.captureInput,
    });
    if (!value.captureInput && this.store.input.open) this.closeInput();
  }

  async openInput(threadId: string, runId: string): Promise<void> {
    if (!this.store.inputInspectionEnabled) return;
    this.observation?.abort();
    const request = (this.observation = new AbortController());
    Object.assign(this.store.input, {
      open: true,
      loading: true,
      error: "",
      threadId,
      runId,
      snapshot: null,
    });
    try {
      const snapshot = await this.api.input(threadId, runId, request.signal);
      if (!request.signal.aborted) this.store.input.snapshot = snapshot;
    } catch (error) {
      if (!request.signal.aborted) {
        this.store.input.error =
          error instanceof DokodServerError && error.reason === "NOT_FOUND"
            ? t("assistant.developer.promptDebug.noInputRecord")
            : message(error);
      }
    } finally {
      if (!request.signal.aborted) this.store.input.loading = false;
    }
  }

  closeInput(): void {
    this.observation?.abort();
    this.store.input.open = false;
  }

  dispose(): void {
    this.lifetime.abort();
    this.observation?.abort();
  }
}

function message(error: unknown): string {
  return errorMessage(error, t("assistant.developer.promptDebug.loadFailed"));
}
