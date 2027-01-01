import type { Session } from "@dokod/auth";

export type Channel = "starting" | "connected" | "disconnected" | "sign-in-required" | "unbound" | "error" | "stopped";

export type ConnectionPathKind = "direct" | "relay";

export type ConnectionPath = {
  direct: number;
  relay: number;
  last?: ConnectionPathKind;
};

/** The local Computer as DokodDaemon reports it. */
export type ComputerStatus = {
  component: { installed: boolean; version?: string; expected: string };
  registration: { saved: boolean; computerId?: string };
  /** Private to the Desktop main process. Never expose this path to web content. */
  agentSocket?: string;
  /** Per-account preference, independent of channel availability. */
  desired: "online" | "standby";
  channel: Channel;
  services: { workspace: boolean; agent: boolean };
  gateway: boolean;
  remoteExecutionAvailable: boolean;
  connectionPath?: ConnectionPath;
  message?: string;
  log: string;
};

export type StartRequest = Pick<Session, "dokodOrigin" | "accountId"> & {
  automatic?: boolean;
  /** Desktop launch only. Login-item restore and later auth changes do not request this. */
  prewarm?: boolean;
};

export type ComputerRoutes = {
  "GET /components/computer": { request: undefined; reply: ComputerStatus };
  "POST /components/computer/start": { request: StartRequest; reply: ComputerStatus };
  "POST /components/computer/stop": { request: undefined; reply: ComputerStatus };
};
