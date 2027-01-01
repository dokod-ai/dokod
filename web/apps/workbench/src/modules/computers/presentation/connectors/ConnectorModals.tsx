import { memo, useEffect, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import { Input } from "@dokod/ui-system/components/input";
import { CheckIcon, OpenLinkLinedIcon, RetryLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import tencentDocsTokenGuideUrl from "../../assets/tencent-docs-token-guide.gif";
import { useDokodI18n } from "../../../../i18n";
import { IComputers } from "../../contract";
import {
  authorizationView,
  connectorAccountDisplayName,
  type AccountConnectorRow,
  type ConnectorAccount,
} from "../../domain/connector";

export interface TokenAuthorizationTarget {
  key: string;
  name: string;
  addNew?: boolean;
  reconnectAuthorizationId?: string;
  initialLabel?: string;
}

export interface SharedModalState {
  authorizing: {
    key: string;
    name: string;
    authorizationId?: string;
    requiredScopes?: readonly string[];
  } | null;
  addingOAuth: { key: string; name: string } | null;
  tokenAuth: TokenAuthorizationTarget | null;
  renaming: { key: string; name: string; account: ConnectorAccount } | null;
  disconnecting: { row: AccountConnectorRow; account?: ConnectorAccount } | null;
  disabling: AccountConnectorRow | null;
}

export const emptyModalState: SharedModalState = {
  authorizing: null,
  addingOAuth: null,
  tokenAuth: null,
  renaming: null,
  disconnecting: null,
  disabling: null,
};

export const ConnectorModals = memo(function ConnectorModals({
  modals,
  setModals,
  layer = "default",
  stepUpSatisfied = false,
  onStepUpRefresh,
  onBeforeRetry,
  onCompleted,
}: {
  modals: SharedModalState;
  setModals: Dispatch<SetStateAction<SharedModalState>>;
  layer?: "default" | "nested";
  stepUpSatisfied?: boolean;
  onStepUpRefresh?(): Promise<void> | void;
  onBeforeRetry?(): Promise<boolean>;
  onCompleted?(): void;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);

  return (
    <>
      {modals.authorizing ? (
        <AuthorizationDialog
          connectorKey={modals.authorizing.key}
          name={modals.authorizing.name}
          authorizationId={modals.authorizing.authorizationId}
          requiredScopes={modals.authorizing.requiredScopes}
          stepUpSatisfied={stepUpSatisfied}
          onStepUpRefresh={onStepUpRefresh}
          layer={layer}
          onRetry={() => {
            const target = modals.authorizing!;
            void (async () => {
              if (onBeforeRetry && !(await onBeforeRetry())) return;
              if (target.authorizationId || target.requiredScopes?.length) {
                const next = await computers.authorize(target.key, {
                  reconnectAuthorizationId: target.authorizationId,
                  requiredScopes: target.requiredScopes,
                });
                if (!next?.id) return;
                setModals((prev) =>
                  prev.authorizing && prev.authorizing.authorizationId === target.authorizationId
                    ? { ...prev, authorizing: { ...prev.authorizing, authorizationId: next.id } }
                    : prev,
                );
                return;
              }
              await computers.authorize(target.key);
            })();
          }}
          onClose={() => {
            const key = modals.authorizing!.key;
            const authId = modals.authorizing!.authorizationId;
            setModals((prev) => ({ ...prev, authorizing: null }));
            const entry = computers.store.authorizations[key];
            const target = authId
              ? entry?.accounts.find((a) => a.id === authId)
              : null;
            const isNowConnected = target
              ? target.state === "connected"
              : authorizationView(entry?.value ?? null) === "connected";
            if (isNowConnected) {
              onCompleted?.();
            }
          }}
        />
      ) : null}

      {modals.addingOAuth ? (
        <AddOAuthAccountDialog
          connectorKey={modals.addingOAuth.key}
          name={modals.addingOAuth.name}
          layer={layer}
          onStarted={(authorizationId) => {
            const target = modals.addingOAuth!;
            setModals((prev) => ({
              ...prev,
              addingOAuth: null,
              authorizing: { key: target.key, name: target.name, authorizationId },
            }));
          }}
          onClose={() => setModals((prev) => ({ ...prev, addingOAuth: null }))}
        />
      ) : null}

      {modals.tokenAuth ? (
        <TokenAuthorizationDialog
          target={modals.tokenAuth}
          layer={layer}
          onConnected={() => {
            setModals((prev) => ({ ...prev, tokenAuth: null }));
            onCompleted?.();
          }}
          onClose={() => setModals((prev) => ({ ...prev, tokenAuth: null }))}
        />
      ) : null}

      {modals.renaming ? (
        <RenameAccountDialog
          connectorKey={modals.renaming.key}
          name={modals.renaming.name}
          account={modals.renaming.account}
          layer={layer}
          onClose={() => setModals((prev) => ({ ...prev, renaming: null }))}
        />
      ) : null}

      {modals.disconnecting ? (
        <ConfirmationDialog
          open
          layer={layer}
          onOpenChange={(open) => !open && setModals((prev) => ({ ...prev, disconnecting: null }))}
          title={
            modals.disconnecting.account
              ? t("computers.connectors.modals.disconnectAccountTitle", {
                  name: modals.disconnecting.row.name,
                  account: connectorAccountDisplayName(modals.disconnecting.account),
                })
              : t("computers.connectors.modals.disconnectTitle", {
                  name: modals.disconnecting.row.name,
                })
          }
          description={
            modals.disconnecting.account
              ? t("computers.connectors.modals.disconnectAccountDesc", {
                  name: modals.disconnecting.row.name,
                })
              : t("computers.connectors.modals.disconnectDesc", {
                  name: modals.disconnecting.row.name,
                })
          }
          confirmLabel={t("computers.connectors.builtIn.disconnectAuth")}
          cancelLabel={t("common.actions.cancel")}
          tone="destructive"
          onConfirm={() => {
            const target = modals.disconnecting!;
            setModals((prev) => ({ ...prev, disconnecting: null }));
            if (target.account) {
              void computers.disconnect(target.row.key, target.account.id);
            } else {
              void computers.disconnect(target.row.key);
            }
          }}
        />
      ) : null}

      {modals.disabling ? (
        <ConfirmationDialog
          open
          layer={layer}
          onOpenChange={(open) => !open && setModals((prev) => ({ ...prev, disabling: null }))}
          title={t("computers.connectors.modals.disableTitle", {
            name: modals.disabling.name,
          })}
          description={t("computers.connectors.modals.disableDesc", {
            name: modals.disabling.name,
          })}
          confirmLabel={t("computers.connectors.modals.disableConfirm")}
          cancelLabel={t("common.actions.cancel")}
          tone="destructive"
          onConfirm={() => {
            const target = modals.disabling!;
            setModals((prev) => ({ ...prev, disabling: null }));
            void computers.setConnectorEnabled(target.key, false);
          }}
        />
      ) : null}
    </>
  );
});

function AuthorizationDialog({
  connectorKey,
  name,
  authorizationId,
  requiredScopes,
  stepUpSatisfied = false,
  onStepUpRefresh,
  layer = "default",
  onRetry,
  onClose,
}: {
  connectorKey: string;
  name: string;
  authorizationId?: string;
  requiredScopes?: readonly string[];
  stepUpSatisfied?: boolean;
  onStepUpRefresh?(): Promise<void> | void;
  layer?: "default" | "nested";
  onRetry(): void;
  onClose(): void;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const entry = useSnapshot(computers.store).authorizations[connectorKey];
  const trackedAccount = authorizationId
    ? entry?.accounts.find((a) => a.id === authorizationId)
    : null;
  const activeValue = trackedAccount
    ? {
        ...trackedAccount,
        redirectUrl:
          trackedAccount.redirectUrl ||
          (entry?.value?.id === trackedAccount.id ? entry.value.redirectUrl : ""),
      }
    : (entry?.value ?? null);
  const auth = authorizationView(activeValue);
  const redirectUrl = activeValue?.redirectUrl;
  const isStepUp = Boolean(requiredScopes?.length);
  const effectiveAuth = isStepUp
    ? stepUpSatisfied
      ? "connected"
      : redirectUrl
        ? "pending"
        : "failed"
    : auth;
  const [stillPending, setStillPending] = useState(false);

  useEffect(() => {
    setStillPending(false);
  }, [connectorKey, authorizationId]);

  useEffect(() => {
    if (effectiveAuth !== "pending" || entry?.busy === "begin") setStillPending(false);
  }, [effectiveAuth, entry?.busy]);

  const refresh = async () => {
    setStillPending(false);
    await computers.refreshAuthorization(connectorKey, authorizationId);
    if (isStepUp) {
      await onStepUpRefresh?.();
    }
    const latest = computers.store.authorizations[connectorKey];
    const latestTracked = authorizationId
      ? latest?.accounts.find((a) => a.id === authorizationId)
      : null;
    const latestState = latestTracked ? latestTracked.state : latest?.value?.state;
    const latestRedirect = latestTracked ? latestTracked.redirectUrl : latest?.value?.redirectUrl;
    if (
      !latest?.error &&
      (latestState === "pending" ||
        latestState === "creating" ||
        (isStepUp && latestState === "connected" && Boolean(latestRedirect)))
    ) {
      setStillPending(true);
    }
  };

  const isRedirectExpired = () => {
    if (!activeValue?.expiresAt) return false;
    const expiresMs = Date.parse(activeValue.expiresAt);
    return Number.isFinite(expiresMs) && expiresMs <= Date.now() + 30_000;
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        layer={layer}
        className="dokod-dialog sm:max-w-[400px]"
        closeLabel={t("computers.connectors.modals.authCloseLabel")}
      >
        <DialogHeader>
          <DialogTitle>{t("computers.connectors.modals.authTitle", { name })}</DialogTitle>
          <DialogDescription>
            {t("computers.connectors.modals.authDesc", { name })}
          </DialogDescription>
        </DialogHeader>
        {entry?.error ? (
          <p role="alert" className="m-0 type-small text-[var(--state-danger)]">
            {entry.error}
          </p>
        ) : null}
        {entry?.busy === "begin" ? (
          <p role="status" className="m-0 type-small">
            {t("computers.connectors.modals.authCreating")}
          </p>
        ) : effectiveAuth === "connected" ? (
          <>
            <p role="status" className="m-0 type-small">
              {t("computers.connectors.modals.authCompleted")}
            </p>
            <Button onClick={onClose}>
              <CheckIcon aria-hidden size={14} />
              {t("common.actions.done")}
            </Button>
          </>
        ) : effectiveAuth === "pending" && redirectUrl ? (
          <>
            {stillPending && !entry?.error && !entry?.busy ? (
              <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
                {t("computers.connectors.modals.authStillPendingWithLink")}
              </p>
            ) : null}
            {isRedirectExpired() ? (
              <Button
                variant="outline"
                disabled={!!entry?.busy}
                onClick={() => {
                  setStillPending(false);
                  onRetry();
                }}
              >
                {t("computers.connectors.modals.authOpenPage")}
              </Button>
            ) : (
              <Button asChild variant="outline">
                <a
                  href={redirectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-open-external
                  onClick={(event) => {
                    if (isRedirectExpired()) {
                      event.preventDefault();
                      if (entry?.busy) return;
                      setStillPending(false);
                      onRetry();
                    }
                  }}
                >
                  {t("computers.connectors.modals.authOpenPage")}
                </a>
              </Button>
            )}
            <Button disabled={!!entry?.busy} onClick={() => void refresh()}>
              <CheckIcon aria-hidden size={14} />
              {entry?.busy === "refresh"
                ? t("computers.connectors.modals.authChecking")
                : t("computers.connectors.modals.authCompletedButton")}
            </Button>
          </>
        ) : auth === "pending" ? (
          <>
            {stillPending && !entry?.error && !entry?.busy ? (
              <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
                {t("computers.connectors.modals.authStillPending")}
              </p>
            ) : null}
            <Button disabled={!!entry?.busy} onClick={() => void refresh()}>
              <CheckIcon aria-hidden size={14} />
              {entry?.busy === "refresh"
                ? t("computers.connectors.modals.authChecking")
                : t("computers.connectors.modals.authCheckStatusButton")}
            </Button>
          </>
        ) : entry && !entry.busy ? (
          <>
            <p role="status" className="m-0 type-small text-[var(--text-secondary)]">
              {effectiveAuth === "failed"
                ? t("computers.connectors.modals.authFailedNote")
                : auth === "revoking"
                  ? t("computers.connectors.modals.authRevokingNote")
                  : t("computers.connectors.modals.authNotStartedNote")}
            </p>
            {auth !== "revoking" ? (
              <Button
                onClick={() => {
                  setStillPending(false);
                  onRetry();
                }}
              >
                <RetryLinedIcon aria-hidden size={14} />
                {t("computers.connectors.modals.authRestartButton")}
              </Button>
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AddOAuthAccountDialog({
  connectorKey,
  name,
  layer = "default",
  onStarted,
  onClose,
}: {
  connectorKey: string;
  name: string;
  layer?: "default" | "nested";
  onStarted(authorizationId?: string): void;
  onClose(): void;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const entry = useSnapshot(computers.store).authorizations[connectorKey];
  const [label, setLabel] = useState("");
  const busy = entry?.busy === "begin";
  const normalizedLabel = label.trim();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !normalizedLabel) return;
    const started = await computers.authorize(connectorKey, {
      label: normalizedLabel,
      addNew: true,
    });
    if (started) {
      onStarted(started.id);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        layer={layer}
        className="dokod-dialog sm:max-w-[400px]"
        closeLabel={t("computers.connectors.modals.addAccountCloseLabel")}
      >
        <DialogHeader>
          <DialogTitle>{t("computers.connectors.modals.addAccountTitle", { name })}</DialogTitle>
          <DialogDescription>
            {t("computers.connectors.modals.addAccountDesc")}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => void handleSubmit(event)}
          onKeyDown={(event) => {
            preventImeSubmit(event);
            if (isImeKeyboardEvent(event)) return;
            if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.requestSubmit();
            }
          }}
          className="flex flex-col gap-3"
        >
          <Input
            autoFocus
            required
            maxLength={64}
            placeholder={t("computers.connectors.modals.accountLabelPlaceholder")}
            aria-label={t("computers.connectors.modals.accountLabelAria")}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            disabled={busy}
          />
          {entry?.error ? (
            <p role="alert" className="m-0 type-small text-[var(--state-danger)]">
              {entry.error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t("common.actions.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !normalizedLabel}>
              <OpenLinkLinedIcon aria-hidden size={14} />
              {busy
                ? t("computers.connectors.modals.startingAuth")
                : t("computers.connectors.modals.continueAuthButton")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TokenAuthorizationDialog({
  target,
  layer = "default",
  onConnected,
  onClose,
}: {
  target: TokenAuthorizationTarget;
  layer?: "default" | "nested";
  onConnected(): void;
  onClose(): void;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const entry = useSnapshot(computers.store).authorizations[target.key];
  const [token, setToken] = useState("");
  const [label, setLabel] = useState(target.initialLabel ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const busy = submitting || entry?.busy === "begin";
  const isTencentDocs = target.key === "tencent-docs";
  const showLabelInput = Boolean(target.addNew || target.reconnectAuthorizationId);

  useEffect(() => {
    setToken("");
    setLabel(target.initialLabel ?? "");
    setSubmitError("");
  }, [target.key, target.addNew, target.reconnectAuthorizationId, target.initialLabel]);

  const title = target.addNew
    ? t("computers.connectors.modals.addAccountTitle", { name: target.name })
    : target.reconnectAuthorizationId
      ? t("computers.connectors.modals.tokenReconnectTitle", { name: target.name })
      : t("computers.connectors.modals.tokenTitle", { name: target.name });

  const description = target.addNew
    ? t("computers.connectors.modals.tokenAddAccountDesc", { name: target.name })
    : t("computers.connectors.modals.tokenDesc", { name: target.name });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedToken = token.trim();
    const trimmedLabel = label.trim();
    if (busy || !trimmedToken || (target.addNew && !trimmedLabel)) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const result = await computers.authorize(target.key, {
        token: trimmedToken,
        label: showLabelInput ? trimmedLabel || undefined : undefined,
        addNew: target.addNew,
        reconnectAuthorizationId: target.reconnectAuthorizationId,
      });
      if (result?.state === "connected") {
        const existing = computers.store.accountConnectors.items.find(
          (item) => item.key === target.key,
        );
        if (!existing || !existing.enabled) {
          await computers.setConnectorEnabled(target.key, true);
        }
        onConnected();
        return;
      }
      const err = computers.store.authorizations[target.key]?.error;
      setSubmitError(err || t("computers.connectors.modals.tokenConnectFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        layer={layer}
        className={isTencentDocs ? "dokod-dialog sm:max-w-[520px]" : "dokod-dialog sm:max-w-[420px]"}
        closeLabel={t("computers.connectors.modals.tokenCloseLabel")}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => void handleSubmit(event)}
          onKeyDown={(event) => {
            preventImeSubmit(event);
            if (isImeKeyboardEvent(event)) return;
            if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.requestSubmit();
            }
          }}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="connector-personal-token-input"
                className="type-small-strong text-[var(--text-primary)]"
              >
                {t("computers.connectors.modals.tokenFieldLabel")}
              </label>
              {isTencentDocs ? (
                <a
                  href="https://docs.qq.com/desktop/?nlc=1"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 type-meta text-[var(--text-secondary)] underline-offset-4 transition-colors hover:text-[var(--text-primary)] hover:underline"
                >
                  <span>{t("computers.connectors.modals.tokenGetLink")}</span>
                  <OpenLinkLinedIcon aria-hidden size={12} />
                </a>
              ) : null}
            </div>
            <Input
              id="connector-personal-token-input"
              type="password"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder={t("computers.connectors.modals.tokenPlaceholder")}
              value={token}
              onChange={(event) => {
                setToken(event.target.value);
                if (submitError) setSubmitError("");
              }}
              disabled={busy}
            />
          </div>

          {showLabelInput ? (
            <Input
              required={Boolean(target.addNew)}
              maxLength={64}
              placeholder={t("computers.connectors.modals.accountLabelPlaceholder")}
              aria-label={t("computers.connectors.modals.accountLabelAria")}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              disabled={busy}
            />
          ) : null}

          {isTencentDocs ? (
            <figure className="m-0 flex flex-col gap-1.5">
              <figcaption className="type-meta text-[var(--text-secondary)]">
                {t("computers.connectors.modals.tokenGuideTitle")}
              </figcaption>
              <img
                src={tencentDocsTokenGuideUrl}
                alt={t("computers.connectors.modals.tokenGuideTitle")}
                loading="lazy"
                decoding="async"
                className="w-full rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] object-contain"
              />
            </figure>
          ) : null}

          {submitError ? (
            <p role="alert" className="m-0 type-small text-[var(--state-danger)]">
              {submitError}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={busy || !token.trim() || (Boolean(target.addNew) && !label.trim())}
            >
              <CheckIcon aria-hidden size={14} />
              {busy
                ? t("computers.connectors.panel.connecting")
                : t("common.actions.connect")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameAccountDialog({
  connectorKey,
  name,
  account,
  layer = "default",
  onClose,
}: {
  connectorKey: string;
  name: string;
  account: ConnectorAccount;
  layer?: "default" | "nested";
  onClose(): void;
}) {
  const { t } = useDokodI18n();
  const computers = useService(IComputers);
  const entry = useSnapshot(computers.store).authorizations[connectorKey];
  const [label, setLabel] = useState(account.label);
  const [submitting, setSubmitting] = useState(false);
  const busy = submitting || entry?.busy === "rename";
  const normalizedLabel = label.trim();
  const unchanged = normalizedLabel === account.label.trim();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || unchanged) return;
    setSubmitting(true);
    try {
      const ok = await computers.updateAuthorizationLabel(connectorKey, account.id, normalizedLabel);
      if (ok) onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        layer={layer}
        className="dokod-dialog sm:max-w-[400px]"
        closeLabel={t("computers.connectors.modals.renameCloseLabel")}
      >
        <DialogHeader>
          <DialogTitle>{t("computers.connectors.modals.renameTitle", { name })}</DialogTitle>
          <DialogDescription>
            {t("computers.connectors.modals.renameDesc")}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          onKeyDown={(event) => {
            preventImeSubmit(event);
            if (isImeKeyboardEvent(event)) return;
            if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.requestSubmit();
            }
          }}
          className="flex flex-col gap-3"
        >
          <Input
            autoFocus
            maxLength={64}
            placeholder={t("computers.connectors.modals.renamePlaceholder")}
            aria-label={t("computers.connectors.modals.accountLabelAria")}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            disabled={busy}
          />
          {entry?.error ? (
            <p role="alert" className="m-0 type-small text-[var(--state-danger)]">
              {entry.error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              {t("common.actions.cancel")}
            </Button>
            <Button type="submit" disabled={busy || unchanged} unsaved={!busy && !unchanged}>
              <CheckIcon aria-hidden size={14} />
              {busy ? t("common.actions.saving") : t("common.actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
