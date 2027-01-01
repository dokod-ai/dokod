import { subscribe } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import {
  actionErrorMessage,
  actionPending,
  isSelectable,
  type AgentManagementService,
  type ManagedAgent,
} from "../../agent-management/contract";
import { cloudComputers, type IComputerDirectory } from "../../computer-directory/contract";
import type { ChatSetupInput, FirstInstallContinuation } from "../contract";
import { firstInstallReadyDeadlineMs } from "../domain/agentInstallation";
import type { ChatSetup } from "../domain/chatSetup";

export interface ChatSetupHost {
  readonly computers: IComputerDirectory;
  readonly management: AgentManagementService;
  readonly signal: AbortSignal;
  /** Selects the computer being set up on the computers page. */
  show(computerId: string): void;
  /** The computer being set up was deleted. */
  removed(): void;
  finished(): void;
}

/** Runs the setup of a picked Agent, reporting to `setup`; one runs at a time. */
export async function runChatSetup(
  setup: ChatSetup,
  input: ChatSetupInput,
  continuation: FirstInstallContinuation | undefined,
  host: ChatSetupHost,
): Promise<void> {
  const fail = (failedStep: "create" | "install", error: string) => {
    continuation?.cancel();
    if (host.signal.aborted) return;
    Object.assign(setup, { phase: "failed", failedStep, error } satisfies Partial<ChatSetup>);
  };
  if (host.signal.aborted) return;
  if (!input.resume) {
    try {
      setup.computerId = setup.place === "cloud" ? await startedCloudComputer(host.computers, input, setup) : input.macId ?? "";
    } catch (error) {
      fail("create", errorMessage(error));
      return;
    }
    if (host.signal.aborted) return;
    setup.phase = "installing";
    // A new computer lists its Agents before its first report; read them to install.
    await host.management.refreshComputer(setup.computerId).catch(() => {});
    if (host.signal.aborted) return;
  }
  const target = host.management.agents(setup.computerId).find((agent) => agent.ref.agentKey === setup.agentKey);
  if (!target) {
    fail("install", t("assistant.chatSetup.agentNotFound"));
    return;
  }
  host.show(setup.computerId);
  if (!input.resume) {
    const { login } = target.account.store;
    setup.earlierLogin = login?.state === "pending" ? undefined : login?.id;
    if (target.store.management.state !== "installed") void target.install();
  }
  followAgent(setup, target, continuation, host, (error) => fail("install", error));
  // The sign-in may have ended meanwhile, with its push missed. A signed-in Agent is already being read.
  if (input.resume && setup.phase === "sign_in") void host.management.refreshComputer(setup.computerId, host.signal).catch(() => {});
}

/** The account's Cloud Computer once it started, created only when the account has none; throws why it cannot be used. */
async function startedCloudComputer(
  computers: IComputerDirectory,
  input: ChatSetupInput,
  setup: ChatSetup,
): Promise<string> {
  // An earlier attempt whose reply was lost or whose start timed out may have left its computer. Without a current
  // list nothing is created, so a retry never adds a second one.
  await computers.refresh();
  if (computers.store.directory.error) throw new Error(computers.store.directory.error);
  let computer = cloudComputers(computers.store)[0];
  // Installing wakes a computer whose start failed.
  if (computer?.startupErrorCode) return computer.computerId;
  if (!computer) {
    await computers.createCloud(input.computerName);
    computer = cloudComputers(computers.store)[0];
    const refusal = computers.store.activity.createError;
    if (!computer) {
      // The conversation shows it; no other page repeats it.
      computers.dismissCreateError();
      throw new Error(refusal || t("computers.computer.errors.createFailed"));
    }
  }
  setup.computerId = computer.computerId;
  if (await computers.started(computer.computerId)) return computer.computerId;
  computers.dismissCreateError();
  throw new Error(
    computers.find(computer.computerId)?.startupErrorCode === "START_REGION_NO_CAPACITY"
      ? t("common.workRegion.noCapacity")
      : t("assistant.chatSetup.startTimedOut"),
  );
}

