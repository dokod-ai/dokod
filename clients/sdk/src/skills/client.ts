import type { DokodTransport } from "../transport/client.js";
import type { UploadClient } from "../resources/service.js";

export interface AccountSkill {
  id: string;
  dir: string;
  name: string;
  description: string;
  sha256: string;
  sizeBytes: string;
  enabled: boolean;
  /** The market Skill it was installed from; empty when it did not come from the market. */
  marketSkillId: string;
  createdAt: string;
  updatedAt: string;
}

/** A Skill the market lists now. */
export interface MarketSkill {
  id: string;
  dir: string;
  name: string;
  description: string;
}

export interface AccountSkillDetail {
  skill: AccountSkill;
  content: string;
  files: string[];
}

export interface BuiltinSkill {
  key: string;
  name: string;
  description: string;
}

export interface AccountSkillsList {
  skills: AccountSkill[];
  builtinSkills: BuiltinSkill[];
}

export function createSkillClient(
  transport: DokodTransport<"skill">,
  upload: Pick<UploadClient, "file">,
) {
  const { api } = transport;
  return {
    async list(signal: AbortSignal): Promise<AccountSkill[]> {
      return (
        (await api.listAccountSkills<{ skills?: AccountSkill[] }>(signal))
          .skills ?? []
      );
    },
    async listAll(signal: AbortSignal): Promise<AccountSkillsList> {
      const reply = await api.listAccountSkills<{
        skills?: AccountSkill[];
        builtinSkills?: BuiltinSkill[];
      }>(signal);
      return {
        skills: reply.skills ?? [],
        builtinSkills: reply.builtinSkills ?? [],
      };
    },
    async create(archive: Blob, signal: AbortSignal): Promise<AccountSkill> {
      const resourceId = await upload.file(
        archive,
        signal,
        undefined,
        "skill-packages",
      );
      return api.createAccountSkill<AccountSkill>(signal, { body: { resourceId } });
    },
    detail(
      id: string,
      signal: AbortSignal,
    ): Promise<AccountSkillDetail> {
      return api.getAccountSkill<AccountSkillDetail>(signal, { path: { id } });
    },
    async replace(
      id: string,
      archive: Blob,
      signal: AbortSignal,
    ): Promise<AccountSkill> {
      const resourceId = await upload.file(
        archive,
        signal,
        undefined,
        "skill-packages",
      );
      return api.replaceAccountSkill<AccountSkill>(signal, { path: { id }, body: { resourceId } });
    },
    setEnabled(
      id: string,
      enabled: boolean,
      signal: AbortSignal,
    ): Promise<AccountSkill> {
      return api.setAccountSkillEnabled<AccountSkill>(signal, { path: { id }, body: { enabled } });
    },
    async remove(id: string, signal: AbortSignal): Promise<void> {
      await api.deleteAccountSkill<{ id?: string }>(signal, { path: { id } });
    },
    async listMarket(signal: AbortSignal): Promise<MarketSkill[]> {
      return (await api.listMarketSkills<{ skills?: MarketSkill[] }>(signal)).skills ?? [];
    },
    /** Copies a listed market Skill into the account, enabled. */
    installFromMarket(id: string, signal: AbortSignal): Promise<AccountSkill> {
      return api.installMarketSkill<AccountSkill>(signal, { path: { id }, body: {} });
    },
  };
}

export type SkillClient = ReturnType<typeof createSkillClient>;
