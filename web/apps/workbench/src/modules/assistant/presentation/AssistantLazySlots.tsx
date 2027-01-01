import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Button } from "@dokod/ui-system/components/button";
import { useDokodI18n } from "../../../i18n";
import { AgentTranscriptSkeleton } from "../../../shared/chat/ConversationMessages";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import {
  FallbackErrorBoundary,
  SurfaceErrorBoundary,
} from "../../../shared/SurfaceErrorBoundary";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  clearMainLightTrialPrelude,
  readMainLightTrialPrelude,
  writeMainLightTrialPrelude,
} from "../../../shared/signedOutAssistantDraft";
import { ASSISTANT_DISPLAY_NAME } from "../domain/assistantIdentity";
import {
  appendLightTrialTurn,
  buildHandedOffLightTrialTurns,
  lightTrialContinuationToDialogOptions,
  resolveLightTrialContinuation,
  type HandedOffLightTrial,
  type LightTrialConversation,
  type LightTrialDraftBinding,
  type LightTrialReplyVariant,
  type LightTrialStarterId,
} from "../domain/lightTrialConversation";
import type {
  AssistantAgentInstall,
  OpenInstallAgentDialogOptions,
} from "./AssistantAgentInstall";
import { AssistantProfileAvatar } from "./AssistantAvatar";

export const assistantEmptyOpening = preloadableLazy(
  () =>
    import("./AssistantEmptyOpening").then(({ AssistantEmptyOpening }) => ({
      default: AssistantEmptyOpening,
    })),
);

export const retryAssistantEmptyOpening = () => {
  void assistantEmptyOpening.preload().catch(() => undefined);
};

export const initialDraftProgressView = preloadableLazy(
  () =>
    import("./InitialDraftProgress").then(({ InitialDraftProgress }) => ({
      default: InitialDraftProgress,
    })),
);

export const retryInitialDraftProgressView = () => {
  void initialDraftProgressView.preload().catch(() => undefined);
};

export const assistantDraftComposer = preloadableLazy(
  () =>
    import("./AssistantDraftComposer").then(({ AssistantDraftComposer }) => ({
      default: AssistantDraftComposer,
    })),
);

export const retryAssistantDraftComposer = () => {
  void assistantDraftComposer.preload().catch(() => undefined);
};

export const routerDraftConversation = preloadableLazy(
  () =>
    import("./RouterDraftConversation").then(({ RouterDraftConversation }) => ({
      default: RouterDraftConversation,
    })),
);

export const retryRouterDraftConversation = () => {
  void routerDraftConversation.preload().catch(() => undefined);
};

export const assistantPrimarySetupGuide = preloadableLazy(
  () =>
    import("./AssistantPrimarySetupGuide").then(({ AssistantPrimarySetupGuide }) => ({
      default: AssistantPrimarySetupGuide,
    })),
);

export const retryAssistantPrimarySetupGuide = () => {
  void assistantPrimarySetupGuide.preload().catch(() => undefined);
};

export interface RecordLightTrialTurnInput {
  readonly scopeKey: string;
  readonly routerId: string;
  readonly userText: string;
  readonly attachmentNames?: readonly string[];
  readonly source: "starter" | "manual";
  readonly starterId?: LightTrialStarterId;
  readonly replyVariant?: LightTrialReplyVariant;
  readonly draftBinding?: LightTrialDraftBinding;
  readonly offerSetup?: boolean;
  readonly offersSetupPlace?: "mac" | "cloud";
}

export interface LightTrialHandoffSnapshot {
  readonly previousActive: LightTrialConversation;
  readonly previousHandedOff: HandedOffLightTrial | null;
}

interface PendingLightTrialRollback {
  readonly accountId: string;
  readonly previousActive: LightTrialConversation;
  readonly previousHandedOff: HandedOffLightTrial | null;
  sawPendingLaunch: boolean;
}

/**
 * Converged controller for the main-conversation 0-computer light-trial flow.
 * Keeps active trial turns, draft-binding verification, install-dialog
 * continuation options, and read-only post-send prelude handoff synchronized
 * across normal view, error fallback, and install retries.
 */
