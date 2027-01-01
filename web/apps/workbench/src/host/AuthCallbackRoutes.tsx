import { InstantiationContext, type ServiceRegistry } from "@dokod/infra/di";
import { Component, Suspense, useEffect, useMemo, type ErrorInfo, type ReactNode } from "react";
import { useLoaderData, type RouteObject } from "react-router";
import { useSnapshot } from "valtio";
import type { DokodApplication } from "../app/runtime";
import { getWorkbenchFallbackTitle, useDokodI18n } from "../i18n";
import type { CompleteConnectorMCPAuthorization } from "../modules/computers/contract";
import { signalConnectorMCPReturn } from "../modules/computers/infrastructure/web/connectorMCPReturn";
import { GitHubCallbackPage } from "../modules/settings/presentation";
import { AuthCallbackCard } from "../shared/AuthCallbackCard";
import {
  extractFailedCssUrl,
  recordFailedStylesheetFromError,
  recoverFailedStylesheets,
} from "../shared/cssChunkRecovery";
import { errorMessage } from "../shared/errors";
import { gitHubCallbackInput } from "../shared/githubConnection";
import { captureMCPOAuthCallback } from "../shared/mcpOAuthCallback";
import { preloadableLazy, retryDynamicImport } from "../shared/preloadableLazy";
import { signalTelemetry } from "../shared/telemetry/signals";
import { finishBootLoader } from "./bootLoader";
import { formatDocumentTitle, useRouteDocumentTitle } from "./documentTitle";
import { ScopeBoundary } from "./scope";

const LazyCustomMCPCallbackPage = preloadableLazy(() =>
  import("../modules/custom-mcp/presentation/CustomMCPCallbackPage").then(
    ({ CustomMCPCallbackPage }) => ({ default: CustomMCPCallbackPage }),
  ),
).Component;
const LazyConnectorMCPCallbackPage = preloadableLazy(() =>
  import("../modules/computers/presentation/ConnectorMCPCallbackPage").then(
    ({ ConnectorMCPCallbackPage }) => ({ default: ConnectorMCPCallbackPage }),
  ),
).Component;

/** What the page at a callback address of an MCP authorization runs. */
export const mcpCallbackRoute = (application: DokodApplication, kind: "connector" | "custom_mcp") => ({
  loader: loadMCPOAuthCallback,
  element: <MCPOAuthCallbackRoute application={application} kind={kind} />,
}) satisfies RouteObject;

/** The same for GitHub. */
export const gitHubCallbackRoute = (application: DokodApplication) => ({
  loader: ({ request }: { request: Request }) => gitHubCallbackInput(request.url),
  element: <GitHubCallbackRoute application={application} />,
}) satisfies RouteObject;

const loadMCPOAuthCallback = ({ request }: { request: Request }) =>
  captureMCPOAuthCallback(request.url, (path) => window.history.replaceState(window.history.state, "", path));

interface MCPOAuthCallbackErrorBoundaryProps {
  kind: "connector" | "custom_mcp";
  stateParam?: string;
  children: ReactNode;
}

interface MCPOAuthCallbackErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

class MCPOAuthCallbackErrorBoundary extends Component<
  MCPOAuthCallbackErrorBoundaryProps,
  MCPOAuthCallbackErrorBoundaryState
