import { proxy } from "valtio/vanilla";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type { IWebsiteAnnotations, WebsiteAnnotationFrame, WebsiteAnnotationsSnapshot } from "../contract";
import { isSameWebsiteArtifact, isWebsiteCommentRect, WebsiteAnnotationError, type WebsiteArtifact, type WebsiteCommentDraftHost, type WebsiteCommentRect, type WebsiteCommentSelection, type WebsiteCommentSource } from "../domain/annotations";
import type { WebsiteAnnotationConnection, WebsiteAnnotationsPort } from "../ports/annotationsPort";

interface FrameScope {
  frame: WebsiteAnnotationFrame;
  lifetime: AbortController;
  connection: WebsiteAnnotationConnection | null;
  owner: WebsiteCommentDraftHost | undefined;
  generation: number;
  connectionLifetime: AbortController | null;
  removeLoad(): void;
}

/** The Thread owns drafts; this service owns only the live hover/selection picker and capture. */
export class WebsiteAnnotationsService implements IWebsiteAnnotations {
  readonly _serviceBrand = undefined;
  readonly store = proxy<WebsiteAnnotationsSnapshot>({
    phase: "detached",
    mode: null,
    canComment: false,
    attachableThreadIds: [],
    error: "",
    frame: null,
    viewport: null,
    markers: [],
    hover: null,
    capturing: null,
  });
  private readonly hosts = new Map<string, WebsiteCommentDraftHost>();
  private readonly hostReleases = new Map<string, () => void>();
  private active: FrameScope | null = null;
  private capture: AbortController | null = null;
  private hoverController: AbortController | null = null;
  private hoverInFlight = false;
  private queuedHoverPoint: { x: number; y: number } | null = null;
  private intentGeneration = 0;
  private disposed = false;
  private pendingReselect: { threadId: string; origin: string; id: string; artifact: WebsiteArtifact | undefined } | null = null;
  private reselectingDraft: { id: string; number?: number; comment: string } | null = null;

  constructor(private readonly port: WebsiteAnnotationsPort) {}

  bindDraft(host: WebsiteCommentDraftHost): () => void {
    this.hostReleases.get(host.threadId)?.();
    this.hosts.set(host.threadId, host);
    this.hostReleases.set(host.threadId, host.subscribe(() => this.projectMarkers()));
    if (this.active?.frame.context.threadId === host.threadId) this.active.owner = host;
    this.projectMarkers();
    return () => {
      if (this.hosts.get(host.threadId) !== host) return;
      this.hostReleases.get(host.threadId)?.();
      this.hostReleases.delete(host.threadId);
      this.hosts.delete(host.threadId);
      if (this.active?.owner === host) {
        this.active.owner = undefined;
        this.cancel();
      }
      this.projectMarkers();
    };
  }

  canAttachFiles(threadId: string): boolean {
    if (!threadId || this.disposed) return false;
    return Boolean(this.hosts.get(threadId)?.canEdit());
  }

  attachFiles(threadId: string, files: File[]): boolean {
    if (!threadId || this.disposed || files.length === 0) return false;
    const host = this.hosts.get(threadId);
    if (!host || !host.canEdit()) return false;
    return host.addFiles(files);
  }

  attach(frame: WebsiteAnnotationFrame): () => void {
    this.detach(true);
    if (this.disposed) return () => {};
    if (
      this.pendingReselect &&
      (this.pendingReselect.threadId !== frame.context.threadId ||
        this.pendingReselect.origin !== new URL(frame.logicalUrl).origin ||
        !isSameWebsiteArtifact(this.pendingReselect.artifact, frame.artifact))
    ) {
      this.pendingReselect = null;
    }
    const scope: FrameScope = {
      frame,
      lifetime: new AbortController(),
      connection: null,
      owner: this.hosts.get(frame.context.threadId),
      generation: 0,
      connectionLifetime: null,
      removeLoad: () => frame.frame.removeEventListener("load", reconnect),
    };
    this.active = scope;
    const reconnect = () => void this.connect(scope);
    frame.frame.addEventListener("load", reconnect);
    reconnect();
    return () => {
      frame.frame.removeEventListener("load", reconnect);
      if (this.active === scope) this.detach();
    };
  }