export function useAssistantLightTrial(options: {
  readonly accountId: string;
  readonly scopeKey: string;
  readonly suspended: boolean;
  /** When true, suspending an active trial promotes it to a read-only prelude instead of discarding it. */
  readonly handoffOnSuspend?: boolean;
  /** True while creating/launching the main conversation (`pendingInitialDraft` or `command === "initialize"`). */
  readonly pendingMainLaunch?: boolean;
  /** Current main conversation Thread ID, used to bind and restore a handed-off prelude across reloads. */
  readonly mainThreadId?: string;
  /** Pending first-message text while InitialDraftProgress is in flight (dedupes matching chatSetup offer turns). */
  readonly pendingMainUserText?: string;
  readonly resolveCurrentDraft: (
    routerId: string,
  ) => LightTrialDraftBinding | null;
  readonly onTurnRecorded?: () => void;
}) {
  const {
    accountId,
    scopeKey,
    suspended,
    handoffOnSuspend = false,
    pendingMainLaunch = false,
    mainThreadId = "",
    pendingMainUserText = "",
    resolveCurrentDraft,
    onTurnRecorded,
  } = options;
  const [lightTrial, setLightTrial] = useState<LightTrialConversation | null>(
    null,
  );
  const [handedOff, setHandedOff] = useState<HandedOffLightTrial | null>(() => {
    if (!accountId || !mainThreadId) return null;
    const stored = readMainLightTrialPrelude(accountId, mainThreadId);
    if (!stored || stored.length === 0) return null;
    return {
      accountId,
      threadId: mainThreadId,
      turns: stored.map((turn) => ({ ...turn, settled: true })),
    };
  });
  const seqRef = useRef(0);
  const activeTrial =
    !suspended &&
    lightTrial &&
    lightTrial.accountId === accountId &&
    lightTrial.scopeKey === scopeKey
      ? lightTrial
      : null;
  const lightTrialRef = useRef<LightTrialConversation | null>(lightTrial);
  lightTrialRef.current = lightTrial;
  const activeTrialRef = useRef<LightTrialConversation | null>(activeTrial);
  activeTrialRef.current = activeTrial;
  const handedOffRef = useRef<HandedOffLightTrial | null>(handedOff);
  handedOffRef.current = handedOff;
  const pendingRollbackRef = useRef<PendingLightTrialRollback | null>(null);
  const pendingMainLaunchRef = useRef(pendingMainLaunch);
  pendingMainLaunchRef.current = pendingMainLaunch;
  const resolveCurrentDraftRef = useRef(resolveCurrentDraft);
  resolveCurrentDraftRef.current = resolveCurrentDraft;
  const onTurnRecordedRef = useRef(onTurnRecorded);
  onTurnRecordedRef.current = onTurnRecorded;

  // Synchronously reconcile suspend handoff, mainThreadId binding, reload
  // restoration, and failed-launch rollback before paint, without side effects
  // inside React state updaters.
  useLayoutEffect(() => {
    const rawTrial = lightTrialRef.current;
    let nextTrial = rawTrial;
    let nextHandedOff = handedOffRef.current;

    if (nextTrial && nextTrial.accountId !== accountId) {
      nextTrial = null;
    }
    if (nextHandedOff && nextHandedOff.accountId !== accountId) {
      nextHandedOff = null;
    }
    if (
      pendingRollbackRef.current &&
      pendingRollbackRef.current.accountId !== accountId
    ) {
      pendingRollbackRef.current = null;
    }

    if (nextTrial && suspended) {
      if (handoffOnSuspend && nextTrial.turns.length > 0) {
        const turns = buildHandedOffLightTrialTurns(
          nextTrial.turns,
          pendingMainUserText,
        );
        const boundThreadId = mainThreadId || "";
        if (!boundThreadId) {
          pendingRollbackRef.current = {
            accountId,
            previousActive: nextTrial,
            previousHandedOff: nextHandedOff,
            sawPendingLaunch: pendingMainLaunch,
          };
        } else {
          pendingRollbackRef.current = null;
        }
        nextHandedOff =
          turns.length > 0
            ? { accountId, threadId: boundThreadId, turns }
            : null;
      }
      nextTrial = null;
    } else if (nextTrial && nextTrial.scopeKey !== scopeKey) {
      nextTrial = null;
    }

    if (!accountId) {
      nextHandedOff = null;
      pendingRollbackRef.current = null;
    } else if (mainThreadId) {
      pendingRollbackRef.current = null;
      if (nextHandedOff && nextHandedOff.threadId === "") {
        nextHandedOff = { ...nextHandedOff, threadId: mainThreadId };
      } else if (!nextHandedOff || nextHandedOff.threadId !== mainThreadId) {
        const stored = readMainLightTrialPrelude(accountId, mainThreadId);
        nextHandedOff =
          stored && stored.length > 0
            ? {
                accountId,
                threadId: mainThreadId,
                turns: stored.map((turn) => ({ ...turn, settled: true })),
              }
            : null;
      }
    } else {
      const pending = pendingRollbackRef.current;
      if (pending) {
        if (pendingMainLaunch) {
          pending.sawPendingLaunch = true;
        } else if (pending.sawPendingLaunch && !suspended) {
          pendingRollbackRef.current = null;
          nextTrial =
            pending.previousActive.accountId === accountId &&
            pending.previousActive.scopeKey === scopeKey
              ? pending.previousActive
              : null;
          nextHandedOff = pending.previousHandedOff;
        }
      }
      if (nextHandedOff && nextHandedOff.threadId !== "") {
        nextHandedOff = null;
      }
    }

    if (nextTrial !== rawTrial) {
      lightTrialRef.current = nextTrial;
      setLightTrial(nextTrial);
    }
    if (nextHandedOff !== handedOffRef.current) {
      handedOffRef.current = nextHandedOff;
      setHandedOff(nextHandedOff);
    }
  }, [
    accountId,
    handoffOnSuspend,
    mainThreadId,
    pendingMainLaunch,
    pendingMainUserText,
    scopeKey,
    suspended,
  ]);

  // Persist bound preludes in a dedicated effect (never inside state updaters).
  useEffect(() => {
    if (
      !accountId ||
      !handedOff ||
      handedOff.accountId !== accountId ||
      !handedOff.threadId ||
      handedOff.turns.length === 0
    ) {
      return;
    }
    writeMainLightTrialPrelude(accountId, handedOff.threadId, handedOff.turns);
  }, [accountId, handedOff]);

  const clear = useCallback(() => {
    lightTrialRef.current = null;
    activeTrialRef.current = null;
    setLightTrial(null);
  }, []);

  const handoffToMain = useCallback(
    (input?: {
      readonly threadId?: string;
      readonly dedupeTrailingUserText?: string;
    }): LightTrialHandoffSnapshot | null => {
      const current = activeTrialRef.current;
      if (!current || current.turns.length === 0) return null;
      const previousHandedOff = handedOffRef.current;
      const snapshot: LightTrialHandoffSnapshot = {
        previousActive: current,
        previousHandedOff,
      };
      const turns = buildHandedOffLightTrialTurns(
        current.turns,
        input?.dedupeTrailingUserText,
      );
      const boundThreadId = input?.threadId?.trim() || "";
      lightTrialRef.current = null;
      activeTrialRef.current = null;
      setLightTrial(null);
      if (!boundThreadId) {
        pendingRollbackRef.current = {
          accountId,
          previousActive: current,
          previousHandedOff,
          sawPendingLaunch: pendingMainLaunchRef.current,
        };
      } else {
        pendingRollbackRef.current = null;
      }
      if (turns.length > 0) {
        const nextHandedOff: HandedOffLightTrial = {
          accountId,
          threadId: boundThreadId,
          turns,
        };
        handedOffRef.current = nextHandedOff;
        setHandedOff(nextHandedOff);
      }
      return snapshot;
    },
    [accountId],
  );

  const rollbackHandoff = useCallback(
    (snapshot: LightTrialHandoffSnapshot | null) => {
      if (!snapshot) return;
      pendingRollbackRef.current = null;
      lightTrialRef.current = snapshot.previousActive;
      activeTrialRef.current = snapshot.previousActive;
      setLightTrial(snapshot.previousActive);
      handedOffRef.current = snapshot.previousHandedOff;
      setHandedOff(snapshot.previousHandedOff);
      if (!snapshot.previousHandedOff) {
        clearMainLightTrialPrelude(accountId);
      }
    },
    [accountId],
  );

  const restoreTurns = useCallback(
    (
      turns: readonly LightTrialConversation["turns"][number][],
      target: { readonly scopeKey: string; readonly routerId: string },
    ) => {
      if (turns.length === 0) return;
      const next: LightTrialConversation = {
        accountId,
        scopeKey: target.scopeKey,
        routerId: target.routerId,
        turns: turns.map((turn) => ({ ...turn, settled: true })),
      };
      seqRef.current = Math.max(seqRef.current, turns.length);
      lightTrialRef.current = next;
      activeTrialRef.current = next;
      setLightTrial(next);
    },
    [accountId],
  );

  const recordTurn = useCallback(
    (input: RecordLightTrialTurnInput) => {
      const id = `light-trial-${++seqRef.current}`;
      const next = appendLightTrialTurn(activeTrialRef.current, {
        id,
        accountId,
        scopeKey: input.scopeKey,
        routerId: input.routerId,
        userText: input.userText,
        attachmentNames: input.attachmentNames,
        source: input.source,
        starterId: input.starterId,
        replyVariant: input.replyVariant,
        draftBinding: input.draftBinding,
        offerSetup: input.offerSetup,
        offersSetupPlace: input.offersSetupPlace,
      });
      lightTrialRef.current = next;
      activeTrialRef.current = next;
      setLightTrial(next);
      onTurnRecordedRef.current?.();
    },
    [accountId],
  );

  const resolveOpenOptions =
    useCallback((): OpenInstallAgentDialogOptions | null => {
      const trial = activeTrialRef.current;
      if (!trial || trial.turns.length === 0) return null;
      const currentDraft = resolveCurrentDraftRef.current(trial.routerId);
      const continuation = resolveLightTrialContinuation(trial, currentDraft);
      return lightTrialContinuationToDialogOptions(continuation);
    }, []);

  const configureFromTrial = useCallback(
    (agentInstall: Pick<AssistantAgentInstall, "openInstallAgentDialog">) => {
      const dialogOptions = resolveOpenOptions() ?? { skipContinuation: true };
      agentInstall.openInstallAgentDialog(dialogOptions);
    },
    [resolveOpenOptions],
  );

  // Derive the prelude on the very first suspended render so InitialDraftProgress
  // never renders a prelude-free frame before useLayoutEffect commits.
  const pendingSuspendHandedOff = useMemo<HandedOffLightTrial | null>(() => {
    if (
      !suspended ||
      !handoffOnSuspend ||
      !accountId ||
      !lightTrial ||
      lightTrial.accountId !== accountId ||
      lightTrial.turns.length === 0
    ) {
      return null;
    }
    const turns = buildHandedOffLightTrialTurns(
      lightTrial.turns,
      pendingMainUserText,
    );
    if (turns.length === 0) return null;
    return {
      accountId,
      threadId: mainThreadId || "",
      turns,
    };
  }, [
    accountId,
    handoffOnSuspend,
    lightTrial,
    mainThreadId,
    pendingMainUserText,
    suspended,
  ]);

  const effectiveHandedOff = pendingSuspendHandedOff ?? handedOff;
  const handedOffTrial =
    effectiveHandedOff &&
    effectiveHandedOff.accountId === accountId &&
    effectiveHandedOff.turns.length > 0
      ? effectiveHandedOff
      : null;

  return useMemo(
    () =>
      ({
        activeTrial,
        handedOffTrial,
        recordTurn,
        restoreTurns,
        clear,
        handoffToMain,
        rollbackHandoff,
        resolveOpenOptions,
        configureFromTrial,
      }) as const,
    [
      activeTrial,
      handedOffTrial,
      recordTurn,
      restoreTurns,
      clear,
      handoffToMain,
      rollbackHandoff,
      resolveOpenOptions,
      configureFromTrial,
    ],
  );
}

