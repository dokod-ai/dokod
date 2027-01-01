export type ChatSetupPlace = "cloud" | "mac";

/** The computer and Agent setup the main conversation walks a new user through. */
export interface ChatSetup {
  place: ChatSetupPlace;
  /** `choosing` until an Agent is picked; `starting` once it can run and the request is about to be sent. */
  phase: "choosing" | "creating" | "installing" | "sign_in" | "starting" | "failed" | "ready";
  computerId: string;
  agentKey: string;
  /** What the user asked for, sent once the Agent can run; empty when they asked for nothing to be done. */
  request: string;
  /** The request, with its files, stays in the composer until it is sent. */
  requestInComposer: boolean;
  /** Setup ended without sending the request, so it goes back to the composer. */
  requestReturned: boolean;
  failedStep: "" | "create" | "install";
  /** The Agent's sign-in that had ended before this setup, which does not count as signing in now. */
  earlierLogin?: string;
  error: string;
}

/** An Agent was picked and its setup has not ended. */
export function chatSetupRunning(setup: Pick<ChatSetup, "phase"> | null): boolean {
  return setup !== null && setup.phase !== "choosing" && setup.phase !== "failed" && setup.phase !== "ready";
}