  private async connect(scope: FrameScope): Promise<void> {
    if (this.active !== scope) return;
    const generation = ++scope.generation;
    if (scope.connection) this.invalidate(scope, t("workspaces.preview.annotations.errors.pageReloaded"));
    scope.connection?.dispose();
    scope.connection = null;
    scope.connectionLifetime?.abort();
    const connectionLifetime = new AbortController();
    scope.connectionLifetime = connectionLifetime;
    ++this.intentGeneration;
    this.clearHover();
    this.capture?.abort();
    this.capture = null;
    this.store.mode = null;
    this.store.capturing = null;
    this.store.phase = "connecting";
    this.store.canComment = false;
    this.store.frame = null;
    this.store.error = "";
    try {
      const connection = await this.port.connect({
        ...scope.frame,
        signal: AbortSignal.any([scope.lifetime.signal, connectionLifetime.signal]),
        onInvalidate: (reason) => {
          if (this.active !== scope || scope.generation !== generation) return;
          this.invalidate(scope, reason);
          // SPA navigation changes the document identity without an iframe load.
          void this.connect(scope);
        },
        onViewport: (viewport) => {
          if (this.active !== scope || scope.generation !== generation) return;
          this.store.viewport = { ...viewport };
          const affected =
            scope.owner
              ?.list()
              .filter(
                (draft) =>
                  draft.validity === "valid" &&
                  draft.source.frameId === scope.frame.frameId &&
                  draft.source.documentId === scope.connection?.documentId &&
                  (draft.source.viewport.width !== viewport.width ||
                    draft.source.viewport.height !== viewport.height ||
                    draft.source.viewport.devicePixelRatio !== viewport.devicePixelRatio),
              )
              .map((draft) => draft.source.layoutToken) ?? [];
          if (affected.length) {
            this.invalidate(scope, t("workspaces.preview.annotations.errors.viewportChanged"), affected);
          }
          if (this.store.capturing) {
            const viewportReason = t("workspaces.preview.annotations.errors.viewportChanged");
            this.capture?.abort(new Error(viewportReason));
            this.store.capturing = null;
            this.store.error = viewportReason;
          }
        },
      });
      if (this.active !== scope || scope.generation !== generation || scope.lifetime.signal.aborted) {
        connection.dispose();
        return;
      }
      scope.connection = connection;
      this.store.phase = "ready";
      this.store.frame = { frameId: scope.frame.frameId, documentId: connection.documentId };
      this.store.viewport = { ...connection.viewport };
      this.applyReselect();
      this.projectMarkers();
    } catch (error) {
      if (this.active !== scope || scope.generation !== generation || scope.lifetime.signal.aborted) return;
      this.store.phase = "unavailable";
      // Ordinary websites and tunnel previews that do not inject the annotations
      // bridge legitimately time out on passive background connect(). Keep the
      // tool buttons disabled quietly unless the user was actively reselecting.
      if (this.pendingReselect) {
        this.store.error = message(error);
      } else {
        this.store.error = "";
      }
    }
  }

  private invalidate(scope: FrameScope, reason: string, layoutTokens?: readonly string[]): void {
    if (layoutTokens) scope.owner?.invalidate(scope.frame.frameId, reason, layoutTokens);
    else scope.owner?.invalidate(scope.frame.frameId, reason);
    this.projectMarkers();
    if (this.active !== scope) return;
    if (this.store.capturing) {
      this.capture?.abort(new Error(reason));
      this.store.capturing = null;
      this.store.error = reason;
    }
  }

  private detach(preserveReselect = true): void {
    const pending = preserveReselect ? this.pendingReselect : null;
    const scope = this.active;
    if (scope) {
      this.invalidate(scope, t("workspaces.preview.annotations.errors.pageClosedOrSwitched"));
      scope.lifetime.abort();
      scope.connectionLifetime?.abort();
      scope.connection?.dispose();
      scope.removeLoad();
    }
    this.active = null;
    this.cancel();
    this.pendingReselect = pending;
    this.store.phase = "detached";
    this.store.canComment = false;
    this.store.error = "";
    this.store.viewport = null;
    this.store.frame = null;
    this.store.markers = [];
  }

