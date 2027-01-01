import { SyncDescriptor, type ServiceRegistry } from "@dokod/infra/di";
import type { Account } from "../agent/contract";
import { IAccountProfile } from "./contract";
import { AccountProfileService } from "./application/accountProfileService";
import { createBrowserAvatarImages } from "./infrastructure/web/avatarImages";
import type { AccountProfilePort } from "./ports/avatarPorts";

export function registerAccountProfileServices(registry: ServiceRegistry, account: Account, port: AccountProfilePort, onUpdated: (account: Account) => void): void {
  registry.register(IAccountProfile, new SyncDescriptor(AccountProfileService, [account, createBrowserAvatarImages(), port, onUpdated]));
}