> {
  override state: MCPOAuthCallbackErrorBoundaryState = { hasError: false, error: null };
  private signaledReturn = false;

  static getDerivedStateFromError(error: unknown): Partial<MCPOAuthCallbackErrorBoundaryState> {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    recordFailedStylesheetFromError(error);
    signalTelemetry("runtime_error", { source: "oauth_boundary", error });
    console.error("[dokod] MCP OAuth callback load error:", error, info.componentStack);
  }

  override componentWillUnmount(): void {
    if (this.state.hasError) {
      this.notifyOpenerIfNeeded();
    }
  }

  private readonly notifyOpenerIfNeeded = () => {
    if (this.signaledReturn || this.props.kind !== "connector" || !this.props.stateParam) return;
    this.signaledReturn = true;
    signalConnectorMCPReturn(this.props.stateParam);
  };

  private readonly handleRetry = () => {
    const proceed = () => {
      this.setState({ hasError: false, error: null });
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
    if (!this.state.hasError) return this.props.children;
    return (
      <MCPOAuthCallbackErrorView
        kind={this.props.kind}
        error={this.state.error}
        onRetry={this.handleRetry}
        onLeave={this.notifyOpenerIfNeeded}
      />
    );
  }
}

function MCPOAuthCallbackErrorView({
  kind,
  error,
  onRetry,
  onLeave,
}: {
  kind: "connector" | "custom_mcp";
  error: unknown;
  onRetry(): void;
  onLeave(): void;
}) {
  const { t } = useDokodI18n();
  useEffect(() => {
    window.addEventListener("pagehide", onLeave);
    return () => window.removeEventListener("pagehide", onLeave);
  }, [onLeave]);
  return (
    <AuthCallbackCard
      eyebrow={
        kind === "connector"
          ? t("common.authCallback.connectorEyebrow")
          : t("computers.customMcp.callback.eyebrow")
      }
      title={t("computers.customMcp.callback.titleError")}
      status="error"
      track={{
        leftLabel:
          kind === "connector"
            ? t("common.authCallback.connectorLeftLabel")
            : t("computers.customMcp.callback.leftLabelFallback"),
        rightLabel: t("common.nav.workbenchLabel"),
        state: "error",
        badge: t("computers.customMcp.callback.badgeError"),
      }}
      message={errorMessage(error)}
      allowClose
      onRetry={onRetry}
      onActionClick={onLeave}
      onClose={onLeave}
    />
  );
}

function MCPOAuthCallbackRoute({ application, kind }: { application: DokodApplication; kind: "connector" | "custom_mcp" }) {
  const { locale, t } = useDokodI18n();
  useRouteDocumentTitle(
    formatDocumentTitle(
      [
        kind === "connector"
          ? t("common.authCallback.connectorEyebrow")
          : t("common.documentTitle.customMcpCallback"),
      ],
      { fallback: getWorkbenchFallbackTitle(locale) },
    ),
  );
  const state = useSnapshot(application.store);
  const input = useLoaderData<typeof loadMCPOAuthCallback>();
  const account = application.accountScope;
  const complete = useMemo<CompleteConnectorMCPAuthorization | null>(
    () =>
      account && kind === "connector"
        ? async (callbackInput) => {
            const { createConnectorMCPCallback } = await retryDynamicImport(() =>
              import("../modules/computers/connectorCallbackComposition"),
            );
            return createConnectorMCPCallback(
              account.dokod.connector,
              account.lifetime,
            )(callbackInput);
          }
        : null,
    [account, kind],
  );
  useEffect(() => {
    if (state.phase !== "loading") finishBootLoader({ immediate: true });
  }, [state.phase]);
  if (state.phase === "ready" && account) {
    return (
      <InstantiationContext instantiationService={account.container}>
        <MCPOAuthCallbackErrorBoundary kind={kind} stateParam={input.state}>
          <Suspense fallback={null}>
            {complete ? (
              <LazyConnectorMCPCallbackPage input={input} complete={complete} />
            ) : (
              <LazyCustomMCPCallbackPage input={input} />
            )}
          </Suspense>
        </MCPOAuthCallbackErrorBoundary>
      </InstantiationContext>
    );
  }
  const loading = state.phase === "loading";
  return (
    <AuthCallbackCard
      eyebrow={t("common.authCallback.connectorEyebrow")}
      title={loading ? t("common.authCallback.verifyingTitle") : t("common.authCallback.signInRequiredTitle")}
      status={loading ? "running" : "info"}
      track={{
        leftLabel: t("common.authCallback.connectorLeftLabel"),
        rightLabel: t("common.nav.workbenchLabel"),
        state: loading ? "testing" : "auth",
        badge: loading ? t("common.authCallback.verifyingBadge") : t("common.authCallback.signInRequiredBadge"),
      }}
      message={
        loading
          ? t("common.authCallback.connectorVerifyingMessage")
          : t("common.authCallback.connectorSignInMessage")
      }
    />
  );
}

function GitHubCallbackRoute({ application }: { application: DokodApplication }) {
  const { locale, t } = useDokodI18n();
  useRouteDocumentTitle(
    formatDocumentTitle([t("common.authCallback.githubEyebrow")], {
      fallback: getWorkbenchFallbackTitle(locale),
    }),
  );
  const state = useSnapshot(application.store);
  const input = useLoaderData() as ReturnType<typeof gitHubCallbackInput>;
  const account = application.accountScope;
  const register = useMemo(() => async (registry: ServiceRegistry) => {
    if (!account) return;
    const { registerGitHubCallbackService } = await import("../modules/settings/githubCallbackComposition");
    registerGitHubCallbackService(registry, account.dokod.gitHubConnection, input);
  }, [account, input]);
  useEffect(() => {
    if (state.phase !== "loading") finishBootLoader({ immediate: true });
  }, [state.phase]);
  if (state.phase === "ready" && account) {
    return <ScopeBoundary parent={account.container} parentLifetime={account.lifetime} register={register}>
      <GitHubCallbackPage />
    </ScopeBoundary>;
  }
  const loading = state.phase === "loading";
  return (
    <AuthCallbackCard
      eyebrow={t("common.authCallback.githubEyebrow")}
      title={loading ? t("common.authCallback.verifyingTitle") : t("common.authCallback.signInRequiredTitle")}
      status={loading ? "running" : "info"}
      track={{
        leftLabel: "GitHub",
        rightLabel: t("common.nav.workbenchLabel"),
        state: loading ? "testing" : "auth",
        badge: loading ? t("common.authCallback.verifyingBadge") : t("common.authCallback.signInRequiredBadge"),
      }}
      message={
        loading
          ? t("common.authCallback.githubVerifyingMessage")
          : t("common.authCallback.githubSignInMessage")
      }
    />
  );
}
