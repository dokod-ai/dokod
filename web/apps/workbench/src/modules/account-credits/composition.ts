import { isDesktopShell } from "../../shared/desktopShell";
import { paymentReturnPage } from "../../shared/paymentReturn";
import { SyncDescriptor, type ServiceRegistry } from "@dokod/infra/di";
import { IAccountCredits } from "./contract";
import { AccountCreditsService } from "./application/accountCreditsService";
import { webAccountAppId } from "../../shared/webConfig";
import type { AccountCreditsPort, CreditsNoticePort, CreditsVisibilityPort, RunningComputersPort } from "./ports/accountCreditsPort";

export { createBrowserCreditsVisibility } from "./infrastructure/web/creditsVisibility";
export { createBrowserCreditsNotices } from "./infrastructure/web/creditsNotices";
export { claimLoginCredits } from "./infrastructure/web/loginClaim";

export function registerAccountCreditsServices(
  registry: ServiceRegistry,
  input: {
    accountId: string;
    port: AccountCreditsPort;
    visibility: CreditsVisibilityPort;
    notices: CreditsNoticePort;
    computers: RunningComputersPort;
  }
): void {
  const createSession = async (refreshCredits: () => Promise<void>) => {
    const [{ AccountCenterSession }, { createCenterBrowser }, { createAccountCenterClient }] = await Promise.all([
      import("./application/accountCenterSession"),
      import("./infrastructure/web/accountCenter"),
      import("@dokod/sdk/account-center"),
    ]);
    const commerce = createAccountCenterClient(
      paymentReturnPage(window.location.origin, isDesktopShell()),
      webAccountAppId(),
    );
    return new AccountCenterSession(
      Object.assign(commerce, {
        plans: input.port.readPlans,
        machineMinutes: input.port.readMachineMinutes,
        machineMinutesUsage: input.port.readMachineMinutesUsage,
        tokenUsage: input.port.readTokenUsage,
        tokenOverview: input.port.readTokenOverview,
        resumeBlockedInputs: input.port.resumeBlockedInputs,
      }),
      createCenterBrowser(),
      input.accountId,
      refreshCredits,
    );
  };
  registry.register(
    IAccountCredits,
    new SyncDescriptor(AccountCreditsService, [input.port, input.visibility, input.accountId, createSession, input.notices, input.computers])
  );
}
