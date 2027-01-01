import type { Terminal } from "@xterm/xterm";
import type { AgentLogin, AgentLoginTerminalService } from "../contract";

const claudeSubscriptionCommand = "claude auth login --claudeai";
export type OfficialLoginCommand = typeof claudeSubscriptionCommand | null;

export function officialLoginCommand(
  agentKey: string,
  { methodKind, methodId }: Pick<AgentLogin, "methodKind" | "methodId">,
): OfficialLoginCommand {
  if (agentKey === "claude-code" && methodKind === "terminal" && methodId === "claudeai") {
    return claudeSubscriptionCommand;
  }
  return null;
}

export function attachLoginTerminal(
  view: Terminal,
  service: Pick<AgentLoginTerminalService, "attach">,
  command: OfficialLoginCommand,
) {
  if (command) view.writeln(`$ ${command}`);
  service.attach(view.rows, view.cols, (bytes) => view.write(bytes));
}