/**
 * Follows the picked Agent until it can run, then sends the request once. Unlike the login opened by the computers
 * page, closing the sign-in, cancelling it or looking at other Agents leaves this waiting.
 */
function followAgent(
  setup: ChatSetup,
  target: ManagedAgent,
  continuation: FirstInstallContinuation | undefined,
  host: ChatSetupHost,
  fail: (error: string) => void,
): void {
  const { computers, management: agents } = host;
  const observation = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let watchedDeadline = 0;
  let readyDeadline = 0;
  let sending = false;
  const stop = () => {
    clearTimeout(timeout);
    observation.abort();
    stops.splice(0).forEach((release) => release());
  };
  const finish = (sent: boolean) => {
    if (observation.signal.aborted) return;
    stop();
    continuation?.cancel();
    setup.requestReturned = !sent && setup.request !== "";
    setup.phase = "ready";
    host.finished();
  };
  const watch = (at: number) => {
    if (watchedDeadline === at) return;
    watchedDeadline = at;
    clearTimeout(timeout);
    timeout = at ? setTimeout(update, Math.max(0, at - Date.now())) : undefined;
  };
  const update = () => {
    if (observation.signal.aborted) return;
    if (!computers.find(target.ref.computerId)) {
      stop();
      continuation?.cancel();
      host.removed();
      return;
    }
    const { management, operation, action } = target.store;
    const install = action?.kind === "install" ? action : null;
    const submitting = operation.phase !== "idle" && operation.kind === "install";
    if (submitting || actionPending(install)) {
      watch(!submitting && install ? Date.parse(install.expiresAt) : 0);
      return;
    }
    if (management.state !== "installed") {
      stop();
      fail(
        target.store.error || actionErrorMessage(install?.state === "pending" ? "INSTALLATION_TIMEOUT" : install?.errorCode ?? "") ||
          t("assistant.errors.agentInstallFailed"),
      );
      return;
    }
    const account = target.account.store;
    // A sign-in that succeeded counts before the Agent list shows it, so the wait for the list ends.
    const signedIn = account.status === "signed_in" ||
      (account.login?.state === "succeeded" && account.login.id !== setup.earlierLogin) ||
      (account.status === "unknown" && management.account === "signed_in");
    if (!signedIn && !target.store.sourceSummary.some((source) => source.kind === "api")) {
      setup.phase = "sign_in";
      readyDeadline = 0;
      watch(0);
      return;
    }
    setup.phase = "starting";
    if (!readyDeadline) {
      readyDeadline = Date.now() + firstInstallReadyDeadlineMs;
      void agents.refreshComputer(target.ref.computerId, observation.signal).catch(() => {});
    }
    if (Date.now() >= readyDeadline) return finish(false);
    watch(readyDeadline);
    const available = () => !observation.signal.aborted && isSelectable(target.store) &&
      Boolean(computers.find(target.ref.computerId));
    if (sending || !available()) return;
    if (!continuation || continuation.signal.aborted) return finish(false);
    sending = true;
    void continuation.ready(target, available, () => finish(true)).finally(() => finish(false));
  };
  // A sign-in done in the dokod app or on another page is pushed only with its usage limits; coming back reads it.
  const reread = () => {
    if (setup.phase !== "sign_in") return;
    void agents.refreshComputer(target.ref.computerId, observation.signal).catch(() => {});
  };
  globalThis.window?.addEventListener("focus", reread);
  host.signal.addEventListener("abort", stop);
  const stops = [
    subscribe(target.store, update),
    subscribe(target.account.store, update),
    subscribe(computers.store.directory, update),
    () => globalThis.window?.removeEventListener("focus", reread),
    () => host.signal.removeEventListener("abort", stop),
  ];
  update();
}
