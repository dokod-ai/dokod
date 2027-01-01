import { createContext } from "react";

// Footer refs follow transcript windowing, including late run IDs and handoffs.
// Keep this index local to one Assistant page, outside React render state.
export function createTaskReportFooters() {
  const byRun = new Map<string, Set<HTMLElement>>();
  const listeners = new Set<() => void>();
  function notify() {
    for (const listener of listeners) listener();
  }
  return {
    register(footer: HTMLElement, runs: string) {
      const tokens = runs.split(" ");
      for (const token of tokens) {
        const nodes = byRun.get(token) ?? new Set();
        nodes.add(footer);
        byRun.set(token, nodes);
      }
      notify();
      return () => {
        for (const token of tokens) {
          const nodes = byRun.get(token);
          nodes?.delete(footer);
          if (!nodes?.size) byRun.delete(token);
        }
        notify();
      };
    },
    get: (token: string) => byRun.get(token),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const TaskReportFootersContext = createContext<ReturnType<typeof createTaskReportFooters> | null>(null);
