import { useEffect, useRef } from "react";
import { useSnapshot } from "valtio";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { Button } from "@dokod/ui-system/components/button";
import { StatusDot } from "@dokod/ui-system/components/status-dot";
import { useDokodI18n } from "../../../i18n";
import { handleTerminalLinks, openTerminalLink } from "../../../shared/terminalLinks";
import type { AgentLoginTerminalService } from "../contract";
import { attachLoginTerminal, type OfficialLoginCommand } from "./officialLoginCommand";

export function AgentLoginTerminal({
  service,
  command,
}: {
  service: AgentLoginTerminalService;
  command: OfficialLoginCommand;
}) {
  const { t } = useDokodI18n();
  const container = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | null>(null);
  const state = useSnapshot(service.store);

  useEffect(() => {
    if (!container.current) return;
    const view = new Terminal({
      cols: 80,
      rows: 20,
      cursorBlink: true,
      fontSize: 13,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      scrollback: 1000,
      disableStdin: true,
      theme: { background: "#141413", foreground: "#f2f2f0" },
    });
    terminal.current = view;
    handleTerminalLinks(view, openTerminalLink);
    const fit = new FitAddon();
    view.loadAddon(fit);
    view.open(container.current);
    fit.fit();
    const encoder = new TextEncoder();
    const data = view.onData((value) => service.write(encoder.encode(value)));
    const binary = view.onBinary((value) =>
      service.write(Uint8Array.from(value, (char) => char.charCodeAt(0))),
    );
    const resize = view.onResize(({ rows, cols }) =>
      service.resize(rows, cols),
    );
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(container.current);
    attachLoginTerminal(view, service, command);
    view.focus();
    return () => {
      observer.disconnect();
      data.dispose();
      binary.dispose();
      resize.dispose();
      service.detach();
      view.dispose();
      terminal.current = null;
    };
  }, [service, command]);

  useEffect(() => {
    if (terminal.current)
      terminal.current.options.disableStdin = state.state !== "connected";
  }, [state.state]);

  const connecting = state.state === "connecting";
  const connected = state.state === "connected";
  const closed = state.state === "closed";
  const failed = Boolean(state.error) && !state.onTargetMac;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div
        className={`overflow-hidden rounded-[var(--radius-input)] border transition-colors ${
          connected
            ? "border-[color-mix(in_srgb,var(--state-success)_38%,var(--border-1))]"
            : failed
              ? "border-[color-mix(in_srgb,var(--state-danger)_45%,var(--border-1))]"
              : "border-[var(--border-1)]"
        } bg-[var(--terminal-node-surface)]`}
      >
        <div
          role="status"
          className={`flex items-center justify-between gap-2 border-b border-[var(--border-1)] bg-[var(--transparency-block)] px-3 py-1.5 text-[11px] leading-4 ${
            connecting ? "dokod-wake-sweep" : ""
          }`}
        >
          <span className="flex min-w-0 items-center gap-2 text-[var(--tooltip-pill-fg)]">
            <StatusDot
              tone={
                connected
                  ? "green"
                  : connecting
                    ? "blue"
                    : failed
                      ? "red"
                      : "neutral"
              }
              pulse={connected}
            />
            <span className="truncate">
              {connecting
                ? t("computers.management.loginTerminal.statusConnecting")
                : connected
                  ? t("computers.management.loginTerminal.statusConnected")
                  : closed
                    ? t("computers.management.loginTerminal.statusClosed")
                    : state.error
                      ? t("computers.management.loginTerminal.statusError")
                      : t("computers.management.loginTerminal.statusIdle")}
            </span>
          </span>
          <span className="shrink-0 font-mono text-[10px] tracking-wider text-[var(--text-tertiary)]">
            PTY
          </span>
        </div>
        <div
          ref={container}
          aria-label={t("computers.management.loginTerminal.ariaLabel")}
          className="h-80 min-w-0 p-2"
        />
      </div>
      {state.error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p
            role="alert"
            className={`m-0 type-meta ${failed ? "text-[var(--state-danger)]" : "text-[var(--text-secondary)]"}`}
          >
            {state.error}
          </p>
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              const view = terminal.current;
              if (!view) return;
              view.reset();
              attachLoginTerminal(view, service, command);
              view.focus();
            }}
          >
            {t("computers.management.loginTerminal.reconnect")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
