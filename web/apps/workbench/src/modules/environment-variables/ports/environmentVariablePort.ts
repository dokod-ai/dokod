import type { EnvironmentVariableClient } from "@dokod/sdk";
export type EnvironmentVariablePort = Pick<EnvironmentVariableClient, "getRequest" | "saveRequest" | "continueRequest" | "dismissRequest">;