export function AssistantEmptyState({ children }: { children?: ReactNode }) {
  const paneVisible = usePaneVisibility();
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const viewport = rootRef.current?.closest<HTMLElement>(".chat-viewport");
    if (!viewport) return;
    viewport.dataset.hasEmpty = "true";
    return () => {
      delete viewport.dataset.hasEmpty;
    };
  }, []);
  return (
    <div ref={rootRef} className="dokod-assistant-empty">
      <div className="dokod-assistant-empty-avatar">
        <AssistantProfileAvatar
          size={128}
          viewBoxMode="full"
          animated={paneVisible}
          ambientCycle="hero"
          followPointer={paneVisible}
          interactive
          ariaLabel={ASSISTANT_DISPLAY_NAME}
        />
      </div>
      {children}
    </div>
  );
}

export function AssistantEmptyOpeningSlot({
  resetKey,
  onConfigureLightTrial,
  ...props
}: ComponentProps<typeof assistantEmptyOpening.Component> & {
  readonly resetKey: string;
}) {
  const { t } = useDokodI18n();
  const showTrialFallback = Boolean(
    props.lightTrial && props.agentInstall && !props.agentInstall.agentReady,
  );
  const needsAuthFallback =
    showTrialFallback && props.agentInstall?.installation === "installed";
  const handleFallbackAction = () => {
    if (needsAuthFallback) {
      props.agentInstall?.openAgentAuthSetup();
      return;
    }
    if (onConfigureLightTrial) {
      onConfigureLightTrial();
      return;
    }
    props.agentInstall?.openInstallAgentDialog({ skipContinuation: true });
  };
  const fallback = props.prelude ? null : (
    <AssistantEmptyState>
      {showTrialFallback ? (
        <div
          className="dokod-light-trial-fallback"
          role="status"
          data-testid="assistant-light-trial-fallback"
        >
          <p className="dokod-light-trial-fallback__text">
            {needsAuthFallback
              ? t("assistant.opening.trial.needsAuthHintText")
              : t("assistant.opening.trial.fallbackNotice")}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="assistant-light-trial-fallback-action"
            disabled={
              !needsAuthFallback && props.agentInstall?.computerSetupStage !== "idle"
            }
            onClick={handleFallbackAction}
          >
            {needsAuthFallback
              ? t("assistant.opening.trial.completeSetupAction")
              : t("assistant.opening.trial.configureAction")}
          </Button>
        </div>
      ) : (
        <p className="dokod-assistant-empty-prompt">
          {t("assistant.conversation.emptyPrompt")}
        </p>
      )}
    </AssistantEmptyState>
  );
  return (
    <FallbackErrorBoundary
      fallback={fallback}
      resetKey={resetKey}
      onReset={retryAssistantEmptyOpening}
    >
      <Suspense
        fallback={
          props.prelude ? null : (
            <div
              className="dokod-assistant-opening dokod-assistant-opening--loading"
              aria-hidden="true"
            />
          )
        }
      >
        <assistantEmptyOpening.Component
          {...props}
          resetKey={resetKey}
          onConfigureLightTrial={onConfigureLightTrial}
        />
      </Suspense>
    </FallbackErrorBoundary>
  );
}

