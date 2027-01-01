import { signInModal } from "./sign-in/signInModalEntry";
import { Toaster } from "@dokod/ui-system/components/sonner";
import { Suspense, useCallback, useRef, useState, type ComponentProps, type ComponentType } from "react";
import type { DokodApplication } from "../app/runtime";
import { getWorkbenchFallbackTitle, useDokodI18n } from "../i18n";
import { preloadableLazy } from "../shared/preloadableLazy";
import { OverlayErrorBoundary, SurfaceErrorBoundary } from "../shared/SurfaceErrorBoundary";
import type { AccountPageShell } from "./AccountPageShell";
import { useRouteDocumentTitle } from "./documentTitle";

const LazySignedOutAssistantPage = preloadableLazy(
  () =>
    import("../modules/assistant/presentation/SignedOutAssistantPage").then(
      ({ SignedOutAssistantPage }) => ({ default: SignedOutAssistantPage }),
    ),
  "signedOut",
).Component;

export function SignedOutWorkbenchHome({
  application,
  promptSignIn,
  Shell,
  Fallback,
}: {
  application: DokodApplication;
  promptSignIn: boolean;
  Shell: ComponentType<ComponentProps<typeof AccountPageShell>>;
  Fallback: ComponentType;
}) {
  const { locale } = useDokodI18n();
  useRouteDocumentTitle(getWorkbenchFallbackTitle(locale));
  const [signInOpen, setSignInOpen] = useState(promptSignIn);
  const [signInMounted, setSignInMounted] = useState(promptSignIn);
  const stageDraftRef = useRef<() => boolean>(() => false);
  const [hasPendingDraft, setHasPendingDraft] = useState(false);

  const stagePendingDraft = useCallback((): boolean => {
    const staged = stageDraftRef.current();
    setHasPendingDraft(staged);
    return staged;
  }, []);

  const requireSignIn = useCallback(() => {
    stagePendingDraft();
    setSignInMounted(true);
    setSignInOpen(true);
  }, [stagePendingDraft]);

  return (
    <>
      <Shell
        application={application}
        surface="home"
        onOpenSignIn={requireSignIn}
        onNavigateSurface={(target) => {
          if (target !== "home") requireSignIn();
        }}
      >
        <SurfaceErrorBoundary wholePage resetKey="signed-out-home">
          <Suspense fallback={<Fallback />}>
            <LazySignedOutAssistantPage
              onRequireSignIn={requireSignIn}
              onDraftStagedChange={setHasPendingDraft}
              stageDraftRef={stageDraftRef}
            />
          </Suspense>
        </SurfaceErrorBoundary>
      </Shell>
      {signInMounted ? (
        <OverlayErrorBoundary open={signInOpen} onDismiss={() => setSignInOpen(false)}>
          <Suspense fallback={null}>
            <signInModal.Component
              application={application}
              open={signInOpen}
              hasPendingDraft={hasPendingDraft}
              onBeforeSignIn={stagePendingDraft}
              onOpenChange={setSignInOpen}
            />
          </Suspense>
        </OverlayErrorBoundary>
      ) : null}
      <Toaster offset={{ top: 60 }} mobileOffset={{ top: 56 }} />
    </>
  );
}
