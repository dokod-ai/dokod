import { Suspense, useEffect } from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { Switch } from "@dokod/ui-system/components/switch";
import { Checkbox } from "@dokod/ui-system/components/checkbox";
import { FileCodeIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { IAssistantPromptDebug, IAssistantService } from "../contract";
import { IAgentWorkbench } from "../../agent/contract";
import { ISettings } from "../../settings/contract";

const LazyPromptDebugSettings = preloadableLazy(() =>
  import("./PromptDebug").then(({ PromptDebugSettings }) => ({
    default: PromptDebugSettings,
  })),
);

/** Advanced diagnostics are available from the account settings entry point. */
export function preloadPromptDebugSettings() {
  void LazyPromptDebugSettings.preload().catch(() => undefined);
}

export function DeveloperSettings() {
  const { t } = useDokodI18n();
  const service = useService(IAssistantService);
  const promptDebug = useService(IAssistantPromptDebug);
  const workbench = useService(IAgentWorkbench);
  const settings = useService(ISettings);
  const { currentRouterThreadId } = useSnapshot(service.store);
  const state = useSnapshot(settings.store);
  const view = useSnapshot(workbench.view.store);
  const debug = useSnapshot(promptDebug.store);

  useEffect(() => { void promptDebug.load(); }, [promptDebug]);

  return <>
    <div className="dokod-settings-card">
      <div className="dokod-settings-row">
        <div className="min-w-0">
          <p id="setting-mattersView" className="type-small-strong">
            {t("settings.mattersView.label")}
          </p>
          <p id="setting-mattersView-description" className="mt-1 type-meta text-[var(--text-tertiary)]">
            {t("settings.mattersView.description")}
          </p>
        </div>
        <Switch
          aria-labelledby="setting-mattersView"
          aria-describedby="setting-mattersView-description"
          disabled={!state.ready}
          checked={state.preferences.mattersEnabled}
          onCheckedChange={checked => {
            if (state.ready) settings.update("mattersEnabled", checked);
          }}
        />
      </div>
      {/* Matters hides the Outputs tab, so its switch would do nothing. */}
      {!state.preferences.mattersEnabled ? (
        <div className="dokod-settings-row">
          <div className="min-w-0">
            <p id="setting-homeOutputsTab" className="type-small-strong">
              {t("settings.workbenchEntries.outputs.label")}
            </p>
            <p id="setting-homeOutputsTab-description" className="mt-1 type-meta text-[var(--text-tertiary)]">
              {t("settings.workbenchEntries.outputs.description")}
            </p>
          </div>
          <Switch
            aria-labelledby="setting-homeOutputsTab"
            aria-describedby="setting-homeOutputsTab-description"
            disabled={!state.ready}
            checked={state.preferences.showHomeOutputsTab}
            onCheckedChange={checked => {
              if (state.ready) settings.update("showHomeOutputsTab", checked);
            }}
          />
        </div>
      ) : null}
    </div>
    <div className="dokod-settings-card flex flex-col gap-4 p-5">
      <div>
        <h3 className="m-0 flex items-center gap-2 type-small-strong"><FileCodeIcon aria-hidden size={16} className="text-[var(--status-info-strong)]" />{t("assistant.developer.title")}</h3>
        <p className="m-0 mt-1 type-small text-[var(--text-tertiary)]">{t("assistant.developer.description")}</p>
      </div>
      <Suspense fallback={null}>
        <LazyPromptDebugSettings.Component />
      </Suspense>
      <section aria-label={t("assistant.developer.viewSection")} className="grid gap-3 border-t border-[var(--surface-divider)] pt-4">
        <h4 className="m-0 type-small-strong">{t("assistant.developer.viewSection")}</h4>
        <div className="flex items-center justify-between gap-2">
          <label className="flex min-w-0 items-center gap-2 type-small">
            <Checkbox checked={view.showRouterThreads} onCheckedChange={() => workbench.view.toggleRouterThreads()} />
            <span>{t("assistant.developer.showRouterThreads")}</span>
          </label>
          {currentRouterThreadId ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => {
                settings.setOpen(false);
                void workbench.openById(currentRouterThreadId, { forceDrawer: true });
              }}
            >
              {t("assistant.developer.openThread")}
            </Button>
          ) : null}
        </div>
      </section>
      {debug.error ? <p role="alert" className="m-0 dokod-alert">{debug.error}</p> : null}
    </div>
  </>;
}