  private clearHover(): void {
    this.hoverController?.abort();
    this.hoverController = null;
    this.hoverInFlight = false;
    this.queuedHoverPoint = null;
    if (this.store.hover !== null) this.store.hover = null;
  }

  setMode(mode: "element" | "rectangle" | null): void {
    if (mode !== null && (this.store.phase !== "ready" || !this.active?.owner?.canEdit() || this.store.capturing)) {
      return;
    }
    this.clearHover();
    if (mode === null) {
      this.reselectingDraft = null;
      this.pendingReselect = null;
    }
    this.store.mode = mode;
    this.store.error = "";
    this.projectMarkers();
  }

  hoverElement(point: { x: number; y: number } | null): void {
    if (!point) {
      this.clearHover();
      return;
    }
    const scope = this.active;
    if (
      this.store.mode !== "element" ||
      this.store.phase !== "ready" ||
      this.store.capturing ||
      !scope?.connection ||
      !scope.owner?.canEdit()
    ) {
      return;
    }
    if (this.hoverInFlight) {
      this.queuedHoverPoint = point;
      return;
    }
    void this.runHoverPick(scope, point);
  }

  private async runHoverPick(scope: FrameScope, point: { x: number; y: number }): Promise<void> {
    if (this.active !== scope || !scope.connection || this.store.mode !== "element" || this.store.capturing) {
      return;
    }
    this.hoverInFlight = true;
    const controller = new AbortController();
    this.hoverController = controller;
    const signal = AbortSignal.any([scope.lifetime.signal, controller.signal]);
    try {
      const selection = await scope.connection.pick(point, signal);
      if (
        this.active === scope &&
        this.store.mode === "element" &&
        !this.store.capturing &&
        !controller.signal.aborted
      ) {
        this.store.hover = { rect: { ...selection.rect } };
      }
    } catch {
      if (this.active === scope && this.store.mode === "element" && !controller.signal.aborted) {
        this.store.hover = null;
      }
    } finally {
      if (this.hoverController === controller) {
        this.hoverController = null;
      }
      this.hoverInFlight = false;
      const next = this.queuedHoverPoint;
      this.queuedHoverPoint = null;
      if (next && this.active === scope && this.store.mode === "element" && !this.store.capturing) {
        void this.runHoverPick(scope, next);
      }
    }
  }

  async selectElement(point: { x: number; y: number }): Promise<void> {
    const scope = this.active;
    if (!scope?.connection || !scope.owner?.canEdit() || this.store.phase !== "ready" || this.store.capturing) return;
    const generation = ++this.intentGeneration;
    this.clearHover();
    this.store.mode = null;
    this.store.error = "";
    try {
      const selection = await scope.connection.pick(point, scope.lifetime.signal);
      if (this.active !== scope || generation !== this.intentGeneration || !scope.owner?.canEdit()) return;
      await this.captureAndSave(scope, selection, generation);
    } catch (error) {
      if (this.active === scope && generation === this.intentGeneration) {
        this.reselectingDraft = null;
        this.store.capturing = null;
        this.store.error = message(error);
      }
    }
  }

  async selectRectangle(rect: WebsiteCommentRect): Promise<void> {
    const scope = this.active;
    if (!scope?.connection || !scope.owner?.canEdit() || this.store.phase !== "ready" || this.store.capturing) return;
    if (!isWebsiteCommentRect(rect)) return;
    const generation = ++this.intentGeneration;
    this.clearHover();
    this.store.mode = null;
    this.store.error = "";
    let viewport;
    try {
      viewport = await scope.connection.measure(scope.lifetime.signal);
    } catch (error) {
      if (this.active === scope && generation === this.intentGeneration) {
        this.reselectingDraft = null;
        this.store.error = message(error);
      }
      return;
    }
    if (this.active !== scope || generation !== this.intentGeneration || !scope.owner?.canEdit()) return;
    this.store.viewport = { ...viewport };
    const selection: WebsiteCommentSelection = {
      type: "rectangle",
      rect: { ...rect, x: rect.x + viewport.scrollX, y: rect.y + viewport.scrollY },
    };
    await this.captureAndSave(scope, selection, generation);
  }

