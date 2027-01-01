import type { AutomationClient, DokodClient } from "@dokod/sdk";
export interface AutomationPort {
  github?: DokodClient["automation"]["github"];
  githubUser?: DokodClient["gitHubConnection"];
  definitions: Pick<
    AutomationClient,
    | "list"
    | "get"
    | "create"
    | "update"
    | "pause"
    | "resume"
    | "delete"
    | "run"
    | "runs"
    | "getRun"
    | "cancelRun"
    | "preview"
  >;
  upload(
    file: File,
    signal: AbortSignal,
    progress: (percent: number) => void,
  ): Promise<string>;
}
