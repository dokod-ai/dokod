import type { DokodClient } from "@dokod/sdk";
import { t } from "../../../../i18n";
import { localTimeZone } from "../../../../shared/timeZone";
import { minutesRefuse } from "../../../account-credits/domain/credits";
import type { WorkspacePort } from "../../ports/workspacePort";
import type { Computer, WorkspaceTask } from "../../domain/workspace";
const display = (computer: Computer): Computer => ({
  ...computer,
  name: computer.name || t("common.computer.defaultName"),
});
export function createWebWorkspacePort(
  client: Pick<DokodClient, "workspace" | "thread" | "account">,
): WorkspacePort {
  return {
    ...client.workspace,
    resizeDisk: (id, diskMib, signal) =>
      client.workspace.resizeDisk(id, diskMib, signal).then(display),
    windowMinutes: async (computerId, signal) => {
      if (!(await client.account.machineMinutes(signal)).enforced) return null;
      const usage = await client.account.machineMinutesUsage(signal, localTimeZone());
      const used = usage.computers.find((computer) => computer.computerId === computerId);
      return { minutes: used?.minutes ?? 0, rate: used?.spec ? { spec: used.spec, weight: used.weight } : null };
    },
    timeUsedUp: async (signal) => {
      const minutes = await client.account.machineMinutes(signal);
      return minutes.enforced && minutesRefuse(minutes);
    },
    tasks: async (computerId, signal, options) => {
      const page = await client.thread.threadsPage(
        { workspaceComputerId: computerId, cursor: options?.cursor, limit: options?.limit ?? 30 },
        signal,
      );
      const items = page.threads.flatMap((thread) => {
        if (!thread.id) return [];
        const task: WorkspaceTask = {
          id: thread.id,
          title: thread.title?.trim() || t("workspaces.common.untitledTask"),
          status: thread.status ?? "",
          runState: thread.currentRunState ?? "",
          createdAt: thread.createdAt ?? "",
          ...(thread.agentKey ? { agentKey: thread.agentKey } : {}),
        };
        return [task];
      });
      return { items, nextCursor: page.nextCursor ?? "" };
    },
  };
}
