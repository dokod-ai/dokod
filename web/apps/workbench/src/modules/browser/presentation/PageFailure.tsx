import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { loadFailureReason } from "../application/tabs";
import type { DesktopBrowserTabSummary } from "../contract";

/** Says why a tab shows no page, where the page would be, and lets the user load it again. */
export function PageFailure({
  tab,
  reload,
}: {
  readonly tab: DesktopBrowserTabSummary;
  readonly reload: () => void;
}) {
  const { t } = useDokodI18n();
  const { failure } = tab;
  if (!failure) return null;
  const crashed = failure.kind === "crash";
  return (
    <div className="grid size-full min-w-0 overflow-y-auto" data-slot="desktop-browser-failure">
      <WorkbenchError
        layout="block"
        title={t(
          crashed
            ? "workspaces.preview.desktopBrowserPageCrashed"
            : "workspaces.preview.desktopBrowserLoadFailed.title",
        )}
        message={
          !crashed
            ? t(`workspaces.preview.desktopBrowserLoadFailed.${loadFailureReason(failure.code)}`)
            : tab.pageCrashed
              ? t("workspaces.preview.desktopBrowserPageCrashedAgent")
              : undefined
        }
        detail={crashed ? undefined : String(failure.code)}
        retryLabel={crashed ? t("workspaces.preview.reloadTitle") : undefined}
        onRetry={reload}
      />
    </div>
  );
}
