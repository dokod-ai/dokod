import type { BrowserSignInRequest } from "@dokod/sdk";
import { useEffect, useState } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { SignInIcon } from "@dokod/ui-system/icons/system-icons";

import { useDokodI18n } from "../../../i18n";
import { cardQuote } from "../../../shared/chat/cardQuote";
import type { CardReplyProps } from "../../../shared/chat/CardReplyFrame";
import { AnsweredSummary, CardRefreshButton, InteractiveCard, type InteractiveCardStatus } from "../../../shared/chat/InteractiveCard";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { openBrowserTab } from "../application/openPanel";
import { desktopBrowserTabHost } from "../application/tabs";
import { desktopBrowserBridge, IBrowserSignIns, ICloudBrowser } from "../contract";
import { useDesktopBrowserTabs } from "./useDesktopBrowserTabs";
import { useSignInImport } from "./useSignInImport";

const settled: Record<Exclude<BrowserSignInRequest["state"], "pending">, readonly [InteractiveCardStatus, string]> = {
  imported: ["completed", "common.browserSignIn.imported"],
  signed_in: ["completed", "common.browserSignIn.signedIn"],
  declined: ["dismissed", "common.browserSignIn.declined"],
  expired: ["expired", "common.handoffs.expired"],
};

type CardProps = Pick<CardReplyProps, "cardId" | "onReply" | "createdAt"> & { readonly readOnly: boolean };

/** Asks the user to sign in to a website for an Agent, in the place where the Agent asked. */
export function BrowserSignInRequestCard({ requestId, ...card }: CardProps & { readonly requestId: string }) {
  const { t } = useDokodI18n();
  const service = useService(IBrowserSignIns);
  const { requests, loadingIds, loadErrors, answeringIds, answerErrors } = useSnapshot(service.store);
  useEffect(() => service.ensureRequest(requestId), [service, requestId]);

  const request = requests[requestId];
  const loading = Boolean(loadingIds[requestId]);
  const loadError = loadErrors[requestId];
  const refresh = () => void service.refreshRequest(requestId);
  if (!request) {
    const label = t("common.chat.tool.actions.requestSignIn");
    return (
      <InteractiveCard
        cardId={card.cardId}
        status="loading"
        tone={loadError ? "warning" : undefined}
        label={label}
        summary={<strong>{label}</strong>}
        statusLabel={loadError ?? t("common.loading.default")}
        actions={
          loadError ? (
            <Button variant="ghost" size="xs" disabled={loading} onClick={refresh}>
              {t("common.actions.retry")}
            </Button>
          ) : undefined
        }
      />
    );
  }

  const title = t("common.browserSignIn.title", { site: desktopBrowserTabHost(request.url) });
  const answering = Boolean(answeringIds[requestId]);
  const alert = answerErrors[requestId] || loadError;
  if (request.state === "pending") {
    return <PendingSignIn {...card} request={request} title={title} loading={loading} answering={answering} problem={alert} />;
  }

  const [status, outcome] = settled[request.state];
  const statusLabel = t(outcome);
  const refused = request.continuation === "refused";
  const answered = request.state === "imported" || request.state === "declined" ? request.state : null;
  return (
    <InteractiveCard
      {...card}
      status={status}
      tone={refused ? "warning" : undefined}
      label={title}
      statusLabel={statusLabel}
      note={refused ? t("agent.composer.browserHandoff.agentNotNotified") : undefined}
      summary={status === "completed" ? <AnsweredSummary question={title} answer={statusLabel} /> : <strong>{title}</strong>}
      quote={cardQuote(title, request.reason, statusLabel)}
      alert={alert}
      actions={
        // The Server has the answer, but could not let the Agent continue yet.
        answered && !card.readOnly && !request.continuation ? (
          <Button size="xs" variant="secondary" disabled={answering} onClick={() => void service.answer(requestId, answered)}>
            {t("common.environment.continueTask")}
          </Button>
        ) : undefined
      }
    >
      <p className="dokod-inline-card__reason">{request.reason}</p>
    </InteractiveCard>
  );
}

