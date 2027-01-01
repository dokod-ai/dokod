/**
 * Standalone `local-browser-driver` child process (launched via Electron's
 * `utilityProcess.fork()`). Runs the page driver shared with the cloud browser and
 * connects it to the CdpRelay of the main process, which decides what it can reach.
 */

import { classify, connectBrowser, createPageDriver, type PageDriver } from "@dokod/page-driver";

import type { DriverInvokeInput, DriverToParentMessage, ParentToDriverMessage } from "./protocol.ts";

const CONNECT_TIMEOUT_MS = 10_000;
const SWEEP_INTERVAL_MS = 30_000;

interface ParentPort {
  on(event: "message", listener: (event: { readonly data: ParentToDriverMessage }) => void): void;
  postMessage(message: DriverToParentMessage): void;
}

async function invoke(driver: PageDriver, call: DriverInvokeInput, signal: AbortSignal): Promise<unknown> {
  const { controllerId, driverKey: controllerKey, method, input } = call;
  const { attached } = await driver.invoke("ResolveController", { controllerKey }, signal);
  if (!attached) await driver.invoke("AttachController", { controllerKey, contextId: controllerId }, signal);
  return driver.invoke(method, { ...input, controllerKey }, signal);
}

function start(parentPort: ParentPort): void {
  const running = new Map<string, AbortController>();
  let driver: PageDriver;

  const run = async (requestId: string, call: DriverInvokeInput) => {
    const abort = new AbortController();
    running.set(requestId, abort);
    try {
      const data = await invoke(driver, call, abort.signal);
      parentPort.postMessage({ type: "result", requestId, ok: true, data });
    } catch (error) {
      const { report } = error as { report?: Record<string, unknown> };
      parentPort.postMessage({
        type: "result",
        requestId,
        ok: false,
        failure: classify(error, call.method),
        ...(report ? { report } : {}),
      });
    } finally {
      running.delete(requestId);
    }
  };

  const init = (message: Extract<ParentToDriverMessage, { type: "init" }>) => {
    const headers = { Authorization: `Bearer ${message.cdpToken}` };
    const endpoint = (controllerId: string, driverKey: string) => `${message.cdpEndpoint}/controller/${controllerId}/${driverKey}`;
    driver = createPageDriver(
      (controllerId, driverKey, signal) => connectBrowser(endpoint(controllerId, driverKey), { headers, timeoutMs: CONNECT_TIMEOUT_MS, signal }),
      {
        // The relay treats what a script opens as opened by the operation that runs it.
        scriptEndpoint: (controllerId, driverKey) => ({ url: endpoint(controllerId, driverKey), headers }),
      },
    );
    setInterval(() => driver.sweep(), SWEEP_INTERVAL_MS).unref();
    parentPort.postMessage({ type: "ready" });
  };

  parentPort.on("message", ({ data: message }) => {
    switch (message.type) {
      case "init":
        init(message);
        return;
      case "invoke":
        void run(message.requestId, message);
        return;
      case "cancel":
        running.get(message.requestId)?.abort(new Error("The operation was canceled."));
        return;
      case "release":
        void driver.invoke("DetachController", { controllerKey: message.driverKey }, new AbortController().signal);
        return;
      case "shutdown":
        process.exit(0);
    }
  });
}

start((process as unknown as { parentPort: ParentPort }).parentPort);
