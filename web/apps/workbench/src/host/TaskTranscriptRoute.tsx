import { useCallback } from "react";
import { useSnapshot } from "valtio";
import type { ServiceRegistry } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import type { DokodApplication } from "../app/runtime";
import { useDokodI18n } from "../i18n";
import { WorkbenchError } from "../shared/WorkbenchError";
import { registerTaskTranscript } from "../modules/task-transcript/composition";
import { TaskTranscriptPage } from "../modules/task-transcript/presentation";
import { useSurfaceBootReady } from "../shared/useSurfaceBootReady";
import "../modules/assistant/presentation/assistant.css";
import { ScopeBoundary } from "./scope";

export default function TaskTranscriptRoute({ application, threadId }: { application: DokodApplication; threadId: string }) {
  const { t } = useDokodI18n();
  const state = useSnapshot(application.store);
  const account = application.accountScope;
  const register = useCallback((registry: ServiceRegistry) => {
    if (account) registerTaskTranscript(registry, account.dokod, threadId);
  }, [account, threadId]);
  const signedOut = state.phase === "signed-out";
  useSurfaceBootReady(!threadId || signedOut);
  return (
    <main className="dokod-workbench" data-boot-ready="true">
      {!threadId ? <WorkbenchError layout="block" scene="chat" className="m-auto" message={t("common.commandPalette.previewUnavailable")} />
        : state.phase === "ready" && account ? (
          <ScopeBoundary parent={account.container} parentLifetime={account.lifetime} register={register}>
            <div className="chat-pane dokod-home-task-detail__pane min-w-0 flex-1">
              <TaskTranscriptPage onLogin={() => application.reauthenticate()} />
            </div>
          </ScopeBoundary>
        ) : signedOut ? (
          <div className="m-auto grid justify-items-center gap-4 p-6 text-center">
            <h1>{t("common.auth.signInTitle")}</h1>
            <p className="dokod-muted">{t("common.auth.signInRedirectHint")}</p>
            {state.error && <WorkbenchError layout="compact" message={state.error} />}
            <Button disabled={state.signingIn} onClick={() => application.startLogin()}>
              {t("common.actions.signIn")}
            </Button>
          </div>
        ) : state.phase !== "loading" && (
          <WorkbenchError
            layout="block"
            className="m-auto"
            title={t("common.auth.unavailableTitle")}
            message={state.error}
            retryDisabled={state.signingIn}
            onRetry={() => void application.refresh()}
          />
        )}
    </main>
  );
}
