import { useEffect, useRef } from "react";
import type { WorkbenchLocation, WorkbenchSurface } from "../modules/agent/contract";
import type { AgentRef } from "../modules/agent-management/contract";

export function FirstInstallLoginNavigation({
  surface,
  target,
  onNavigate,
  resumeHome,
}: {
  surface: WorkbenchSurface;
  target: AgentRef | null;
  onNavigate(location: WorkbenchLocation): void;
  resumeHome: number;
}) {
  const requested = useRef<AgentRef | null>(null);
  const resumed = useRef(resumeHome);

  useEffect(() => {
    if (!target) {
      requested.current = null;
    } else if (surface !== "computers" && requested.current !== target) {
      requested.current = target;
      onNavigate({ surface: "computers", computerId: target.computerId, agentKey: target.agentKey });
    }
  }, [onNavigate, surface, target]);

  useEffect(() => {
    if (resumed.current === resumeHome) return;
    resumed.current = resumeHome;
    if (surface !== "home") onNavigate({ surface: "home" });
  }, [onNavigate, resumeHome, surface]);

  return null;
}