  private async captureAndSave(
    scope: FrameScope,
    selection: WebsiteCommentSelection,
    generation: number,
  ): Promise<void> {
    const connection = scope.connection;
    if (!connection || !scope.owner?.canEdit()) return;
    const request = new AbortController();
    this.capture?.abort();
    this.capture = request;
    const deadline = setTimeout(
      () => request.abort(new Error(t("workspaces.preview.annotations.errors.captureTimedOut"))),
      30_000,
    );
    const signal = AbortSignal.any([request.signal, scope.lifetime.signal]);
    const reselecting = this.reselectingDraft;
    const id = reselecting?.id ?? crypto.randomUUID();
    const commentText = reselecting?.comment ?? "";
    const number = reselecting?.number;
    const baseSource: WebsiteCommentSource = {
      threadId: scope.frame.context.threadId,
      frameId: scope.frame.frameId,
      documentId: connection.documentId,
      logicalUrl: scope.frame.logicalUrl,
      layoutToken: "",
      viewport: { ...connection.viewport },
      selection,
    };
    this.store.capturing = { rect: { ...selection.rect }, type: selection.type };
    this.store.error = "";
    let layoutToken = "";
    const startedAt = performance.now();
    let stage = "capture";
    const elapsed = () => Math.round(performance.now() - startedAt);
    console.info("[website-annotations] " + JSON.stringify({ event: "capture_start", selectionType: selection.type }));
    try {
      const captured = await connection.capture(selection, signal);
      layoutToken = captured.layoutToken;
      console.info(
        "[website-annotations] " +
          JSON.stringify({
            event: "capture_done",
            stage,
            elapsedMs: elapsed(),
            type: captured.type,
            ...(captured.type === "image" ? { width: captured.width, height: captured.height } : {}),
          }),
      );
      signal.throwIfAborted();
      if (!captured.pagePath.startsWith("/")) {
        throw new WebsiteAnnotationError("INVALID_REQUEST", t("workspaces.preview.annotations.errors.invalidSourceUrl"));
      }
      const page = new URL(new URL(baseSource.logicalUrl).origin + captured.pagePath);
      const frozen: WebsiteCommentSource = {
        ...baseSource,
        documentId: captured.documentId,
        logicalUrl: page.origin + page.pathname,
        layoutToken,
        selection: captured.selection,
        viewport: captured.viewport,
      };
      stage = "validate";
      await connection.validate([frozen], signal);
      console.info("[website-annotations] " + JSON.stringify({ event: "validate_done", stage, elapsedMs: elapsed() }));
      signal.throwIfAborted();
      if (this.active !== scope || generation !== this.intentGeneration || this.hosts.get(baseSource.threadId) !== scope.owner) {
        return;
      }
      if (!scope.owner.canEdit()) throw new Error(t("workspaces.preview.annotations.errors.threadClosedOrReadOnly"));
      if (captured.documentId !== baseSource.documentId) {
        throw new Error(t("workspaces.preview.annotations.errors.pageChanged"));
      }
      const content =
        captured.type === "dom"
          ? { type: "dom" as const, context: captured.context }
          : { type: "image" as const, assetId: crypto.randomUUID(), width: captured.width, height: captured.height };
      const draft = {
        id,
        ...(number ? { number } : {}),
        comment: commentText,
        source: frozen,
        ...(scope.frame.artifact ? { artifact: scope.frame.artifact } : {}),
        navigationUrl: page.href,
        content,
        validity: "valid" as const,
        error: "",
      };
      const saved =
        captured.type === "image" ? scope.owner.save(draft, captured.blob) : scope.owner.save(draft);
      if (!saved) throw new Error(t("workspaces.preview.annotations.errors.saveFailed"));
      layoutToken = "";
      this.reselectingDraft = null;
      this.store.capturing = null;
      this.projectMarkers();
    } catch (error) {
      console.warn(
        "[website-annotations] " +
          JSON.stringify({
            event: "capture_failed",
            stage,
            elapsedMs: elapsed(),
            aborted: signal.aborted,
            code: error instanceof WebsiteAnnotationError ? error.code : error instanceof Error ? error.name : typeof error,
          }),
      );
      if (this.active === scope && generation === this.intentGeneration) {
        this.store.error = message(signal.aborted ? signal.reason : error);
      }
    } finally {
      clearTimeout(deadline);
      if (layoutToken) connection.release([layoutToken]);
      if (this.capture === request) this.capture = null;
      if (generation === this.intentGeneration) {
        this.reselectingDraft = null;
        this.store.capturing = null;
      }
    }
  }

