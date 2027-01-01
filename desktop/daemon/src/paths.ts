import { homedir } from "node:os";
import { join } from "node:path";

// dokod.app (ai.dokod.mac) carries DokodDaemon; local components are signed
// separately and installed by DokodDaemon into its Application Support data.
export const appBundleId = "ai.dokod.mac";
/** DokodDaemon's private data: per-account registrations and shared components. */
export const supportDirectory = () => join(homedir(), "Library", "Application Support", appBundleId);
export const logDirectory = () => join(homedir(), "Library", "Logs", "dokod");
export const socketPath = (support = supportDirectory()) => join(support, "daemon.sock");
