import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import { RefreshIcon, WarningLinedIcon } from "@dokod/ui-system/icons/system-icons";
import { signalBootReady } from "../host/bootLoader";
import { useDokodI18n } from "../i18n";
import { signalTelemetry } from "./telemetry/signals";
import {
  extractFailedCssUrl,
  recordFailedStylesheetFromError,
  recoverFailedStylesheets,
} from "./cssChunkRecovery";
import { allowReloadAfter, isLazyLoadFailure } from "./preloadableLazy";

const CHUNK_ERROR_RE =
  /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload css for|loading (?:css )?chunk [\w-]+ failed|\bChunkLoadError\b/i;

export function isChunkAssetError(error: unknown): boolean {
  if (error instanceof Error) {
    return CHUNK_ERROR_RE.test(`${error.name}: ${error.message}`);
  }
  return typeof error === "string" && CHUNK_ERROR_RE.test(error);
}

export function SurfaceLoadErrorPanel({
  error,
  messageKey,
  onRetry,
}: {
  error: unknown;
  messageKey?: string;
  /** Omit for a whole page: the only action is then reloading the browser page. */
  onRetry?(): void;
}) {
  const { t } = useDokodI18n();
  const isChunk = isChunkAssetError(error);
  const reloadLabel = isChunk ? t("common.errorPage.refreshNow") : t("common.errorPage.reload");
  const reload = () => window.location.reload();

  const bootSignaledRef = useRef(false);

  useEffect(() => {
    if (!bootSignaledRef.current) {
      bootSignaledRef.current = true;
      signalTelemetry("failed", { stage: "surface_load", error: isChunk ? { code: "chunk" } : error });
      signalBootReady();
    }
    signalTelemetry("runtime_error", {
      source: "surface_boundary",
      error,
      errorKind: isChunk ? "chunk" : "runtime",
    });
  }, [error, isChunk]);

  return (
    <div className="dokod-page-surface flex h-full min-h-0 flex-1 items-center justify-center p-6">
      <div
        role="alert"
        className="flex w-full max-w-[440px] flex-col items-center gap-3 rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] px-6 py-7 text-center"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-10 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] text-[var(--status-danger-strong)]"
        >
          <WarningLinedIcon size={18} />
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="m-0 type-small-strong text-[var(--text-primary)]">
            {t(messageKey ?? (isChunk ? "common.errorPage.chunkTitle" : "common.errorPage.runtimeTitle"))}
          </h2>
          {!messageKey && (
            <p className="m-0 type-small text-[var(--text-secondary)]">
              {isChunk
                ? t("common.errorPage.chunkDescription")
                : t("common.errorPage.runtimeDescription")}
            </p>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <Button type="button" variant="default" size="sm" onClick={onRetry ?? reload}>
            <RefreshIcon size={14} aria-hidden />
            <span>{onRetry ? t("common.actions.retry") : reloadLabel}</span>
          </Button>
          {onRetry ? (
            <Button type="button" variant="outline" size="sm" onClick={reload}>
              {reloadLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

interface SurfaceErrorBoundaryProps {
  /** The boundary covers a whole page, so its error offers only a browser reload. */
  wholePage?: boolean;
  messageKey?: string;
  resetKey?: string;
  onRetry?: () => void;
  /** Draws what has to stay around the error, such as the way to close the surface. */
  frameError?: (error: ReactNode) => ReactNode;
  children: ReactNode;
}

interface SurfaceErrorBoundaryState {
  hasError: boolean;
  error: unknown;
  attempt: number;
}

/**
 * In-surface error boundary for dynamically loaded L1/L2/L3 surfaces so a failed
 * chunk or page load stays contained inside the target pane.
 */
export class SurfaceErrorBoundary extends Component<
  SurfaceErrorBoundaryProps,
  SurfaceErrorBoundaryState
> {
  override state: SurfaceErrorBoundaryState = {
    hasError: false,
    error: null,
    attempt: 0,
  };

  static getDerivedStateFromError(error: unknown): Partial<SurfaceErrorBoundaryState> {
    return { hasError: true, error };
  }

  // A load still pending cannot have failed yet, so a failure present at mount is left over
  // from an earlier opening that closed before showing it. Load again instead.
  override componentDidMount(): void {
    if (isLazyLoadFailure(this.state.error)) this.setState({ hasError: false, error: null });
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    recordFailedStylesheetFromError(error);
    allowReloadAfter(error);
    console.error("[dokod] Surface load error:", error, info.componentStack);
  }

  override componentDidUpdate(prevProps: SurfaceErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  private readonly handleRetry = () => {
    const proceed = () => {
      this.props.onRetry?.();
      this.setState((prev) => ({
        hasError: false,
        error: null,
        attempt: prev.attempt + 1,
      }));
    };
    const error = this.state.error;
    const href = extractFailedCssUrl(error);
    if (!href) {
      proceed();
      return;
    }
    void recoverFailedStylesheets([href]).then(() => {
      if (this.state.error === error) proceed();
    }, (cssError) => {
      if (this.state.error === error) this.setState({ hasError: true, error: cssError });
    });
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      const panel = (
        <SurfaceLoadErrorPanel
          error={this.state.error}
          messageKey={this.props.messageKey}
          onRetry={this.props.wholePage ? undefined : this.handleRetry}
        />
      );
      return this.props.frameError?.(panel) ?? panel;
    }
    return this.props.children;
  }
}

function OverlayLoadErrorDialog({
  error,
  onRetry,
  onDismiss,
}: {
  error: unknown;
  onRetry(): void;
  onDismiss(): void;
}) {
  const { t } = useDokodI18n();
  const isChunk = isChunkAssetError(error);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onDismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        className="flex w-full max-w-[400px] flex-col items-center gap-3 rounded-[var(--radius-dialog)] border border-[var(--border-1)] bg-[var(--card)] px-6 py-6 text-center shadow-[var(--shadow-panel)]"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-10 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-soft)] text-[var(--status-danger-strong)]"
        >
          <WarningLinedIcon size={18} />
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="m-0 type-small-strong text-[var(--text-primary)]">
            {isChunk ? t("common.errorPage.chunkTitle") : t("common.errorPage.runtimeTitle")}
          </h2>
          <p className="m-0 type-small text-[var(--text-secondary)]">
            {isChunk
              ? t("common.errorPage.chunkDescription")
              : t("common.errorPage.runtimeDescription")}
          </p>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <Button type="button" variant="default" size="sm" onClick={onRetry}>
            <RefreshIcon size={14} aria-hidden />
            <span>{t("common.actions.retry")}</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onDismiss}>
            {t("common.actions.close")}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface OverlayErrorBoundaryProps {
  open: boolean;
  resetKey?: string;
  onDismiss(): void;
  onRetry?: () => void;
  children: ReactNode;
}

/**
 * Local error boundary for lazily loaded modals and drawers so a failed chunk
 * never bubbles up to unmount the Workbench shell, while preserving open intent
 * across retries.
 */
export class OverlayErrorBoundary extends Component<
  OverlayErrorBoundaryProps,
  SurfaceErrorBoundaryState
> {
  override state: SurfaceErrorBoundaryState = {
    hasError: false,
    error: null,
    attempt: 0,
  };

  static getDerivedStateFromError(error: unknown): Partial<SurfaceErrorBoundaryState> {
    return { hasError: true, error };
  }

  private ignoredMountFailure: unknown = null;

  /** Same as `SurfaceErrorBoundary`: a load failure present at mount is left over. */
  override componentDidMount(): void {
    if (isLazyLoadFailure(this.state.error)) {
      this.ignoredMountFailure = this.state.error;
      this.setState({ hasError: false, error: null });
    }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    recordFailedStylesheetFromError(error);
    allowReloadAfter(error);
    if (this.ignoredMountFailure === error) {
      this.ignoredMountFailure = null;
    } else {
      signalTelemetry("runtime_error", {
        source: "overlay_boundary",
        error,
        errorKind: isChunkAssetError(error) ? "chunk" : "runtime",
      });
    }
    console.error("[dokod] Overlay load error:", error, info.componentStack);
  }

  override componentDidUpdate(prevProps: OverlayErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      (prevProps.open !== this.props.open || prevProps.resetKey !== this.props.resetKey)
    ) {
      this.setState({ hasError: false, error: null });
    }
  }

  private readonly handleRetry = () => {
    const proceed = () => {
      this.props.onRetry?.();
      this.setState((prev) => ({
        hasError: false,
        error: null,
        attempt: prev.attempt + 1,
      }));
    };
    const error = this.state.error;
    const href = extractFailedCssUrl(error);
    if (!href) {
      proceed();
      return;
    }
    void recoverFailedStylesheets([href]).then(() => {
      if (this.state.error === error) proceed();
    }, (cssError) => {
      if (this.state.error === error) this.setState({ hasError: true, error: cssError });
    });
  };

  private readonly handleDismiss = () => {
    this.setState({ hasError: false, error: null });
    this.props.onDismiss();
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      if (!this.props.open) return null;
      return (
        <OverlayLoadErrorDialog
          error={this.state.error}
          onRetry={this.handleRetry}
          onDismiss={this.handleDismiss}
        />
      );
    }
    return this.props.children;
  }
}

interface FallbackErrorBoundaryProps {
  readonly fallback: ReactNode;
  readonly resetKey?: string;
  readonly onReset?: () => void;
  readonly children: ReactNode;
}

interface FallbackErrorBoundaryState {
  readonly hasError: boolean;
  readonly error: unknown;
}

/**
 * Isolated local error boundary for optional/lazy UI fragments (such as
 * empty-state guidance or progressive hints) so a chunk or render failure
 * degrades cleanly to `fallback` without taking down surrounding surfaces.
 */
export class FallbackErrorBoundary extends Component<
  FallbackErrorBoundaryProps,
  FallbackErrorBoundaryState
> {
  override state: FallbackErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: unknown): FallbackErrorBoundaryState {
    return { hasError: true, error };
  }

  private ignoredMountFailure: unknown = null;

  /** Same as `SurfaceErrorBoundary`: a load failure present at mount is left over. */
  override componentDidMount(): void {
    if (isLazyLoadFailure(this.state.error)) {
      this.ignoredMountFailure = this.state.error;
      this.setState({ hasError: false, error: null });
    }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    recordFailedStylesheetFromError(error);
    allowReloadAfter(error);
    if (this.ignoredMountFailure === error) {
      this.ignoredMountFailure = null;
    } else {
      signalTelemetry("runtime_error", {
        source: "fallback_boundary",
        error,
        errorKind: isChunkAssetError(error) ? "chunk" : "runtime",
      });
    }
    console.error("[dokod] Optional fragment error:", error, info.componentStack);
  }

  override componentDidUpdate(prevProps: FallbackErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.props.onReset?.();
      this.setState({ hasError: false, error: null });
    }
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}
