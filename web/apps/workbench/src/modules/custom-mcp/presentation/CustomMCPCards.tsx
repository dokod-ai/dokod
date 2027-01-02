import { useEffect, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { CustomMCPDialog } from "./CustomMCPDialog";
import { toast } from "@dokod/ui-system/components/sonner";
import { ConnectorLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { ICustomMCP } from "../contract";
import { t as translate, useDokodI18n } from "../../../i18n";
import { cardQuote } from "../../../shared/chat/cardQuote";
import type { CardReplyProps } from "../../../shared/chat/CardReplyFrame";
import { CardRefreshButton, InteractiveCard } from "../../../shared/chat/InteractiveCard";
import { QuickTooltip } from "../../../shared/QuickTooltip";

function hostnameOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return raw;
  }
}

function compactEndpoint(raw: string): string {
  try {
    const u = new URL(raw);
    const path = u.pathname && u.pathname !== "/" ? u.pathname : "";
    return `${u.host}${path}`;
  } catch {
    return raw;
  }
}

function ServiceIcon() {
  return (
    <span className="dokod-inline-card__icon" aria-hidden>
      <ConnectorLinedIcon size={15} />
    </span>
  );
}

// The server's state as the card names it once approved; a disabled server
// reads as disconnected.
const SERVER_STATUS_KEYS: Record<string, string> = {
  connected: "common.status.connected",
  needs_authorization: "computers.connectors.builtIn.needsAuth",
  reauthorization_required: "computers.connectors.builtIn.reauthRequired",
  failed: "computers.connectors.builtIn.connectFailed",
};

function settledStatusText(
  state: "approved" | "dismissed" | "expired",
  needsAuth: boolean,
  needsReconnect: boolean,
  serverStatus: string,
  serverEnabled: boolean,
  continuationError: string,
  continuing: boolean,
): string {
  if (state === "dismissed") return translate("computers.customMcp.card.dismissed");
  if (state === "expired") return translate("common.status.disconnected");
  if (needsAuth) return translate("computers.customMcp.card.waitingAuth");
  if (needsReconnect) {
    return serverEnabled
      ? translate(SERVER_STATUS_KEYS[serverStatus] ?? "common.status.disconnected")
      : translate("common.status.disabled");
  }
  if (continuationError) return translate("computers.customMcp.card.continuationFailed");
  return continuing ? translate("computers.customMcp.card.continuing") : translate("common.status.connected");
}

