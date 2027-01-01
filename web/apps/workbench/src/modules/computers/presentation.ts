import { ensureI18nNamespaces } from "../../i18n";
import { lazyInlineCard } from "../../shared/chat/lazyInlineCard";
import { preloadableLazy } from "../../shared/preloadableLazy";

const computersPage = preloadableLazy(async () => {
  const [{ ComputersPage }] = await Promise.all([
    import("./presentation/ComputersPage"),
    ensureI18nNamespaces(["computers", "assistantSettings"]),
  ]);
  return { default: ComputersPage };
}, "computers");
const connectorsPage = preloadableLazy(async () => {
  const [{ ConnectorsPage }] = await Promise.all([
    import("./presentation/AccountConnectors"),
    ensureI18nNamespaces(["computers", "drive"]),
  ]);
  return { default: ConnectorsPage };
}, "connectors");

export type { UnifiedComputerAgentsController } from "./presentation/ComputersPage";
export const ComputersPage = computersPage.Component;
export const ConnectorsPage = connectorsPage.Component;
export function preloadComputersPage(): Promise<void> {
  return computersPage.preload();
}
export function preloadConnectorsPage(): Promise<void> {
  return connectorsPage.preload();
}
export {
  NewComputerDialogGate,
  preloadNewComputerDialog,
} from "./presentation/NewComputerDialogGate";
export {
  InstallAgentDialogGate,
  preloadInstallAgentDialog,
} from "./presentation/InstallAgentDialogGate";
export {
  ConnectorGuidanceDialogGate as ConnectorGuidanceDialog,
} from "./presentation/ConnectorGuidanceDialogGate";

export const ConnectorRequestCard = lazyInlineCard(async () => ({
  default: (await import("./presentation/ConnectorRequestCard")).ConnectorRequestCard,
}));

