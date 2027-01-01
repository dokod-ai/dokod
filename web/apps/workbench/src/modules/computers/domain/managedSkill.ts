import type { AccountSkill, AccountSkillDetail, AccountSkillsList, BuiltinSkill, MarketSkill } from "@dokod/sdk";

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

export interface SkillMarketState {
  phase: "idle" | "loading" | "ready" | "error";
  skills: MarketSkill[];
  error: string;
  installing: string[];
  installErrors: Record<string, string>;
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
  market: SkillMarketState;
}

export interface AccountSkillsPort {
  listAll(signal: AbortSignal): Promise<AccountSkillsList>;
  inspect(files: readonly File[]): Promise<SkillArchive[]>;
  create(archive: Blob, signal: AbortSignal): Promise<AccountSkill>;
  detail(id: string, signal: AbortSignal): Promise<AccountSkillDetail>;
  setEnabled(id: string, enabled: boolean, signal: AbortSignal): Promise<AccountSkill>;
  remove(id: string, signal: AbortSignal): Promise<void>;
  listMarket(signal: AbortSignal): Promise<MarketSkill[]>;
  installFromMarket(id: string, signal: AbortSignal): Promise<AccountSkill>;
}
