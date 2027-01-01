import { useLayoutEffect } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { CheckIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { IComputerDirectory, type LocalMacController } from "../../computer-directory/contract";

function DesktopWorkspace({ mac }: { mac: LocalMacController }) {
  const { t } = useDokodI18n();
  const state = useSnapshot(mac.store);
  useLayoutEffect(() => mac.watch(), [mac]);
  if (state.phase === "checking" || state.phase === "initializing") {
    return (
      <p role="status" className="flex items-center gap-2 tabular-nums">
        <Spinner />
        {state.phase === "checking" ? t("workspaces.create.checking") : t("workspaces.status.initializing")}
        {state.progress !== null && ` ${state.progress}%`}
      </p>
    );
  }
  if (state.phase === "started") {
    return (
      <p role="status" className="flex items-center justify-center gap-2 type-small-strong text-[var(--text-primary)]">
        <CheckIcon aria-hidden size={18} className="shrink-0 text-[var(--state-success)]" />
        {t("workspaces.local.connected")}
      </p>
    );
  }
  return (
    <>
      {state.phase !== "standby" && (
        <p role="alert" className="text-[var(--state-danger)]">{t(`workspaces.local.${state.phase}`)}</p>
      )}
      <Button type="button" variant="outline" onClick={() => void mac.retry()}>
        {state.phase === "standby" ? t("workspaces.page.connectLocalMacAction") : t("common.actions.retry")}
      </Button>
    </>
  );
}

export function LocalWorkspacePanel() {
  const { t } = useDokodI18n();
  const mac = useService(IComputerDirectory).localMac;
  return (
    <section
      aria-label={t("workspaces.create.localTitle")}
      className="flex min-w-0 flex-col items-center justify-center gap-4 rounded-[var(--radius-row)] border border-[var(--border-1)] bg-[var(--transparency-block)] px-4 py-7 text-center type-small text-[var(--text-secondary)]"
    >
      {mac ? (
        <DesktopWorkspace mac={mac} />
      ) : (
        <>
          <p className="text-pretty">{t("workspaces.local.installHint")}</p>
          <Button asChild size="lg">
            <a href="/download/mac" target="_blank" rel="noopener noreferrer">
              {t("workspaces.local.download")}
            </a>
          </Button>
        </>
      )}
    </section>
  );
}
