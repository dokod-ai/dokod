import { DokodServerError, type DokodClient } from "@dokod/sdk";
import { ComputerUnavailable, type AgentManagementPort } from "../../ports/agentManagementPort";
export function createWebAgentManagementPort(
  agentManage: DokodClient["agentManage"],
): AgentManagementPort {
  /** Runs a computer call; one the Server could not reach the computer for is ComputerUnavailable. */
  const reach = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      if (error instanceof DokodServerError && error.reason === "COMPUTER_UNAVAILABLE") throw new ComputerUnavailable();
      throw error;
    }
  };
  return {
    ...agentManage,
    sources: agentManage.listModelSources,
    saveSource: agentManage.saveModelSource,
    deleteSource: agentManage.deleteModelSource,
    installationActions: (computerId, signal) => reach(() => agentManage.installationActions(computerId, signal)),
    install: (...args) => reach(() => agentManage.install(...args)),
  };
}
