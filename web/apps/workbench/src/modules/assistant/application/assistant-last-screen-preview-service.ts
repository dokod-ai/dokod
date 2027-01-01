import { proxy } from "valtio/vanilla";
import {
  clearAccountAssistantLastScreenPreview,
  invalidateAssistantLastScreenCache,
  onAssistantLastScreenCacheInvalidated,
  peekPrefetchedAssistantLastScreenPreview,
  prefetchAssistantLastScreenPreview,
} from "../../../shared/assistantLastScreenCache";
import {
  matchesSelectedAssistantTab,
  previewChoicesByMessageId,
  type AssistantLastScreenPreview,
  type CachedPreviewMessage,
} from "../../../shared/assistantLastScreenCacheSchema";
import { SyncIndicatorTimingController } from "../domain/syncIndicatorTiming";
import type { RouterConversationsService } from "./router-conversations-service";

export interface AssistantLastScreenPreviewBaseline {
  readonly threadId: string;
  readonly choiceMessageIds: readonly string[];
  readonly messages: readonly Pick<CachedPreviewMessage, "id" | "ordinal">[];
}

export interface AssistantLastScreenPreviewSnapshot {
  readonly status: "idle" | "checking" | "preview";
  readonly preview: AssistantLastScreenPreview | null;
  readonly syncIndicatorVisible: boolean;
  readonly handedOffBaseline: AssistantLastScreenPreviewBaseline | null;
}

const CHECK_SKELETON_GRACE_MS = 80;
const BASELINE_TTL_MS = 2_000;

/**
 * Owns the pure read-only static preview lifecycle during Assistant initial load.
 * Never mutates `AssistantService` active state or skips the authoritative Home bootstrap.
 */
export class AssistantLastScreenPreviewService {
  declare readonly _serviceBrand: undefined;

  private readonly state = proxy<{
    status: "idle" | "checking" | "preview";
    preview: AssistantLastScreenPreview | null;
    syncIndicatorVisible: boolean;
    handedOffBaseline: AssistantLastScreenPreviewBaseline | null;
  }>({
    status: "idle",
    preview: null,
    syncIndicatorVisible: false,
    handedOffBaseline: null,
  });

  readonly store: AssistantLastScreenPreviewSnapshot = this.state;

  private disposed = false;
  private authoritativeSettled = false;
  private dismissedForThread = false;
  private checkGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private baselineTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly stopInvalidation: () => void;
  private readonly syncTiming: SyncIndicatorTimingController;

  constructor(
    private readonly accountId: string,
    private readonly tabs: RouterConversationsService,
    private readonly explicitRouterId: string = "",
  ) {
    this.syncTiming = new SyncIndicatorTimingController((visible) => {
      if (!this.disposed) {
        this.state.syncIndicatorVisible = visible;
      }
    });

    this.stopInvalidation = onAssistantLastScreenCacheInvalidated(() => {
      this.dismissImmediate();
    });

    this.bootstrap();
  }

  private resolvePreviewMatchTarget(): {
    readonly targetTabId: string;
    readonly hasLocalDraft: boolean;
  } {
    if (this.explicitRouterId) {
      return { targetTabId: this.explicitRouterId, hasLocalDraft: false };
    }
    const activeTabId = this.tabs.store.activeTabId;
    return {
      targetTabId: activeTabId,
      hasLocalDraft: Boolean(this.tabs.store.drafts[activeTabId]),
    };
  }

