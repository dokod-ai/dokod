export { CustomMCPDialogGate as CustomMCPAddDialog, preloadCustomMCPDialog } from "./presentation/CustomMCPDialogGate";
export { CustomMCPServersPanel } from "./presentation/CustomMCPServersPanel";

/** Drawn only inside a conversation, so the pages that use the dialog and the panel do not load it. */
export const loadCustomMCPRequestCard = async () =>
  (await import("./presentation/CustomMCPCards")).CustomMCPRequestCard;
