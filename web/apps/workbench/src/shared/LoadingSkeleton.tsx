import { useEffect, useState } from "react";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { useDokodI18n } from "../i18n";

const DEFAULT_SKELETON_DELAY_MS = 120;

function useDelayedSkeleton(delayMs: number): boolean {
  const [visible, setVisible] = useState(() => delayMs <= 0);
  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    setVisible(false);
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  return visible;
}

export function InlineLoadingSkeleton({
  label,
  className = "h-3 w-20",
  delayMs = DEFAULT_SKELETON_DELAY_MS,
}: {
  label?: string;
  className?: string;
  delayMs?: number;
}) {
  const { t } = useDokodI18n();
  const visible = useDelayedSkeleton(delayMs);
  if (!visible) return null;
  return (
    <span role="status" aria-label={label ?? t("common.loading.default")} className="inline-flex items-center">
      <Skeleton className={className} />
    </span>
  );
}

export function PanelLoadingSkeleton({
  label,
  className = "",
  rows = 3,
  delayMs = DEFAULT_SKELETON_DELAY_MS,
}: {
  label?: string;
  className?: string;
  rows?: number;
  delayMs?: number;
}) {
  const { t } = useDokodI18n();
  const visible = useDelayedSkeleton(delayMs);
  if (!visible) return null;
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label ?? t("common.loading.default")}
      className={`grid gap-3 ${className}`}
    >
      <Skeleton className="h-5 w-2/5" />
      {Array.from({ length: rows }, (_, index) => (
        <div className="grid gap-2" key={index}>
          <Skeleton className="h-4 w-full" />
          <Skeleton className={`h-3 ${index % 2 ? "w-3/5" : "w-4/5"}`} />
        </div>
      ))}
    </div>
  );
}

export function ListLoadingSkeleton({
  label,
  className = "",
  rows = 4,
  delayMs = DEFAULT_SKELETON_DELAY_MS,
}: {
  label?: string;
  className?: string;
  rows?: number;
  delayMs?: number;
}) {
  const { t } = useDokodI18n();
  const visible = useDelayedSkeleton(delayMs);
  if (!visible) return null;
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label ?? t("common.loading.list")}
      className={`grid gap-2 ${className}`}
    >
      {Array.from({ length: rows }, (_, index) => (
        <div className="flex items-center gap-3" key={index}>
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="grid min-w-0 flex-1 gap-2">
            <Skeleton className={`h-4 ${index % 2 ? "w-3/5" : "w-4/5"}`} />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