  private bootstrap(): void {
    if (!this.accountId) {
      return;
    }
    const initialTarget = this.resolvePreviewMatchTarget();
    if (initialTarget.hasLocalDraft) {
      return;
    }

    const peeked = peekPrefetchedAssistantLastScreenPreview(this.accountId);
    if (peeked.settled) {
      if (
        peeked.value &&
        matchesSelectedAssistantTab(
          peeked.value,
          initialTarget.targetTabId,
          initialTarget.hasLocalDraft,
        )
      ) {
        this.activatePreview(peeked.value);
      }
      return;
    }

    this.state.status = "checking";
    this.checkGraceTimer = setTimeout(() => {
      this.checkGraceTimer = null;
      if (!this.disposed && this.state.status === "checking") {
        // IDB took longer than grace window; allow normal skeleton without blocking.
        this.state.status = "idle";
      }
    }, CHECK_SKELETON_GRACE_MS);

    void prefetchAssistantLastScreenPreview(this.accountId).then((candidate) => {
      this.clearCheckGraceTimer();
      if (
        this.disposed ||
        this.authoritativeSettled ||
        this.dismissedForThread
      ) {
        if (!this.disposed && this.state.status === "checking") {
          this.state.status = "idle";
        }
        return;
      }
      const latestTarget = this.resolvePreviewMatchTarget();
      if (
        candidate &&
        matchesSelectedAssistantTab(
          candidate,
          latestTarget.targetTabId,
          latestTarget.hasLocalDraft,
        )
      ) {
        this.activatePreview(candidate);
      } else if (this.state.status === "checking") {
        this.state.status = "idle";
      }
    });
  }

  private activatePreview(preview: AssistantLastScreenPreview): void {
    this.clearCheckGraceTimer();
    this.state.preview = preview;
    this.state.status = "preview";
    this.syncTiming.beginSync();
  }

  private clearCheckGraceTimer(): void {
    if (this.checkGraceTimer !== null) {
      clearTimeout(this.checkGraceTimer);
      this.checkGraceTimer = null;
    }
  }

  private clearBaselineTimer(): void {
    if (this.baselineTimer !== null) {
      clearTimeout(this.baselineTimer);
      this.baselineTimer = null;
    }
  }

  private dismissImmediate(): void {
    this.clearCheckGraceTimer();
    this.clearBaselineTimer();
    this.syncTiming.resetImmediate();
    if (!this.disposed) {
      this.state.status = "idle";
      this.state.preview = null;
      this.state.handedOffBaseline = null;
      this.state.syncIndicatorVisible = false;
    }
  }

  markAuthoritativeReady(options: {
    readonly threadId: string;
    readonly routerConversationId: string;
  }): void {
    if (this.disposed || this.authoritativeSettled) return;
    this.authoritativeSettled = true;
    this.clearCheckGraceTimer();
    const activePreview = this.state.status === "preview" ? this.state.preview : null;
    if (activePreview) {
      if (
        options.threadId && activePreview.threadId === options.threadId &&
        activePreview.routerConversationId === options.routerConversationId
      ) {
        this.clearBaselineTimer();
        this.state.handedOffBaseline = {
          threadId: activePreview.threadId,
          choiceMessageIds: [...previewChoicesByMessageId(activePreview.messages).keys()],
          messages: activePreview.messages.map((m) => ({ id: m.id, ordinal: m.ordinal })),
        };
        this.baselineTimer = setTimeout(() => {
          this.baselineTimer = null;
          if (!this.disposed) {
            this.state.handedOffBaseline = null;
          }
        }, BASELINE_TTL_MS);
      }
      this.state.preview = null;
      this.state.status = "idle";
      this.syncTiming.endSync();
      return;
    }
    this.state.status = "idle";
    this.syncTiming.resetImmediate();
  }

  markAuthoritativeFailed(options: { readonly authOrAccessError: boolean }): void {
    if (this.disposed) return;
    this.authoritativeSettled = true;
    this.dismissedForThread = true;
    this.dismissImmediate();
    if (options.authOrAccessError) {
      void invalidateAssistantLastScreenCache("auth", this.accountId);
    }
  }

  /**
   * Immediately withdraws the rendered preview body & topbar title and deletes the
   * cached entry when the server reports NOT_FOUND / lost access for the target Router,
   * without waiting for any fallback `api.get()` round-trip.
   */
  dismissForLostAccess(): void {
    if (this.disposed) return;
    this.dismissedForThread = true;
    this.dismissImmediate();
    void clearAccountAssistantLastScreenPreview(this.accountId);
  }

  consumeHandedOffBaseline(threadId: string): void {
    if (this.disposed) return;
    if (this.state.handedOffBaseline?.threadId === threadId) {
      this.clearBaselineTimer();
      this.state.handedOffBaseline = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearCheckGraceTimer();
    this.clearBaselineTimer();
    this.syncTiming.dispose();
    this.stopInvalidation();
  }
}