function PendingSignIn({
  request,
  title,
  loading,
  answering,
  problem,
  readOnly,
  ...card
}: CardProps & {
  readonly request: Readonly<BrowserSignInRequest>;
  readonly title: string;
  readonly loading: boolean;
  readonly answering: boolean;
  readonly problem?: string;
}) {
  const { t } = useDokodI18n();
  const service = useService(IBrowserSignIns);
  const cloudBrowser = useService(ICloudBrowser);
  const sidebar = useService(ICompanionSidebar);
  const bridge = desktopBrowserBridge();
  const { id, local, tabId } = request;
  const localTabs = useDesktopBrowserTabs()?.tabs;
  const cloudTabs = useSnapshot(cloudBrowser.store).tabs;
  const tab = (local ? localTabs : cloudTabs)?.find((other) => other.tabId === tabId);
  // Only the Mac that has the tab can sign it in.
  const here = !local || Boolean(tab);
  // An import does not reach private tabs.
  const importSignIn = useSignInImport(request, readOnly || !here || tab?.isEphemeral ? "" : request.url);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState("");
  const busy = working || answering;

  const attempt = async (action: () => Promise<string | void>) => {
    setWorking(true);
    setFailed("");
    const refused = await action().catch(() => "failed");
    setWorking(false);
    if (refused) {
      setFailed(
        t(
          refused === "page_not_responding"
            ? "workspaces.preview.desktopBrowserHandbackNotRespondingError"
            : "workspaces.preview.cloudBrowser.actionFailed",
        ),
      );
    }
  };
  const importAndContinue = () =>
    attempt(async () => {
      if (!(await importSignIn!())) return;
      // The desktop client answers for a cloud tab together with the cookies.
      if (local) await service.answer(id, "imported");
      else await service.refreshRequest(id);
    });
  const signInByHand = () =>
    attempt(async () => {
      if (!local) cloudBrowser.wantControl(tabId);
      else if (tab?.ownerKind === "agent") await bridge?.takeover?.(tabId);
      openBrowserTab(sidebar, sidebar.store.scopeKey, local ? { tabId } : { tabId, cloudContextId: request.contextId });
    });
  const handBack = () =>
    attempt(async () => {
      if (local) {
        const { ok, reason } = await bridge!.handback!(tabId);
        if (!ok) return reason ?? "failed";
      } else {
        const outcome = await cloudBrowser.handBack(tabId);
        if (outcome === "page_not_responding") return outcome;
      }
      await service.refreshRequest(id);
    });

  const signedInByHand = tab?.ownerKind === "human" && (!local || Boolean(bridge?.handback));
  return (
    <InteractiveCard
      {...card}
      status="pending"
      label={title}
      statusLabel={t("common.handoffs.needsAction")}
      summary={title}
      quote={cardQuote(title, request.reason)}
      alert={failed || problem}
      actions={
        <CardRefreshButton label={t("common.environment.refreshStatus")} loading={loading} disabled={busy} onRefresh={() => void service.refreshRequest(id)} />
      }
      footer={
        readOnly ? undefined : (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="dokod-inline-card__actions-start"
              disabled={busy}
              onClick={() => void service.answer(id, "declined")}
            >
              {t("common.browserSignIn.decline")}
            </Button>
            {here ? (
              <Button
                type="button"
                size="sm"
                variant={importSignIn || signedInByHand ? "secondary" : "default"}
                disabled={busy}
                onClick={() => void signInByHand()}
              >
                {t("common.browserSignIn.manual")}
              </Button>
            ) : null}
            {signedInByHand ? (
              <Button type="button" size="sm" disabled={busy} aria-busy={working} onClick={() => void handBack()}>
                {t("common.browserSignIn.done")}
              </Button>
            ) : importSignIn ? (
              <Button type="button" size="sm" disabled={busy} aria-haspopup="dialog" onClick={() => void importAndContinue()}>
                {t("common.browserSignIn.import")}
              </Button>
            ) : null}
          </>
        )
      }
    >
      <div className="dokod-inline-card__identity">
        <span className="dokod-inline-card__icon" aria-hidden>
          <SignInIcon size={15} />
        </span>
        <div className="dokod-inline-card__heading">
          <strong className="dokod-inline-card__title">{title}</strong>
          <p className="dokod-inline-card__subtitle">{request.reason}</p>
        </div>
      </div>
      {here ? null : <p className="dokod-inline-card__note">{t("common.browserSignIn.otherMac")}</p>}
    </InteractiveCard>
  );
}
