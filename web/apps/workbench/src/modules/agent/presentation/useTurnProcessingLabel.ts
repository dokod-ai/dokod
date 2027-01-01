import { useEffect, useState } from "react";
import type { Computer } from "@dokod/sdk";
import { useDokodI18n } from "../../../i18n";
import {
  FIRST_TURN_AGENT_STARTUP_WINDOW_MS,
  resolveTurnProcessingStage,
} from "../domain/turnProcessingStage";

export function useTurnProcessingLabel(input: {
  readonly active: boolean;
  readonly computers: readonly Computer[];
  readonly agentComputerId?: string;
  readonly workspaceComputerId?: string;
  readonly isFirstTurn: boolean;
  readonly recoveryState?: string;
  readonly defaultLabel: string;
}): string {
  const { t } = useDokodI18n();
  const [startupWindowElapsed, setStartupWindowElapsed] = useState(false);

  const stage = resolveTurnProcessingStage({
    computers: input.computers,
    agentComputerId: input.agentComputerId,
    workspaceComputerId: input.workspaceComputerId,
    isFirstTurn: input.isFirstTurn,
    startupWindowElapsed,
    recoveryState: input.recoveryState,
  });

  useEffect(() => {
    if (!input.active || !input.isFirstTurn) {
      setStartupWindowElapsed(false);
      return;
    }
    if (stage !== "starting_agent") return;
    const timer = window.setTimeout(() => {
      setStartupWindowElapsed(true);
    }, FIRST_TURN_AGENT_STARTUP_WINDOW_MS);
    return () => window.clearTimeout(timer);
  }, [input.active, input.isFirstTurn, stage]);

  if (!input.active) return input.defaultLabel;
  switch (stage) {
    case "waiting_reconnect":
      return t("common.turnStatus.waitingReconnect");
    case "confirming_status":
      return t("common.turnStatus.confirmingStatus");
    case "starting_computer":
      return t("common.turnStatus.startingComputer");
    case "waking_computer":
      return t("common.turnStatus.wakingComputer");
    case "starting_agent":
      return t("common.turnStatus.startingAgent");
    default:
      return input.defaultLabel;
  }
}
