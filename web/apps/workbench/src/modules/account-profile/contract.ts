import { createDecorator } from "@dokod/infra/di";
import type { Account } from "../agent/contract";

export interface AvatarSource { readonly url: string; readonly width: number; readonly height: number; }
export interface CropArea { readonly x: number; readonly y: number; readonly width: number; readonly height: number; }
export interface AccountProfileService {
  readonly _serviceBrand: undefined;
  readonly store: {
    readonly account: Account;
    readonly accountName: string;
    readonly source: AvatarSource | null;
    readonly reading: boolean;
    readonly saving: boolean;
    readonly error: string;
    readonly message: string;
  };
  loadAccountName(): Promise<void>;
  select(file: File): Promise<void>;
  cancel(): void;
  save(area: CropArea): Promise<void>;
}
export const IAccountProfile = createDecorator<AccountProfileService>("dokod-account-profile");
