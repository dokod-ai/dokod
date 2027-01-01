import { useEffect, useRef, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { toast } from "@dokod/ui-system/components/sonner";
import { ConnectorLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { IConnectorGuidance, IComputers } from "../contract";
import {
  isConnectorRequestContinued,
  isNoAuthConnector,
  isTokenAuthorization,
  needsOAuthAuthorization,
  type ConnectorDirectoryItem,
} from "../domain/connector";
import {
  connectorDescription,
  connectorDisplayName,
} from "./connectors/builtInConnectors";
import {
  ConnectorModals,
  emptyModalState,
  type SharedModalState,
} from "./connectors/ConnectorModals";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { cardQuote } from "../../../shared/chat/cardQuote";
import type { CardReplyProps } from "../../../shared/chat/CardReplyFrame";
import { CardRefreshButton, InteractiveCard } from "../../../shared/chat/InteractiveCard";
import { isImageDecoded, markImageDecoded } from "../../../shared/chat/imagePreloadCache";

function CardIcon({ iconUrl }: { iconUrl: string }) {
  const [failedUrl, setFailedUrl] = useState("");
  const [loadedUrl, setLoadedUrl] = useState(() =>
    iconUrl && isImageDecoded(iconUrl) ? iconUrl : "",
  );
  if (iconUrl && failedUrl !== iconUrl) {
    const ready = loadedUrl === iconUrl || isImageDecoded(iconUrl);
    return (
      <span className="dokod-inline-card__logo relative" aria-hidden>
        {!ready ? <ConnectorLinedIcon size={15} /> : null}
        <img
          src={iconUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          className={ready ? undefined : "absolute opacity-0"}
          onLoad={() => {
            markImageDecoded(iconUrl, null);
            setLoadedUrl(iconUrl);
          }}
          onError={() => setFailedUrl(iconUrl)}
        />
      </span>
    );
  }
  return (
    <span className="dokod-inline-card__icon" aria-hidden>
      <ConnectorLinedIcon size={15} />
    </span>
  );
}

export function ConnectorRequestCard({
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
  const guidance = useService(IConnectorGuidance);
  const computers = useService(IComputers);
  const guidanceState = useSnapshot(guidance.store);
  const computersState = useSnapshot(computers.store);
  const req = guidanceState.requests[requestId];
  const loading = !!guidanceState.loadingRequestIds[requestId];
  const dismissing = !!guidanceState.dismissingRequestIds[requestId];
  const loadError = guidanceState.requestErrors[requestId] ?? "";
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [modals, setModals] = useState<SharedModalState>(emptyModalState);
  const lastToastedErrorRef = useRef("");
  const itemKey = req?.connector?.key;
  const transientError =
    actionError ||
    (itemKey ? computersState.connectorIntents[itemKey]?.error : "") ||
    (itemKey ? computersState.authorizations[itemKey]?.error : "") ||
    (req ? loadError : "");

  useEffect(() => {
    guidance.ensureRequest(requestId);
  }, [guidance, requestId]);

  useEffect(() => {
    if (transientError && transientError !== lastToastedErrorRef.current) {
      toast.error(transientError);
    }
    lastToastedErrorRef.current = transientError;
  }, [transientError]);

  const reqPending = Boolean(req && req.state === "pending");
  const requiredScopes = req?.requiredScopes ?? [];
  const isStepUp = requiredScopes.length > 0;
  const authorizationState = itemKey ? computersState.authorizations[itemKey]?.value?.state : undefined;
  const authorizationRedirect = itemKey ? computersState.authorizations[itemKey]?.value?.redirectUrl : undefined;
  useEffect(() => {
    if (reqPending && authorizationState === "connected" && (!isStepUp || !authorizationRedirect)) {
      void guidance.refreshRequest(requestId);
    }
  }, [reqPending, authorizationState, authorizationRedirect, isStepUp, guidance, requestId]);

  if (!req) {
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
            <Button variant="ghost" size="xs" disabled={loading} onClick={() => void guidance.refreshRequest(requestId)}>
              {t("common.actions.retry")}
            </Button>
          ) : undefined
        }
      />
    );
  }

  const item = req.connector;
  const isContinued = isConnectorRequestContinued(req);
  const isConnectedOnly = req.state === "connected";
  const isDismissed = req.state === "dismissed";
  const isExpired = req.state === "expired";
  const isSettled = isContinued || isConnectedOnly || isDismissed || req.state === "continuation_failed";
  const openCatalogDialog = () => {
    const requestId = !isContinued ? req.id : undefined;
    const ref = item
      ? { threadId: req.threadId, key: item.key, query: "", requestId }
      : { threadId: req.threadId, key: "", query: req.query, requestId };
    guidance.open(ref);
  };

  const continueReady = async (targetKey: string) => {
    if (readOnly || actionBusy) return;
    setActionError("");
    setActionBusy(true);
    try {
      const selected = await guidance.selectRequest(req.id, req.threadId, targetKey);
      if (selected.status === "failed") {
        if (selected.error) setActionError(selected.error);
        return;
      }
      await guidance.refreshRequest(req.id);
    } finally {
      setActionBusy(false);
    }
  };

  const connectItem = async (target: ConnectorDirectoryItem) => {
    if (readOnly || actionBusy) return;
    if (target.key === "feishu" || target.key === "lark") {
      openCatalogDialog();
      return;
    }
    setActionError("");
    setActionBusy(true);
    try {
      const selected = await guidance.selectRequest(req.id, req.threadId, target.key);
      if (selected.status === "already_continued") {
        return;
      }
      if (selected.status === "failed") {
        if (selected.error) setActionError(selected.error);
        return;
      }
      if (target.authorizationKind === "github_connection") {
        if (computersState.githubConnection.connection?.status !== "connected") {
          await computers.authorizeGitHubConnection({
            onConnected: () => void guidance.refreshRequest(req.id),
          });
        } else {
          await guidance.refreshRequest(req.id);
        }
        return;
      }
      if (isTokenAuthorization(target.authorizationKind)) {
        setModals((prev) => ({
          ...prev,
          tokenAuth: { key: target.key, name: target.displayName },
        }));
        return;
      }
      const saved = await computers.setConnectorEnabled(target.key, true);
      if (!saved) {
        const intentErr = computers.store.connectorIntents[target.key]?.error;
        if (intentErr) setActionError(intentErr);
        return;
      }
      if (isNoAuthConnector(target)) {
        await guidance.refreshRequest(req.id);
        return;
      }
      if (needsOAuthAuthorization(target.authorizationKind)) {
        const targetAuthorizationId = req.targetAuthorizationId || undefined;
        setModals((prev) => ({
          ...prev,
          authorizing: {
            key: target.key,
            name: target.displayName,
            authorizationId: targetAuthorizationId,
            requiredScopes: isStepUp ? requiredScopes : undefined,
          },
        }));
        await computers.authorize(
          target.key,
          isStepUp
            ? {
                reconnectAuthorizationId: targetAuthorizationId,
                requiredScopes,
              }
            : undefined,
        );
        return;
      }
      await guidance.refreshRequest(req.id);
    } finally {
      setActionBusy(false);
    }
  };

  const displayName = item
    ? connectorDisplayName(item.key, item.displayName)
    : req.query || t("computers.connectors.requestCard.connectorFallback");
  const description = item ? connectorDescription(item.key, item.description).trim() : "";
  const title = isStepUp
    ? t("computers.connectors.requestCard.grantPermissionsTitle", { name: displayName })
    : t("computers.connectors.requestCard.connectTitle", { name: displayName });
  const missingPkg = Boolean(
    item && item.implementation === "managed_stdio" && !item.hasHostPackage,
  );
  const authEntry = item ? computersState.authorizations[item.key] : undefined;
  const intent = item ? computersState.connectorIntents[item.key] : undefined;
  const connectingBusy =
    actionBusy ||
    Boolean(intent?.busy) ||
    authEntry?.busy === "begin" ||
    (item?.authorizationKind === "github_connection" && Boolean(computersState.githubConnection.busy));
  const busy = connectingBusy || dismissing;

  const modalNode = (
    <ConnectorModals
      modals={modals}
      setModals={setModals}
      stepUpSatisfied={isStepUp && (req.state === "connected" || req.state === "continued")}
      onStepUpRefresh={isStepUp ? () => guidance.refreshRequest(req.id) : undefined}
      onBeforeRetry={
        item
          ? async () => {
              const res = await guidance.selectRequest(req.id, req.threadId, item.key);
              if (res.status === "failed" && res.error) setActionError(res.error);
              return res.status === "selected";
            }
          : undefined
      }
      onCompleted={() => void guidance.refreshRequest(req.id)}
    />
  );
  const refreshButton = (
    <CardRefreshButton
      label={t("computers.connectors.requestCard.refreshStatus")}
      loading={loading}
      disabled={busy}
      onRefresh={() => void guidance.refreshRequest(req.id)}
    />
  );
  const scopesText = isStepUp
    ? t("computers.connectors.requestCard.requiredPermissions", { scopes: requiredScopes.join(", ") })
    : "";
  const statusText = !isSettled
    ? isExpired
      ? t("common.status.expired")
      : t("common.handoffs.needsAction")
    : isContinued || isConnectedOnly
      ? t("common.status.connected")
      : isDismissed
        ? t("computers.connectors.requestCard.dismissed")
        : t("computers.connectors.requestCard.continuationFailed");
  const quote = cardQuote(title, description, scopesText, isSettled ? statusText : undefined);

  if (isSettled) {
    const retryKey = item?.key || req.selectedKey;
    const continuationFailed = req.state === "continuation_failed" && !isContinued;
    return (
      <>
        <InteractiveCard
          cardId={cardId}
          status={isDismissed ? "dismissed" : "completed"}
          tone={continuationFailed ? "warning" : undefined}
          label={title}
          summary={<strong>{title}</strong>}
          summaryTitle={title}
          statusLabel={statusText}
          quote={quote}
          onReply={onReply}
          createdAt={createdAt}
          actions={
            <>
              {!readOnly && isConnectedOnly && retryKey ? (
                <Button size="xs" variant="secondary" disabled={busy} onClick={() => void continueReady(retryKey)}>
                  {t("computers.connectors.builtIn.continueTask")}
                </Button>
              ) : null}
              {continuationFailed ? refreshButton : null}
            </>
          }
        >
          {description || scopesText ? (
            <>
              {description ? <p className="dokod-inline-card__reason">{description}</p> : null}
              {scopesText ? <p className="dokod-inline-card__reason">{scopesText}</p> : null}
            </>
          ) : null}
        </InteractiveCard>
        {modalNode}
      </>
    );
  }

  return (
    <>
      <InteractiveCard
        cardId={cardId}
        status="pending"
        label={title}
        statusLabel={statusText}
        summary={title}
        quote={quote}
        onReply={onReply}
        createdAt={createdAt}
        actions={refreshButton}
        footer={
          <>
            <Button
              size="sm"
              variant="ghost"
              className="dokod-inline-card__actions-start"
              disabled={readOnly || busy}
              onClick={() => void guidance.dismissRequest(req.id)}
            >
              {t("common.handoffs.dismissQuestion")}
            </Button>
            {!isStepUp ? (
              <Button size="sm" variant="ghost" disabled={readOnly || busy} onClick={openCatalogDialog}>
                {t("computers.connectors.requestCard.switchOther")}
              </Button>
            ) : null}
            {item ? (
              <QuickTooltip label={t("computers.connectors.panel.noLinuxPackage")} disabled={!missingPkg}>
                <span>
                  <Button
                    size="sm"
                    disabled={readOnly || busy || missingPkg}
                    onClick={() => void connectItem(item)}
                  >
                    <ConnectorLinedIcon aria-hidden size={14} />
                    {connectingBusy
                      ? t("computers.connectors.panel.connecting")
                      : isStepUp
                        ? t("computers.connectors.requestCard.grantPermissionsAction")
                        : isNoAuthConnector(item)
                          ? t("computers.connectors.requestCard.enableAndContinue")
                          : t("computers.connectors.requestCard.connectAndContinue")}
                  </Button>
                </span>
              </QuickTooltip>
            ) : (
              <Button size="sm" disabled={readOnly} onClick={openCatalogDialog}>
                <ConnectorLinedIcon aria-hidden size={14} />
                {t("computers.connectors.requestCard.chooseConnector")}
              </Button>
            )}
          </>
        }
      >
        <div className="dokod-inline-card__identity">
          <CardIcon iconUrl={item?.iconUrl ?? ""} />
          <div className="dokod-inline-card__heading">
            <strong className="dokod-inline-card__title">{title}</strong>
            {description ? <p className="dokod-inline-card__subtitle">{description}</p> : null}
          </div>
        </div>
        {scopesText ? <p className="dokod-inline-card__reason">{scopesText}</p> : null}
      </InteractiveCard>
      {modalNode}
    </>
  );
}
