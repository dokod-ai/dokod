import { useEffect, useId, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { ConfirmationDialog } from "@dokod/ui-system/components/confirmation-dialog";
import { Input } from "@dokod/ui-system/components/input";
import { preventImeSubmit } from "@dokod/ui-system/utils";
import { CheckIcon, EyeIcon, LockFilledIcon } from "@dokod/ui-system/icons/system-icons";
import { IEnvironmentVariable } from "../contract";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { cardQuote } from "../../../shared/chat/cardQuote";
import type { CardReplyProps } from "../../../shared/chat/CardReplyFrame";
import { CardRefreshButton, InteractiveCard } from "../../../shared/chat/InteractiveCard";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";

function settledStatusText(
  t: DokodTranslateFn,
  state: "provided" | "dismissed" | "expired",
  continuationError: string,
  continuing: boolean,
): string {
  if (state === "dismissed") return t("common.environment.statusDismissed");
  if (state === "expired") return t("common.environment.statusExpired");
  if (continuationError) return t("common.environment.statusSavedContinueFailed");
  return continuing ? t("common.environment.statusSavedContinuing") : t("common.environment.statusSaved");
}

export function EnvironmentVariableRequestCard({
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
  const formId = useId();
  const service = useService(IEnvironmentVariable);
  const state = useSnapshot(service.store, { sync: true });
  const form = state.forms[requestId];
  const loading = !!state.loadingIds[requestId];
  const loadError = state.loadErrors[requestId] ?? "";
  const [emptySaveConfirm, setEmptySaveConfirm] = useState<{
    continueExecution: boolean;
    fields: readonly string[];
  } | null>(null);

  // Do not clear form.values on component unmount: virtualized transcript rows
  // unmount while scrolled out of view. Plaintext values are cleared on save,
  // explicit cancel, thread switch/unmount, or account scope disposal.
  useEffect(() => {
    service.ensureRequest(requestId);
  }, [service, requestId]);

  const paneVisible = usePaneVisibility();
  const editable = Boolean(form && !readOnly && form.request.state === "pending");

  useEffect(() => {
    setEmptySaveConfirm(null);
  }, [requestId]);

  useEffect(() => {
    if (!editable || !paneVisible) setEmptySaveConfirm(null);
  }, [editable, paneVisible]);

  const title = t("common.environment.title");

  if (!form) {
    return (
      <InteractiveCard
        cardId={cardId}
        status="loading"
        tone={loadError ? "warning" : undefined}
        label={title}
        summary={<strong>{title}</strong>}
        statusLabel={loadError ? t("common.environment.loadFailed") : t("common.environment.loading")}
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

  const request = form.request;
  const isProvided = request.state === "provided";
  const dismissing = Boolean(state.dismissingIds[requestId]);
  const busy = form.pending || dismissing;

  const alert = [form.error, loadError].filter(Boolean).join("\n") || undefined;
  const refreshButton = (
    <CardRefreshButton
      label={t("common.environment.refreshStatus")}
      loading={loading}
      disabled={busy}
      onRefresh={() => void service.refreshRequest(request.id)}
    />
  );
  // Names and descriptions only: a value never leaves its field.
  const quoteWith = (outcome?: string) =>
    cardQuote(
      title,
      ...request.fields.map((field) => [field.name, field.description.trim()].filter(Boolean).join(": ")),
      outcome,
    );

  const fieldLines = request.fields.length > 0
    ? request.fields.map((field) => (
        <div key={field.name} className="dokod-inline-card__field-line">
          <span className="dokod-inline-card__field-name">{field.name}</span>
          {field.description ? <p className="dokod-inline-card__field-desc">{field.description}</p> : null}
        </div>
      ))
    : null;

  if (request.state === "pending" && !editable) {
    return (
      <InteractiveCard
        cardId={cardId}
        status="pending"
        label={title}
        statusLabel={t("common.handoffs.needsAction")}
        summary={title}
        alert={alert}
        quote={quoteWith()}
        onReply={onReply}
        createdAt={createdAt}
        actions={refreshButton}
      >
        <strong className="dokod-inline-card__title">{title}</strong>
        {fieldLines}
      </InteractiveCard>
    );
  }

  if (request.state !== "pending") {
    // Only a request this page is sending shows as continuing: a continuation
    // the server could not finish leaves the request unlinked, and the user
    // continues it again under the same input.
    const waitingContinue = isProvided && form.pending && !request.continuationError && !request.acceptedInputId && !form.error;
    const tone = isProvided
      ? request.continuationError || form.error
        ? "warning"
        : waitingContinue
          ? "waiting"
          : undefined
      : undefined;
    const statusText = settledStatusText(
      t,
      request.state,
      request.continuationError,
      waitingContinue,
    );

    return (
      <InteractiveCard
        cardId={cardId}
        status={isProvided ? "completed" : request.state === "dismissed" ? "dismissed" : "expired"}
        tone={tone}
        label={title}
        summary={<strong>{title}</strong>}
        statusLabel={statusText}
        note={isProvided ? t(form.note) : undefined}
        alert={alert}
        quote={quoteWith(statusText)}
        onReply={onReply}
        createdAt={createdAt}
        actions={
          <>
            {!readOnly && isProvided && !request.acceptedInputId && !request.continuationError ? (
              <Button size="xs" variant="secondary" disabled={form.pending} onClick={() => void service.continue(request.id)}>
                {t("common.environment.continueTask")}
              </Button>
            ) : null}
            {tone || alert ? refreshButton : null}
          </>
        }
      >
        {fieldLines}
      </InteractiveCard>
    );
  }

  const requestSave = (continueExecution: boolean) => {
    if (!paneVisible || busy) return;
    const emptyFieldNames = service.emptyFields(request.id);
    if (emptyFieldNames.length > 0) {
      setEmptySaveConfirm({ continueExecution, fields: emptyFieldNames });
      return;
    }
    void service.save(request.id, continueExecution);
  };

  return (
    <>
      <InteractiveCard
        cardId={cardId}
        status="pending"
        label={title}
        statusLabel={t("common.handoffs.needsAction")}
        summary={title}
        alert={alert}
        quote={quoteWith()}
        onReply={onReply}
        createdAt={createdAt}
        actions={refreshButton}
        footer={
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="dokod-inline-card__actions-start"
              disabled={busy}
              onClick={() => void service.dismiss(request.id)}
            >
              {t("common.handoffs.dismissQuestion")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => requestSave(false)}
            >
              {t("common.environment.saveOnly")}
            </Button>
            <Button type="submit" form={formId} size="sm" disabled={busy}>
              <CheckIcon aria-hidden size={14} />
              {form.pending ? t("common.environment.saving") : t("common.environment.saveAndContinue")}
            </Button>
          </>
        }
      >
        <div className="dokod-inline-card__identity">
          <span className="dokod-inline-card__icon" aria-hidden>
            <LockFilledIcon size={15} />
          </span>
          <div className="dokod-inline-card__heading">
            <strong className="dokod-inline-card__title">{title}</strong>
          </div>
        </div>
        <form
          id={formId}
          className="dokod-inline-card__form"
          onKeyDown={preventImeSubmit}
          onSubmit={event => {
            event.preventDefault();
            requestSave(true);
          }}
        >
          {request.fields.map(field => {
            const value = Object.hasOwn(form.values, field.name) ? form.values[field.name]! : "";
            const shown = Object.hasOwn(form.shown, field.name) && Boolean(form.shown[field.name]);
            return (
              <div key={field.name} className="dokod-inline-card__field">
                <label htmlFor={`env-${request.id}-${field.name}`} className="dokod-inline-card__field-name">
                  {field.name}
                </label>
                {field.description ? (
                  <p className="dokod-inline-card__field-desc">{field.description}</p>
                ) : null}
                <div className="dokod-inline-card__input-row">
                  <Input
                    id={`env-${request.id}-${field.name}`}
                    aria-label={field.name}
                    type={shown ? "text" : "password"}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t("common.environment.valuePlaceholder")}
                    value={value}
                    disabled={busy}
                    onChange={event => service.edit(request.id, field.name, event.target.value)}
                  />
                  <QuickTooltip label={shown ? t("common.environment.hide") : t("common.environment.show")}>
                    <button
                      type="button"
                      className="dokod-inline-card__icon-btn"
                      aria-label={shown ? t("common.environment.hideFieldAriaLabel", { name: field.name }) : t("common.environment.showFieldAriaLabel", { name: field.name })}
                      onClick={() => service.reveal(request.id, field.name)}
                    >
                      <EyeIcon aria-hidden size={14} />
                    </button>
                  </QuickTooltip>
                </div>
              </div>
            );
          })}
        </form>

        {form.note ? <p className="dokod-inline-card__note">{t(form.note)}</p> : null}
      </InteractiveCard>
      <ConfirmationDialog
        open={paneVisible && emptySaveConfirm !== null}
        onOpenChange={open => {
          if (!open && !form.pending) setEmptySaveConfirm(null);
        }}
        title={t("common.environment.emptyConfirmTitle")}
        description={t("common.environment.emptyConfirmDesc")}
        cancelLabel={t("common.actions.cancel")}
        confirmLabel={
          emptySaveConfirm?.continueExecution
            ? t("common.environment.emptyConfirmSaveAndContinue")
            : t("common.environment.emptyConfirmSaveOnly")
        }
        tone="destructive"
        confirmBusy={form.pending}
        onConfirm={() => {
          if (!paneVisible || !emptySaveConfirm) return;
          const { continueExecution } = emptySaveConfirm;
          setEmptySaveConfirm(null);
          void service.save(request.id, continueExecution, { allowEmptyValues: true });
        }}
      >
        {emptySaveConfirm ? (
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {emptySaveConfirm.fields.map(name => (
              <li
                key={name}
                className="rounded-[var(--radius-badge)] border border-[var(--border-1)] bg-[var(--background-fronted)] px-2 py-0.5 font-mono text-[12px] text-[var(--text-primary)]"
              >
                {name}
              </li>
            ))}
          </ul>
        ) : null}
      </ConfirmationDialog>
    </>
  );
}
