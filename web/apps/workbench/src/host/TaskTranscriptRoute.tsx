import { useCallback } from "react";
import { useSnapshot } from "valtio";
import type { ServiceRegistry } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import type { DokodApplication } from "../app/runtime";
import { useDokodI18n } from "../i18n";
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
      {!threadId ? <p role="alert" className="m-auto">{t("common.commandPalette.previewUnavailable")}</p>
        : state.phase === "ready" && account ? (
          <ScopeBoundary parent={account.container} parentLifetime={account.lifetime} register={register}>
            <div className="chat-pane dokod-home-task-detail__pane min-w-0 flex-1">
              <TaskTranscriptPage onLogin={() => application.reauthenticate()} />
            </div>
          </ScopeBoundary>
        ) : state.phase !== "loading" && (
          <div className="m-auto grid justify-items-center gap-4 p-6 text-center">
            <h1>{signedOut ? t("common.auth.signInTitle") : t("common.auth.unavailableTitle")}</h1>
            {signedOut && <p className="dokod-muted">{t("common.auth.signInRedirectHint")}</p>}
            {state.error && <p role="alert">{state.error}</p>}
            <Button disabled={state.signingIn} onClick={() => signedOut ? application.startLogin() : void application.refresh()}>
              {signedOut ? t("common.actions.signIn") : t("common.actions.retry")}
            </Button>
          </div>
        )}
    </main>
  );
}
