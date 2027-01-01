import type {
  WorkbenchPreferences,
  WorkbenchPreferencesPort,
} from "../../ports/workbenchPreferences";

export function browserWorkbenchPreferences(
  accountId: string,
): WorkbenchPreferencesPort {
  const key = `dokod:workbench:${accountId}`;
  const stringList = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
      : [];
  return {
    read() {
      try {
        const data: unknown = JSON.parse(localStorage.getItem(key) || "null");
        if (!data || typeof data !== "object") return {};
        const candidate = data as Record<string, unknown>;
        return {
          workspaceOrder: stringList(candidate.workspaceOrder),
          agentOrder: stringList(candidate.agentOrder),
          showRouterThreads: candidate.showRouterThreads === true,
        };
      } catch {
        return {};
      }
    },
    write(preferences: WorkbenchPreferences) {
      try {
        localStorage.setItem(key, JSON.stringify(preferences));
      } catch {}
    },
  };
}
