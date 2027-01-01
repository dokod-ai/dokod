import { ServiceOwnership, type ServiceRegistry } from "@dokod/infra/di";
import type { GitHubConnectionClient } from "@dokod/sdk";
import { gitHubCallbackChannel, type gitHubCallbackInput } from "../../shared/githubConnection";
import { ISettingsGitHubCallback } from "./contract";
import { GitHubCallbackService } from "./application/github-callback-service";

export function registerGitHubCallbackService(
  registry: ServiceRegistry,
  github: GitHubConnectionClient,
  input: ReturnType<typeof gitHubCallbackInput>,
): void {
  const service = new GitHubCallbackService(
    input,
    github,
    (result) => {
      const channel = gitHubCallbackChannel(input.state);
      channel.postMessage(result);
      channel.close();
    },
  );
  registry.registerInstance(ISettingsGitHubCallback, service, {
    ownership: ServiceOwnership.Owned,
  });
}