export function InitialDraftProgressSlot({
  resetKey,
  ...props
}: ComponentProps<typeof initialDraftProgressView.Component> & {
  readonly resetKey: string;
}) {
  const { t } = useDokodI18n();
  return (
    <SurfaceErrorBoundary
      resetKey={resetKey}
      onRetry={retryInitialDraftProgressView}
    >
      <Suspense
        fallback={
          <AgentTranscriptSkeleton
            label={t("assistant.conversation.loadingTranscript")}
          />
        }
      >
        <initialDraftProgressView.Component {...props} />
      </Suspense>
    </SurfaceErrorBoundary>
  );
}

const chatSetupSummary = preloadableLazy(() =>
  import("./AssistantChatSetup").then(({ AssistantChatSetupSummary }) => ({ default: AssistantChatSetupSummary })),
);

/** The conversation reads on without it, so a load failure shows nothing. */
export function AssistantChatSetupSummarySlot(props: ComponentProps<typeof chatSetupSummary.Component>) {
  return <FallbackErrorBoundary fallback={null}><Suspense fallback={null}><chatSetupSummary.Component {...props} /></Suspense></FallbackErrorBoundary>;
}

export function AssistantDraftComposerSlot({
  resetKey,
  ...props
}: ComponentProps<typeof assistantDraftComposer.Component> & {
  readonly resetKey: string;
}) {
  return (
    <SurfaceErrorBoundary
      resetKey={resetKey}
      onRetry={retryAssistantDraftComposer}
    >
      <Suspense fallback={null}>
        <assistantDraftComposer.Component {...props} />
      </Suspense>
    </SurfaceErrorBoundary>
  );
}

export function RouterDraftConversationSlot(
  props: ComponentProps<typeof routerDraftConversation.Component>,
) {
  const { t } = useDokodI18n();
  return (
    <SurfaceErrorBoundary
      resetKey={props.draftId}
      onRetry={retryRouterDraftConversation}
    >
      <Suspense
        fallback={
          <AgentTranscriptSkeleton
            label={t("assistant.conversation.loadingTranscript")}
          />
        }
      >
        <routerDraftConversation.Component {...props} />
      </Suspense>
    </SurfaceErrorBoundary>
  );
}

export function AssistantPrimarySetupGuideSlot({
  resetKey,
  ...props
}: ComponentProps<typeof assistantPrimarySetupGuide.Component> & {
  readonly resetKey: string;
}) {
  return (
    <SurfaceErrorBoundary
      resetKey={resetKey}
      onRetry={retryAssistantPrimarySetupGuide}
    >
      <Suspense fallback={null}>
        <assistantPrimarySetupGuide.Component {...props} />
      </Suspense>
    </SurfaceErrorBoundary>
  );
}
