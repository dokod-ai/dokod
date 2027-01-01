import type { Session } from "@dokod/auth";
import { rpcCode } from "../diagnostic-fields.js";
import type { DaemonLog } from "../log.js";
import { computerFetch } from "../mac-fetch.js";
import type { ComponentCall } from "../node-channel.js";
import { nodeData, NodeError } from "../node-transport.js";
import type { HostAgent } from "./host-agents.js";

// On this account's first registration of the Mac, ask Server once to install
// in the VM the Agents the Mac already has. Nothing is saved and no request is
// repeated: the VM forgets its history when it stops, so a second request could
// bring back an Agent the user has removed. What did not install stays
// available in the workbench.
export class AgentSetup {
  private agents: HostAgent[] = [];
  private readonly theirs = new Set<string>();
  private connected = false;
  private hostReady = false;

  constructor(
    found: Promise<HostAgent[]>,
    private readonly computerId: string,
    private readonly session: () => Session,
    private readonly log: DaemonLog,
    private readonly signal: AbortSignal,
  ) {
    void found.then(agents => {
      this.agents = agents;
      this.advance();
    }).catch(error => { if (!signal.aborted) log.error("agent setup", error); });
  }

  hostChanged(ready: boolean) {
    this.hostReady = ready;
    this.advance();
  }

  channelChanged(connected: boolean) {
    this.connected = connected;
    this.advance();
  }

  // An Agent the user has already installed or removed is no longer setup's to
  // decide, however long the search takes.
  called({ method, request }: ComponentCall) {
    const agent = (request as { agentKey?: string } | undefined)?.agentKey;
    if (agent && /\/(Install|Uninstall|Upgrade)Agent$/.test(method)) this.theirs.add(agent);
  }

  private advance() {
    if (!this.connected || !this.hostReady || this.signal.aborted) return;
    const agents = this.agents.filter(agent => !this.theirs.has(agent));
    this.agents = [];
    for (const agent of agents) void this.install(agent);
  }

  // The workbench's own route, with the account it signs in with. Server
  // bounds the call, including a cold VM start on this Mac.
  private async install(agent: HostAgent) {
    const { dokodOrigin, sessionId } = this.session();
    let result: { outcome: string; reason?: string } = { outcome: "requested" };
    try {
      await nodeData(await computerFetch(new URL("/v1/agent-manage/installation", dokodOrigin), {
        method: "PUT", signal: this.signal, redirect: "error", credentials: "omit",
        headers: { cookie: "session_id=" + sessionId, "content-type": "application/json" },
        body: JSON.stringify({ computerId: this.computerId, agentKey: agent, interrupt: false }),
      }));
    } catch (error) {
      result = { outcome: "failed", reason: rpcCode(error instanceof NodeError ? error.reason : error) };
    }
    if (!this.signal.aborted) this.log.component({ event: "agent.setup", component: "agent", agent, ...result });
  }
}
