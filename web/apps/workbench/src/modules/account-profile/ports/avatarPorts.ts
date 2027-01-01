import type { Account } from "../../agent/contract";
import type { AvatarSource, CropArea } from "../contract";
import type { AccountLoginIdentity } from "../domain/accountIdentifier";

export type { AccountLoginIdentity };

export interface AvatarImages {
  read(file: File, signal: AbortSignal): Promise<AvatarSource>;
  crop(source: AvatarSource, area: CropArea, signal: AbortSignal): Promise<Blob>;
  release(source: AvatarSource): void;
}
export interface AccountProfilePort {
  save(image: Blob, signal: AbortSignal): Promise<Account>;
  readLoginIdentities?(signal: AbortSignal): Promise<readonly AccountLoginIdentity[]>;
}
