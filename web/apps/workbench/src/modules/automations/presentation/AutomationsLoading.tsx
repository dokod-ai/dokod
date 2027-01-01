import { Button } from "@dokod/ui-system/components/button";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { AddIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { AutomationsNavigationIcon } from "../../../shared/WorkbenchSurfaceIcons";

export function AutomationCreateButton({
  onCreate,
  onPreload,
  blank,
}: {
  onCreate?: () => void;
  onPreload?: () => void;
  blank?: boolean;
}) {
  const { t } = useDokodI18n();
  return (
    <Button
      type="button"
      variant={blank ? "outline" : "default"}
      disabled={!onCreate}
      onMouseEnter={onPreload}
      onFocus={onPreload}
      onPointerDown={onPreload}
      onClick={onCreate}
    >
      <AddIcon aria-hidden size={14} />
      {blank ? t("automations.templates.blank") : t("automations.page.newAction")}
    </Button>
  );
}

export function AutomationsLoading({ showSkeleton }: { showSkeleton: boolean }) {
  const { t } = useDokodI18n();
  return (
    <section
      className="dokod-page-surface dokod-surface-automations h-full min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
      aria-label={t("automations.page.title")}
      aria-busy="true"
    >
      <div className="dokod-grid-page">
        <PageHeader
          variant="editorial"
          icon={<AutomationsNavigationIcon size={18} filled />}
          title={t("automations.page.title")}
          subtitle={t("automations.page.introSubtitle")}
          actions={<AutomationCreateButton />}
        />
        <div className="automation-page automation-page--editorial" data-layout="focused">
          {showSkeleton && <AutomationWorkspaceSkeleton />}
        </div>
      </div>
    </section>
  );
}

export function AutomationWorkspaceSkeleton() {
  return (
    <div className="grid gap-[var(--page-section-head-gap,16px)]" aria-hidden="true">
      <div className="flex min-h-6 flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5">
          <Skeleton className="h-6 w-12 animate-none rounded-full" />
          <Skeleton className="h-6 w-16 animate-none rounded-full" />
          <Skeleton className="h-6 w-16 animate-none rounded-full" />
        </div>
      </div>
      <div className="dokod-page-grid-3">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-[150px] animate-none rounded-[var(--radius-card)]" />
        ))}
      </div>
    </div>
  );
}

export function AutomationListSkeleton() {
  return (
    <div className="automation-rule-list" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => (
        <div className="automation-rule-skeleton-row" key={index}>
          <Skeleton className="size-[26px] shrink-0 rounded-[var(--surface-r-glyph,7px)]" />
          <div className="automation-rule-text flex-1">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="size-1.5 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}
