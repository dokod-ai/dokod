import type { AccountSkill, AccountSkillDetail, AccountSkillsList, BuiltinSkill } from "@dokod/sdk";

export interface SkillArchive {
  id: string;
  name: string;
  archive: Blob;
}

export interface SkillImportRow {
  id: string;
  name: string;
  selected: boolean;
  state: "ready" | "uploading" | "succeeded" | "failed";
  error: string;
}

export interface AccountSkillDetailState {
  skillId: string;
  phase: "idle" | "loading" | "ready" | "error";
  data: AccountSkillDetail | null;
  error: string;
}

export interface AccountSkillsState {
  phase: "idle" | "loading" | "ready" | "error";
  skills: AccountSkill[];
  builtinSkills: BuiltinSkill[];
  imports: SkillImportRow[];
  error: string;
  busy: boolean;
  toggling: string[];
  deleting: string[];
  detail: AccountSkillDetailState;
}

export interface AccountSkillsPort {
  listAll(signal: AbortSignal): Promise<AccountSkillsList>;
  inspect(files: readonly File[]): Promise<SkillArchive[]>;
  create(archive: Blob, signal: AbortSignal): Promise<AccountSkill>;
  detail(id: string, signal: AbortSignal): Promise<AccountSkillDetail>;
  setEnabled(id: string, enabled: boolean, signal: AbortSignal): Promise<AccountSkill>;
  remove(id: string, signal: AbortSignal): Promise<void>;
}
