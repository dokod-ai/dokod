import "../../../../scripts/resolveTestModules.mjs";
import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TerminalEnd } from "@dokod/sdk";
import { deWorkspaces } from "../../../i18n/locales/de.workspaces.ts";
import { enWorkspaces } from "../../../i18n/locales/en.workspaces.ts";
import type { WorkspaceTerminal } from "../contract";
import type { Computer } from "../domain/workspace";
import type { TerminalStream } from "../ports/terminalTransport";
import type { WorkspacePort } from "../ports/workspacePort";

const { TerminalOpenError } = await import("@dokod/sdk");
const { ensureI18nNamespaces, setDokodLocale } = await import("../../../i18n/runtime.ts");
const { computerTimeUsedUpMessage } = await import("../../../shared/errors.ts");
const { WorkspaceTerminalSession } = await import("./terminal.ts");

const settled = () => new Promise((resolve) => setImmediate(resolve));

/** Connects one Cloud Computer terminal over the given stream. */
async function connect(open: () => Promise<TerminalStream>, timeUsedUp = false): Promise<WorkspaceTerminal> {
  const terminal: WorkspaceTerminal = {
    computerId: "", directory: "", phase: "idle", error: "", refusal: "", exitCode: null, waking: false,
  };
  const computer = { computerId: "computer-1", kind: "cloud", status: "ready", defaultDirectory: "/workspace" } as Computer;
  const port = {
    openTerminal: async () => ({ url: "wss://dokod.example/terminal", token: "one-time", expiresAt: "" }),
    timeUsedUp: async () => timeUsedUp,
  } as unknown as WorkspacePort;
  const directory = { find: () => computer, statusOf: () => "ready", markRunning() {} };
  const session = new WorkspaceTerminalSession({ terminal }, port, { open }, directory, new AbortController().signal);
  await session.connect(computer.computerId, "/workspace");
  await settled();
  return terminal;
}

const droppedStream = (end: TerminalEnd) => async (): Promise<TerminalStream> => ({
  ended: Promise.resolve(end),
  write() {},
  resize() {},
  close() {},
});

test("a terminal that drops or does not open says why in the active language", async () => {
  await ensureI18nNamespaces(["workspaces"]);
  for (const [locale, { execution }] of [["en", enWorkspaces], ["de", deWorkspaces]] as const) {
    await setDokodLocale(locale);

    const dropped = await connect(droppedStream({ kind: "closed", reason: "unavailable" }));
    assert.equal(dropped.phase, "error");
    assert.equal(dropped.error, execution.terminalUnavailable);

    const refused = await connect(() => Promise.reject(new TerminalOpenError("timeout")));
    assert.equal(refused.phase, "error");
    assert.equal(refused.error, execution.terminalTimedOut);
  }
});

test("a terminal dropped because Cloud Computer time ran out says that instead", async () => {
  await setDokodLocale("de");
  const terminal = await connect(droppedStream({ kind: "closed", reason: "unavailable" }), true);
  assert.equal(terminal.error, computerTimeUsedUpMessage());
  assert.equal(terminal.refusal, "time");
});