export function CustomMCPRequestCard({
  requestId,
  cardId,
  readOnly,
  onReply,
  createdAt,
}: {
  requestId: string;
  cardId?: string;
  readOnly: boolean;
  onReply?: CardReplyProps["onReply"];
  createdAt?: CardReplyProps["createdAt"];
}) {
  const { t } = useDokodI18n();
  const service = useService(ICustomMCP);
  const state = useSnapshot(service.store, { sync: true });
  const [dialogKind, setDialogKind] = useState<"approve" | "edit" | null>(null);
  const form = state.forms[requestId];
  const loading = !!state.loadingRequestIds[requestId];
  const loadError = state.requestErrors[requestId] ?? "";
  const toastError = form?.error || loadError;
  const lastToastedErrorRef = useRef("");

  useEffect(() => {
    service.ensureRequest(requestId);
  }, [service, requestId]);

  useEffect(() => {
    if (toastError && toastError !== lastToastedErrorRef.current) {
      toast.error(toastError);
    }
    lastToastedErrorRef.current = toastError;
  }, [toastError]);

  if (!form) {
    return (
      <InteractiveCard
        cardId={cardId}
        status="loading"
        tone={loadError ? "warning" : undefined}
        label={t("computers.connectors.requestCard.connectService")}
        summary={<strong>{t("computers.connectors.requestCard.connectService")}</strong>}
        statusLabel={
          loadError ? t("computers.connectors.requestCard.readFailed") : t("common.status.loading")
        }
        actions={
          loadError ? (
            <Button variant="ghost" size="xs" disabled={loading} onClick={() => void service.refreshRequest(requestId)}>
              {t("common.actions.retry")}
            </Button>
          ) : undefined
        }
      />
    );
  }

  const req = form.request;
  const dismissing = Boolean(state.dismissingRequestIds[requestId]);
  const busy = form.pending || dismissing;
  const requiredScopes = req.requiredScopes ?? [];
  const isStepUp = requiredScopes.length > 0;
  const canApprove = !readOnly && req.state === "pending";
  const host = hostnameOf(req.requestedUrl);
  const displayName = req.requestedName.trim() || host;
  const title = isStepUp
    ? t("computers.connectors.requestCard.grantPermissionsTitle", { name: displayName })
    : t("computers.connectors.requestCard.connectTitle", { name: displayName });
  const endpoint = compactEndpoint(req.requestedUrl);
  const reason = req.reason.trim();
  const showReason = Boolean(reason) && reason !== title && reason !== displayName;

  const editServer = state.servers.find(server => server.id === req.serverId);
  const closeDialog = () => {
    // The edit may have been saved even if reconnect failed and the user cancelled.
    if (dialogKind === "edit" && service.store.actionError) void service.refreshRequest(req.id);
    setDialogKind(null);
  };
  const dialog = dialogKind === "approve" && canApprove ? (
    <CustomMCPDialog key={req.id} open request={req} onOpenChange={closeDialog} />
  ) : dialogKind === "edit" && !readOnly && editServer ? (
    <CustomMCPDialog key={editServer.id} open server={editServer} onOpenChange={closeDialog}
      onCreated={() => void service.refreshRequest(req.id)} />
  ) : null;

  const refreshButton = (
    <CardRefreshButton
      label={t("computers.connectors.requestCard.refreshStatus")}
      loading={loading}
      disabled={busy}
      onRefresh={() => void service.refreshRequest(req.id)}
    />
  );
  const scopesText = isStepUp
    ? t("computers.connectors.requestCard.requiredPermissions", { scopes: requiredScopes.join(", ") })
    : "";
  const shownReason = showReason ? reason : "";
  const details = (
    <>
      {shownReason ? <p className="dokod-inline-card__reason">{shownReason}</p> : null}
      {scopesText ? <p className="dokod-inline-card__reason">{scopesText}</p> : null}
    </>
  );
  const quoteWith = (outcome?: string) => cardQuote(title, endpoint, shownReason, scopesText, outcome);

  if (req.state !== "pending") {
    const isApproved = req.state === "approved";
    const isConnected = isApproved && req.serverStatus === "connected" && req.serverEnabled;
    const needsAuth =
      isApproved && (form.waitingAuth || req.serverStatus === "needs_authorization");
    const needsReconnect = isApproved && !needsAuth && !isConnected;
    // Only a request this page is sending shows as continuing: a continuation
    // the server could not finish leaves the request unlinked, and the user
    // continues it again under the same input.
    const continuing = isApproved && form.pending && !req.continuationError && !req.acceptedInputId;
    const canContinue = !readOnly && isConnected && !req.acceptedInputId && !req.continuationError;
    const tone = !isApproved
      ? undefined
      : needsAuth || continuing
        ? "waiting"
        : needsReconnect || req.continuationError
          ? "warning"
          : undefined;
    const statusText = settledStatusText(
      req.state,
      needsAuth,
      needsReconnect,
      req.serverStatus,
      req.serverEnabled,
      req.continuationError,
      continuing,
    );

    return (
      <>
        <InteractiveCard
          cardId={cardId}
          status={isApproved ? "completed" : req.state === "dismissed" ? "dismissed" : "expired"}
          tone={tone}
          label={title}
          summary={<strong>{title}</strong>}
          summaryTitle={title}
          statusLabel={statusText}
          note={isApproved && !needsReconnect ? t(form.note) : undefined}
          alert={form.error}
          quote={quoteWith(statusText)}
          onReply={onReply}
          createdAt={createdAt}
          actions={
            <>
              {!readOnly && isApproved && !req.acceptedInputId && !req.continuationError && (needsAuth || needsReconnect) ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void service.dismissRequest(req.id)}
                >
                  {t("common.handoffs.dismissQuestion")}
                </Button>
              ) : null}
              {!readOnly && isApproved && !needsAuth ? (
                <Button size="xs" variant="ghost" disabled={busy} onClick={async () => {
                  await service.loadServers({ force: true });
                  if (service.store.servers.some(server => server.id === req.serverId)) setDialogKind("edit");
                  else toast.error(service.store.loadError || t("computers.customMcp.errors.loadFailed"));
                }}>
                  {t("common.actions.edit")}
                </Button>
              ) : null}
              {!readOnly && needsAuth ? (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void service.openRequestAuthorization(req.id)}
                >
                  {t("computers.customMcp.card.openAuthPage")}
                </Button>
              ) : !readOnly && needsReconnect ? (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void service.approveRequest(req.id, form.continueThread)}
                >
                  {t("computers.connectors.builtIn.reconnect")}
                </Button>
              ) : canContinue ? (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void service.continueRequest(req.id)}
                >
                  {t("computers.connectors.builtIn.continueTask")}
                </Button>
              ) : null}
              {tone || form.error ? refreshButton : null}
            </>
          }
        >
          <p className="dokod-inline-card__subtitle">{endpoint}</p>
          {details}
        </InteractiveCard>
        {dialog}
      </>
    );
  }

  return (
    <>
      <InteractiveCard
        cardId={cardId}
        status="pending"
        label={title}
        statusLabel={t("common.handoffs.needsAction")}
        summary={title}
        alert={form.error}
        quote={quoteWith()}
        onReply={onReply}
        createdAt={createdAt}
        actions={refreshButton}
        footer={canApprove ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="dokod-inline-card__actions-start"
              disabled={busy}
              onClick={() => void service.dismissRequest(req.id)}
            >
              {t("common.handoffs.dismissQuestion")}
            </Button>
            {isStepUp ? (
              form.waitingAuth ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void service.openRequestAuthorization(req.id)}
                >
                  {t("computers.customMcp.card.openAuthPage")}
                </Button>
              ) : null
            ) : (
              <>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDialogKind("approve")}>
                  {t("computers.customMcp.panel.configure")}
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void service.approveRequest(req.id, false)}>
                  {t("computers.customMcp.card.connectOnly")}
                </Button>
              </>
            )}
            <Button size="sm" disabled={busy} onClick={() => void service.approveRequest(req.id, true)}>
              {form.pending
                ? t("computers.connectors.panel.connecting")
                : isStepUp
                  ? t("computers.connectors.requestCard.grantPermissionsAction")
                  : t("computers.connectors.requestCard.connectAndContinue")}
            </Button>
          </>
        ) : undefined}
      >
        <div className="dokod-inline-card__identity">
          <ServiceIcon />
          <div className="dokod-inline-card__heading">
            <strong className="dokod-inline-card__title">{title}</strong>
            <QuickTooltip label={req.requestedUrl}>
              <p className="dokod-inline-card__subtitle">{endpoint}</p>
            </QuickTooltip>
          </div>
        </div>
        {details}
        {form.note ? <p className="dokod-inline-card__note">{t(form.note)}</p> : null}
      </InteractiveCard>
      {dialog}
    </>
  );
}