  cancel(): void {
    ++this.intentGeneration;
    this.clearHover();
    this.capture?.abort();
    this.capture = null;
    this.store.mode = null;
    this.store.capturing = null;
    this.store.error = "";
    this.pendingReselect = null;
    this.reselectingDraft = null;
    this.projectMarkers();
  }

  reselect(id: string, threadId?: string): void {
    const host = threadId ? this.hosts.get(threadId) : [...this.hosts.values()].find((value) => value.read(id));
    const draft = host?.read(id);
    if (!draft || !host?.canEdit()) return;
    this.cancel();
    this.pendingReselect = {
      id,
      threadId: host.threadId,
      origin: new URL(draft.source.logicalUrl).origin,
      artifact: draft.artifact,
    };
    this.applyReselect();
  }

  private applyReselect(): void {
    const intent = this.pendingReselect;
    const scope = this.active;
    if (
      !intent ||
      !scope?.connection ||
      this.store.phase !== "ready" ||
      intent.threadId !== scope.frame.context.threadId ||
      intent.origin !== new URL(scope.frame.logicalUrl).origin ||
      !isSameWebsiteArtifact(intent.artifact, scope.frame.artifact)
    ) {
      return;
    }
    const draft = this.hosts.get(intent.threadId)?.read(intent.id);
    this.pendingReselect = null;
    if (!draft || !this.hosts.get(intent.threadId)?.canEdit()) return;
    this.reselectingDraft = { id: intent.id, number: draft.number, comment: draft.comment };
    this.store.mode = draft.source.selection.type;
    this.store.error = "";
    this.projectMarkers();
  }

  private projectMarkers(): void {
    const scope = this.active;
    const host = scope && this.hosts.get(scope.frame.context.threadId);
    const nextAttachable = [...this.hosts.values()]
      .filter((entry) => entry.canEdit())
      .map((entry) => entry.threadId);
    if (
      nextAttachable.length !== this.store.attachableThreadIds.length ||
      nextAttachable.some((id, index) => this.store.attachableThreadIds[index] !== id)
    ) {
      this.store.attachableThreadIds = nextAttachable;
    }
    this.store.canComment = !!(scope?.connection && this.store.phase === "ready" && host?.canEdit());
    if (!this.store.canComment && (this.store.mode || this.store.capturing)) {
      this.clearHover();
      this.store.mode = null;
      this.capture?.abort(new Error(t("workspaces.preview.annotations.errors.threadClosedOrReadOnly")));
      this.store.capturing = null;
    }
    this.store.markers =
      scope?.connection && host
        ? host.list().flatMap((draft, index) =>
            draft.validity === "valid" &&
            draft.source.frameId === scope.frame.frameId &&
            draft.source.documentId === scope.connection!.documentId &&
            draft.id !== this.reselectingDraft?.id
              ? [{ id: draft.id, number: draft.number ?? index + 1, rect: { ...draft.source.selection.rect }, threadId: host.threadId }]
              : [],
          )
        : [];
  }

  release(sources: readonly WebsiteCommentSource[]): void {
    const scope = this.active;
    if (!scope?.connection) return;
    scope.connection.release(
      sources
        .filter((source) => source.frameId === scope.frame.frameId && source.documentId === scope.connection!.documentId)
        .map((source) => source.layoutToken),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.detach(false);
    for (const release of this.hostReleases.values()) release();
    this.hostReleases.clear();
    this.hosts.clear();
  }
}

function message(error: unknown): string {
  return errorMessage(error, t("workspaces.preview.annotations.errors.unavailableFallback"));
}
