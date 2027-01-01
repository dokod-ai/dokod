import type { DokodClient } from "@dokod/sdk";
import type { AutomationPort } from "../../ports/automationPort";

export function createAutomationPort(client: Pick<DokodClient, "automation" | "gitHubConnection" | "upload">): AutomationPort {
  return {
    definitions: client.automation,
    github: client.automation.github,
    githubUser: client.gitHubConnection,
    upload: (file, signal, progress) =>
      client.upload.file(file, signal, progress, "automations"),
  };
}
