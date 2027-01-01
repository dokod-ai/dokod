import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { useDokodI18n } from "../../../i18n";
import { handleTerminalLinks, openTerminalLink } from "../../../shared/terminalLinks";
import {
  IWorkspaceCatalog,
  type WorkspaceTerminal as WorkspaceTerminalState,
} from "../contract";

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export function WorkspaceTerminalView({
  active,
  state,
  onConnect,
}: {
  active: boolean;
  state: DeepReadonly<WorkspaceTerminalState>;
  onConnect(): void;
}) {
  const { t } = useDokodI18n();
  const service = useService(IWorkspaceCatalog);
  const container = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const viewRef = useRef<Terminal | null>(null);
  // Any program can print a link whose text hides its address, so the user checks it first.
  const [link, setLink] = useState({ url: "", open: false });
  const closeLink = () => setLink((current) => ({ ...current, open: false }));
  useEffect(() => {
    const host = container.current;
    if (!host) return;
    const view = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      theme: { background: "#141413", foreground: "#f2f2f0" },
    });
    const fit = new FitAddon();
    fitRef.current = fit;
    viewRef.current = view;
    handleTerminalLinks(view, (url) => setLink({ url, open: true }));
    view.loadAddon(fit);
    view.open(host);
    const fitHost = () => {
      if (host.clientWidth === 0 || host.clientHeight === 0) return;
      fit.fit();
    };
    const encoder = new TextEncoder();
    const data = view.onData((value) => service.writeTerminal(encoder.encode(value)));
    const binary = view.onBinary((value) =>
      service.writeTerminal(Uint8Array.from(value, (char) => char.charCodeAt(0))),
    );
    const resize = view.onResize(({ cols, rows }) => service.resizeTerminal(cols, rows));
    // The terminal lives in the service; remounting this view replays its buffered
    // output in rAF-paced 24KB slices so 512KB replays never block the main thread.
    const CHUNK_BYTES = 24 * 1024;
    const pendingChunks: Uint8Array[] = [];
    let chunkRafId = 0;
    let disposed = false;

    const drainChunks = () => {
      chunkRafId = 0;
      if (disposed || pendingChunks.length === 0) return;
      const next = pendingChunks.shift()!;
      view.write(next);
      if (pendingChunks.length > 0 && !disposed) {
        chunkRafId = requestAnimationFrame(drainChunks);
      }
    };

    const enqueueWrite = (bytes: Uint8Array) => {
      if (disposed || bytes.byteLength === 0) return;
      if (pendingChunks.length === 0 && bytes.byteLength <= CHUNK_BYTES) {
        view.write(bytes);
        return;
      }
      for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_BYTES) {
        pendingChunks.push(bytes.subarray(offset, Math.min(bytes.byteLength, offset + CHUNK_BYTES)));
      }
      if (chunkRafId === 0) {
        chunkRafId = requestAnimationFrame(drainChunks);
      }
    };

    const unsubscribe = service.subscribeTerminal({
      write: enqueueWrite,
      reset: () => {
        pendingChunks.length = 0;
        if (chunkRafId !== 0) {
          cancelAnimationFrame(chunkRafId);
          chunkRafId = 0;
        }
        view.reset();
      },
    });
    fitHost();
    service.resizeTerminal(view.cols, view.rows);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => fitHost());
    observer?.observe(host);
    view.focus();
    return () => {
      disposed = true;
      pendingChunks.length = 0;
      if (chunkRafId !== 0) {
        cancelAnimationFrame(chunkRafId);
        chunkRafId = 0;
      }
      observer?.disconnect();
      unsubscribe();
      data.dispose();
      binary.dispose();
      resize.dispose();
      view.dispose();
      fitRef.current = null;
      viewRef.current = null;
    };
  }, [service]);
  useEffect(() => {
    if (!active) return;
    const host = container.current;
    if (!host || host.clientWidth === 0 || host.clientHeight === 0) return;
    fitRef.current?.fit();
    viewRef.current?.focus();
  }, [active]);
  return (
    <div className="relative flex min-h-64 flex-1 flex-col">
      <div ref={container} aria-label={t("workspaces.execution.terminalAria")} className="min-h-64 flex-1 overflow-hidden bg-[#141413]" />
      {state.phase === "exited" ? (
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 bg-[var(--background)] px-4 py-2">
          <p className="m-0 type-small text-[var(--text-secondary)]" role="status">
            {t("workspaces.execution.terminalExited", { code: state.exitCode ?? 0 })}
          </p>
          <Button type="button" size="sm" variant="secondary" onClick={onConnect}>
            {t("workspaces.execution.reconnect")}
          </Button>
        </div>
      ) : null}
      <ConfirmationDialog
        open={link.open}
        onOpenChange={(open) => {
          if (!open) closeLink();
        }}
        title={t("workspaces.execution.terminalLinkTitle")}
        description={t("workspaces.execution.terminalLinkDescription")}
        cancelLabel={t("common.actions.cancel")}
        confirmLabel={t("common.actions.open")}
        onConfirm={() => {
          openTerminalLink(link.url);
          closeLink();
        }}
      >
        <p className="m-0 max-h-40 overflow-y-auto break-all font-mono">{link.url}</p>
      </ConfirmationDialog>
    </div>
  );
}
