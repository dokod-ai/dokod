import { Skeleton } from "../skeleton";
import { cn } from "#lib/utils";

export interface ContentLoadingSkeletonProps {
  readonly label: string;
  readonly className?: string;
  readonly testId?: string;
}

/** Shared loading silhouette; callers own readiness, labels and content insets. */
export function ContentLoadingSkeleton({
  label,
  className,
  testId
}: ContentLoadingSkeletonProps): React.JSX.Element {
  return (
    <div
      aria-busy="true"
      aria-label={label}
      className={cn("dokod-content-loading-skeleton", className)}
      data-testid={testId}
      role="status"
    >
      <div className="dokod-content-loading-skeleton__trailing">
        <Skeleton className="dokod-content-loading-skeleton__line w-[72%] animate-none" />
      </div>
      <div className="dokod-content-loading-skeleton__leading">
        <Skeleton className="dokod-content-loading-skeleton__line w-full animate-none" />
        <Skeleton className="dokod-content-loading-skeleton__line w-[72%] animate-none" />
        <Skeleton className="dokod-content-loading-skeleton__line w-[46%] animate-none" />
      </div>
      <div className="dokod-content-loading-skeleton__trailing">
        <Skeleton className="dokod-content-loading-skeleton__line w-[46%] animate-none" />
      </div>
      <div className="dokod-content-loading-skeleton__leading">
        <Skeleton className="dokod-content-loading-skeleton__line w-[72%] animate-none" />
        <Skeleton className="dokod-content-loading-skeleton__line w-full animate-none" />
      </div>
    </div>
  );
}
