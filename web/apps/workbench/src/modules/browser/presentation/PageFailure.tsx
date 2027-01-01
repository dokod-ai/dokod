import { Button } from "@dokod/ui-system/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@dokod/ui-system/components/empty";
import { WarningLinedIcon } from "@dokod/ui-system/icons/system-icons";

import { useDokodI18n } from "../../../i18n";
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
    <Empty className="text-[var(--text-primary)]" data-slot="desktop-browser-failure" role="alert">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <WarningLinedIcon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>
          {t(
            crashed
              ? "workspaces.preview.desktopBrowserPageCrashed"
              : "workspaces.preview.desktopBrowserLoadFailed.title",
          )}
        </EmptyTitle>
        {crashed ? (
          tab.pageCrashed ? (
            <EmptyDescription>{t("workspaces.preview.desktopBrowserPageCrashedAgent")}</EmptyDescription>
          ) : null
        ) : (
          <>
            <EmptyDescription>
              {t(`workspaces.preview.desktopBrowserLoadFailed.${loadFailureReason(failure.code)}`)}
            </EmptyDescription>
            <p className="m-0 type-meta text-[var(--text-tertiary)]">{failure.code}</p>
          </>
        )}
      </EmptyHeader>
      <EmptyContent>
        <Button type="button" size="sm" variant="outline" onClick={reload}>
          {t(crashed ? "workspaces.preview.reloadTitle" : "common.actions.retry")}
        </Button>
      </EmptyContent>
    </Empty>
  );
}
