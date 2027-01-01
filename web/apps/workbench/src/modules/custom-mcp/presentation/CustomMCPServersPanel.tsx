import { useEffect, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import type { CustomMCPServer } from "@dokod/sdk";
import { CustomMCPDialog, type EditableServer } from "./CustomMCPDialog";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { Empty } from "@dokod/ui-system/components/empty";
import { StatusBadge } from "@dokod/ui-system/components/status-badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  AddIcon,
  ConnectorLinedIcon,
  MoreHorizontalIcon,
} from "@dokod/ui-system/icons/system-icons";
import { customMCPServerErrorMessage, ICustomMCP } from "../contract";
import { useDokodI18n } from "../../../i18n";
import { CircuitStatusTrack } from "../../../shared/CircuitStatusTrack";
import {
  CONNECTOR_ACTION_CLASS,
  CONNECTOR_ICON_MENU_CLASS,
  ConnectedStatusMenu,
} from "../../../shared/ConnectorActions";
import { PanelLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";

const STATUS_LABEL_KEYS: Record<CustomMCPServer["status"], string> = {
  connected: "common.status.connected",
  needs_authorization: "computers.connectors.builtIn.needsAuth",
  reauthorization_required: "computers.connectors.builtIn.reauthRequired",
  failed: "computers.connectors.builtIn.connectFailed",
  disconnected: "common.status.disconnected",
};

export function CustomMCPServersPanel({
  query = "",
  onRequestAdd,
}: {
  query?: string;
  onRequestAdd?(): void;
}) {
  const { t } = useDokodI18n();
  const service = useService(ICustomMCP);
  const state = useSnapshot(service.store);
  const needle = query.trim().toLowerCase();
  const visibleServers = needle
    ? state.servers.filter(
        (server) =>
          server.displayName.toLowerCase().includes(needle) ||
          server.slug.toLowerCase().includes(needle) ||
          server.url.toLowerCase().includes(needle),
      )
    : state.servers;

  const [editing, setEditing] = useState<EditableServer | null>(null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const mcpInitialLoading = state.phase === "loading" && visibleServers.length === 0;
  const showMcpSkeleton = useDelayedLoading(mcpInitialLoading, 120);
  const [confirmAction, setConfirmAction] = useState<{
    kind: "disconnect" | "delete";
    server: Pick<CustomMCPServer, "id" | "displayName">;
  } | null>(null);
  const [recentConnectedIds, setRecentConnectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const previousConnectedRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    void service.loadServers();
  }, [service]);

  useEffect(() => {
    const nowConnected = new Set(
      state.servers.filter((s) => s.status === "connected" && s.enabled).map((s) => s.id),
    );
    const prev = previousConnectedRef.current;
    previousConnectedRef.current = nowConnected;
    if (!prev) return;
    const newlyConnected = [...nowConnected].filter((id) => !prev.has(id));
    if (newlyConnected.length === 0) return;
    setRecentConnectedIds((current) => {
      const next = new Set(current);
      newlyConnected.forEach((id) => next.add(id));
      return next;
    });
    const timer = setTimeout(() => {
      setRecentConnectedIds((current) => {
        const next = new Set(current);
        newlyConnected.forEach((id) => next.delete(id));
        return next;
      });
    }, 2400);
    return () => clearTimeout(timer);
  }, [state.servers]);

  const handleAddClick = () => {
    if (onRequestAdd) onRequestAdd();
    else setAddDialogOpen(true);
  };

  const showHeaderAction =
    visibleServers.length > 0 || Boolean(needle) || state.phase !== "ready";

  return (
    <section className="flex flex-col" aria-label={t("computers.customMcp.panel.sectionAria")}>
      <h2 className="sr-only">
        {t("computers.customMcp.panel.sectionAria")}
      </h2>
      {showHeaderAction ? (
        <div className="dokod-redbox-section-head">
          <Button
            type="button"
            variant="default"
            size="sm"
            className="ml-auto"
            onClick={handleAddClick}
          >
            <AddIcon aria-hidden size={14} />
            <span>{t("computers.customMcp.panel.addButton")}</span>
          </Button>
        </div>
      ) : null}

      {!onRequestAdd && addDialogOpen ? (
        <CustomMCPDialog open={addDialogOpen} onOpenChange={setAddDialogOpen} />
      ) : null}

      {editing ? (
        <CustomMCPDialog server={editing} open onOpenChange={open => { if (!open) setEditing(null); }} />
      ) : null}
      {state.actionNote ? <p className="m-0 mb-3 type-meta text-[var(--text-secondary)]">{state.actionNote}</p> : null}
      {state.actionError ? (
        <p role="alert" className="m-0 mb-3 type-small text-[var(--state-danger)]">
          {state.actionError}
        </p>
      ) : null}
      {state.loadError ? (
        <p role="alert" className="m-0 mb-3 type-small text-[var(--state-danger)]">
          {state.loadError}{" "}
          <Button size="xs" variant="ghost" onClick={() => void service.loadServers({ force: true })}>
            {t("common.actions.retry")}
          </Button>
        </p>
      ) : null}

      {mcpInitialLoading ? (
        showMcpSkeleton ? <PanelLoadingSkeleton rows={3} /> : null
      ) : visibleServers.length === 0 && state.phase === "ready" ? (
        <Empty variant="boxed" className="dokod-page-empty">
          <div className="dokod-connector-glyph flex size-10 items-center justify-center rounded-[var(--radius-card)]">
            <ConnectorLinedIcon aria-hidden size={18} />
          </div>
          <p className="m-0 type-small-strong text-[var(--text-primary)]">
            {needle
              ? t("computers.customMcp.panel.noMatching")
              : t("computers.customMcp.panel.empty")}
          </p>
          {!needle ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={handleAddClick}
            >
              <AddIcon aria-hidden size={14} />
              <span>{t("computers.customMcp.panel.addButton")}</span>
            </Button>
          ) : null}
        </Empty>
      ) : (
        <ul className="dokod-connector-grid m-0 grid list-none grid-cols-1 gap-[var(--grid-gutter,16px)] p-0 md:grid-cols-12">
          {visibleServers.map((server) => {
            const busy = !!state.busyIds[server.id];
            const probing = !!state.probingIds[server.id];
            const isConnected = server.status === "connected" && server.enabled;
            const summaryParts = [
              `mcp:${server.slug}`,
              server.status === "connected"
                ? t("computers.connectors.builtIn.toolCount", { count: server.toolCount })
                : t(STATUS_LABEL_KEYS[server.status]),
              !server.enabled ? t("common.status.disabled") : "",
              server.url,
            ].filter(Boolean);

            const statusBadge = isConnected
              ? { tone: "ok" as const, label: t("common.status.connected") }
              : !server.enabled
                ? { tone: "disabled" as const, label: t("common.status.disabled") }
                : server.status === "failed"
                  ? { tone: "err" as const, label: t("computers.connectors.builtIn.connectFailed") }
                  : server.status === "needs_authorization" || server.status === "reauthorization_required"
                    ? { tone: "warn" as const, label: t("computers.connectors.builtIn.needsAuth") }
                    : null;

            const renderMenuItems = () => (
              <>
                <DropdownMenuItem disabled={busy} onSelect={() => setEditing(server)}>
                  {t("common.actions.edit")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={busy} onSelect={() => void service.connectServer(server.id)}>
                  {server.status === "connected"
                    ? t("computers.connectors.builtIn.refreshTools")
                    : t("computers.connectors.builtIn.reconnect")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={busy}
                  onSelect={() => void service.updateServer(server.id, { enabled: !server.enabled })}
                >
                  {server.enabled ? t("common.actions.disable") : t("common.actions.enable")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {server.status === "connected" ? (
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={busy}
                    onSelect={() => setConfirmAction({ kind: "disconnect", server })}
                  >
                    {t("common.actions.disconnect")}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem
                  variant="destructive"
                  disabled={busy}
                  onSelect={() => setConfirmAction({ kind: "delete", server })}
                >
                  {t("common.actions.delete")}
                </DropdownMenuItem>
              </>
            );

            const circuitProps = probing
              ? { state: "testing" as const, badge: t("computers.customMcp.panel.circuitProbing") }
              : server.status === "needs_authorization" || server.status === "reauthorization_required"
                ? { state: "auth" as const, badge: t("computers.customMcp.panel.circuitAuth") }
                : server.status === "failed"
                  ? { state: "error" as const, badge: t("computers.customMcp.panel.circuitError") }
                  : recentConnectedIds.has(server.id) && isConnected
                    ? {
                        state: "ok" as const,
                        badge: t("computers.customMcp.panel.circuitConnected", {
                          count: server.toolCount,
                        }),
                      }
                    : null;

            return (
              <li
                key={server.id}
                className="dokod-connector-row flex min-h-[76px] min-w-0 flex-col justify-center gap-2 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] p-4 transition-colors md:col-span-6"
              >
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      aria-hidden
                      className="dokod-connector-glyph flex size-[38px] shrink-0 items-center justify-center rounded-[10px] bg-[var(--transparency-block)] text-[var(--text-secondary)]"
                    >
                      <ConnectorLinedIcon size={17} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <p className="m-0 truncate type-small-strong text-[var(--text-primary)]">
                          {server.displayName}
                        </p>
                        {statusBadge ? (
                          <StatusBadge tone={statusBadge.tone} label={statusBadge.label} />
                        ) : null}
                      </div>
                      {server.status === "failed" || server.errorCode || server.errorMessage ? (
                        <p role="alert" className="m-0 mt-1 truncate type-meta text-[var(--state-danger)]">
                          {customMCPServerErrorMessage(server.errorCode)}
                        </p>
                      ) : (
                        <p className="m-0 mt-1 truncate type-meta text-[var(--text-secondary)]">
                          {summaryParts.join(", ")}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isConnected ? (
                      <ConnectedStatusMenu
                        disabled={busy}
                        ariaLabel={t("computers.connectors.builtIn.manageAria", {
                          name: server.displayName,
                        })}
                      >
                        {renderMenuItems()}
                      </ConnectedStatusMenu>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            server.enabled
                              ? void service.connectServer(server.id)
                              : void service.updateServer(server.id, { enabled: true })
                          }
                          className={CONNECTOR_ACTION_CLASS}
                        >
                          {!server.enabled
                            ? t("common.actions.enable")
                            : server.status === "needs_authorization" ||
                                server.status === "reauthorization_required"
                              ? t("computers.connectors.builtIn.authorizeSignIn")
                              : t("common.actions.connect")}
                        </button>
                        <DropdownMenu>
                          <QuickTooltip label={t("computers.connectors.builtIn.moreActionsAria", { name: server.displayName })}>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                disabled={busy}
                                aria-label={t("computers.connectors.builtIn.moreActionsAria", {
                                  name: server.displayName,
                                })}
                                className={CONNECTOR_ICON_MENU_CLASS}
                              >
                                <MoreHorizontalIcon aria-hidden size={16} />
                              </button>
                            </DropdownMenuTrigger>
                          </QuickTooltip>
                          <DropdownMenuContent align="end" className="min-w-36">
                            {renderMenuItems()}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </>
                    )}
                  </div>
                </div>
                {circuitProps ? (
                  <CircuitStatusTrack
                    compact
                    rightLabel={server.displayName}
                    state={circuitProps.state}
                    badge={circuitProps.badge}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmationDialog
        tone="destructive"
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open && !(confirmAction && state.busyIds[confirmAction.server.id])) {
            setConfirmAction(null);
          }
        }}
        title={
          confirmAction
            ? confirmAction.kind === "disconnect"
              ? `${t("common.actions.disconnect")} ${confirmAction.server.displayName}`
              : `${t("common.actions.delete")} ${confirmAction.server.displayName}`
            : ""
        }
        description={
          confirmAction
            ? confirmAction.kind === "disconnect"
              ? t("computers.connectors.modals.disconnectDesc", { name: confirmAction.server.displayName })
              : t("computers.connectors.modals.deleteDesc", { name: confirmAction.server.displayName })
            : undefined
        }
        cancelLabel={t("common.actions.cancel")}
        confirmLabel={
          confirmAction?.kind === "disconnect"
            ? t("common.actions.disconnect")
            : t("common.actions.delete")
        }
        confirmBusy={Boolean(confirmAction && state.busyIds[confirmAction.server.id])}
        onConfirm={() => {
          if (!confirmAction) return;
          const { kind, server: target } = confirmAction;
          if (kind === "delete") {
            setConfirmAction(null);
            void service.deleteServer(target.id);
            return;
          }
          void service.disconnectServer(target.id).then(() => {
            setConfirmAction(null);
          });
        }}
      />
    </section>
  );
}
