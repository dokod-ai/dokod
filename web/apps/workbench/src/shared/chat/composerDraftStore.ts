import type { InputBlock } from "@dokod/sdk";
import { proxy, ref } from "valtio/vanilla";
import { t } from "../../i18n";
import { combineAbortSignals } from "../combineAbortSignals";
import { errorMessage, isUploadTransferFailure } from "../errors";
import {
  DRAFT_FILE_LIMIT_MIB,
  DRAFT_IMAGE_LIMIT_MIB,
  createPendingFileDraft,
  inputBudgetError,
  isRunImageMime,
  revokeDraftAttachmentUrls,
  type InputBudgetOptions,
} from "./attachmentLimits";
import { isPreviewableVideoAttachment } from "./videoPosterCache";
import {
  createBoundedFileUploader,
  type AccountFileUploader,
} from "./draftUploadQueue";
import {
  clearStoredDraft,
  filterDraftQuotesForText,
  flushStoredDraft,
  readStoredDraft,
  scheduleStoredDraft,
  writeStoredDraftNow,
  type DraftKey,
} from "./composerDraftPersistence";
import type { MessageQuotePayload } from "./messageQuoteMentions";

export {
  BOOT_PREVIEW_DRAFT_KEY,
  ROUTER_SETUP_DRAFT_KEY,
  filterDraftQuotesForText,
  matterDraftKey,
  routerDraftKey,
  threadDraftKey,
  type DraftKey,
} from "./composerDraftPersistence";
export { revokeDraftAttachmentUrls };
export {
  createBoundedFileUploader,
  MAX_CONCURRENT_DRAFT_UPLOADS,
  sharedDraftFileUploader,
  type AccountFileUploader,
} from "./draftUploadQueue";

export type DraftAttachmentReference =
  | { attachmentId: string; resourceId?: never }
  | { attachmentId?: never; resourceId: string };

/** How a failed upload can be tried again: with the file still at hand, or after picking the file anew. */
export type AttachmentRecovery = "reupload" | "reselect";

export interface AttachmentDraft {
  id: string;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  status: "pending" | "uploading" | "ready" | "failed";
  error?: string;
  /** Set with `error` when uploading again can help; a refused file (size, type) has none. */
  recovery?: AttachmentRecovery;
  type: "image" | "file";
  previewUrl?: string;
  previewFallbackUrl?: string;
  videoPreviewUrl?: string;
  /** Full text of an attachment made from a long paste, so it can go back into the draft. */
  pastedText?: string;
  reference?: DraftAttachmentReference;
}

/** The recovery a failed upload of `file` offers; `file` is absent once the page no longer holds it. */
export function uploadRecovery(error: unknown, file: File | undefined): AttachmentRecovery | undefined {
  if (!file) return "reselect";
  if (error instanceof DOMException && (error.name === "NotReadableError" || error.name === "NotFoundError")) return "reselect";
  return isUploadTransferFailure(error) ? "reupload" : undefined;
}

/** Calls back when the picked file can no longer be read: it was moved, deleted or changed on disk. */
export async function onFileUnreadable(file: File, callback: () => void): Promise<void> {
  try {
    await file.slice(0, 1).arrayBuffer();
  } catch {
    callback();
  }
}

export interface DraftUploadTask {
  readonly controller: AbortController;
  readonly promise: Promise<string>;
  resourceId?: string;
  error?: unknown;
}

export function createDraftUploadTask(
  uploadFile: AccountFileUploader,
  file: File,
  lifetimeSignal: AbortSignal,
): DraftUploadTask {
  const controller = new AbortController();
  const { signal, dispose } = combineAbortSignals([lifetimeSignal, controller.signal]);
  let task!: DraftUploadTask;
  const promise = uploadFile(file, signal).then(
    (resourceId) => {
      task.resourceId = resourceId;
      return resourceId;
    },
    (error) => {
      task.error = error;
      throw error;
    },
  );
  task = { controller, promise };
  // Prevent unhandled rejections if a taken batch settles before a consumer awaits it.
  void promise.catch(() => undefined).finally(dispose);
  return task;
}

/**
 * Single cross-surface transfer batch for draft attachments.
 * Owns its blob preview URLs and in-flight upload tasks until adopted or released.
 */
export interface DraftAttachmentBatch {
  readonly attachments: AttachmentDraft[];
  readonly files: Map<string, File>;
  readonly uploads: Map<string, DraftUploadTask>;
}

export function releaseDraftAttachmentBatch(
  batch: DraftAttachmentBatch | null | undefined,
  preservedUrls?: ReadonlySet<string>,
): void {
  if (!batch) return;
  for (const task of batch.uploads.values()) task.controller.abort();
  batch.uploads.clear();
  batch.files.clear();
  for (const item of batch.attachments) revokeDraftAttachmentUrls(item, preservedUrls);
}

export function toPendingDraftAttachments(
  attachments: readonly Pick<
    AttachmentDraft,
    "id" | "name" | "type" | "mimeType" | "sizeBytes" | "previewUrl" | "videoPreviewUrl"
  >[],
  files?: ReadonlyMap<string, File> | ((id: string) => File | undefined),
) {
  const resolveFile =
    typeof files === "function" ? files : files ? (id: string) => files.get(id) : undefined;
  return attachments.map((item) => {
    const localFile = resolveFile?.(item.id);
    return {
      id: item.id,
      name: item.name,
      type: item.type ?? ("file" as const),
      ...(item.mimeType ? { mimeType: item.mimeType } : {}),
      ...(typeof item.sizeBytes === "number" && item.sizeBytes > 0 ? { sizeBytes: item.sizeBytes } : {}),
      ...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
      ...(item.videoPreviewUrl ? { videoPreviewUrl: item.videoPreviewUrl } : {}),
      ...(localFile ? { file: ref(localFile) } : {}),
    };
  });
}

export function buildInputBlocksFromAttachments(
  text: string,
  attachments: readonly AttachmentDraft[],
): InputBlock[] {
  const blocks: InputBlock[] = [];
  for (const item of attachments) {
    const resourceId = item.reference?.resourceId;
    if (resourceId) blocks.push({ type: item.type ?? "file", resourceId, name: item.name });
  }
  if (text.trim()) blocks.push({ type: "text", text });
  return blocks;
}

export async function ensureDraftAttachmentsUploaded(
  batch: DraftAttachmentBatch,
  uploadFile: AccountFileUploader | undefined,
  signal: AbortSignal,
): Promise<void> {
  for (let i = 0; i < batch.attachments.length; i++) {
    const item = batch.attachments[i]!;
    if (item.reference?.resourceId) continue;
    const file = batch.files.get(item.id);
    const existing = batch.uploads.get(item.id);
    let resourceId = existing?.resourceId;
    if (!resourceId && existing && !existing.controller.signal.aborted && existing.error === undefined) {
      resourceId = await existing.promise.catch(() => undefined);
      if (!resourceId) signal.throwIfAborted();
    }
    batch.uploads.delete(item.id);
    try {
      if (!resourceId) {
        if (!file || !uploadFile) throw new Error(t("assistant.errors.attachmentUploadFailedBeforeSend"));
        resourceId = await uploadFile(file, signal);
      }
    } catch (error) {
      // The batch goes back to the composer, where this file offers its own recovery.
      if (!signal.aborted) {
        batch.attachments[i] = {
          ...item,
          status: "failed",
          error: errorMessage(error, t("assistant.errors.dokodUnavailable")),
          recovery: uploadRecovery(error, file),
        };
      }
      throw error;
    }
    batch.attachments[i] = { ...item, status: "ready", reference: { resourceId }, error: undefined, recovery: undefined };
  }
}

export function checkAccountDraftBudget(
  text: string,
  attachments: readonly Pick<AttachmentDraft, "type" | "sizeBytes">[],
): string | null {
  const err = inputBudgetError(
    text.trim() ? text : "",
    attachments.map((item) => ({ type: item.type ?? "file", size: item.sizeBytes ?? 0 })),
    { reserveRouterEnvelope: true },
  );
  return err || null;
}

export interface ComposerDraftState {
  text: string;
  attachments: AttachmentDraft[];
  draftMessageQuotes: Record<string, MessageQuotePayload>;
  error: string;
}

export interface ComposerDraftSnapshot {
  readonly text: string;
  readonly attachments: readonly AttachmentDraft[];
  readonly draftMessageQuotes: Readonly<Record<string, MessageQuotePayload>>;
  readonly error: string;
}

export interface AddDraftFilesOptions {
  readonly preupload?: boolean;
  readonly enforceBudget?: boolean;
  readonly replacing?: string;
  readonly onAddError?: (message: string) => void;
}

export interface AddDraftFilesResult {
  readonly added: number;
  readonly error: string;
  readonly rejected: readonly { readonly name: string; readonly limitMiB: number }[];
}

export interface ResourceAttachmentInput {
  readonly name: string;
  readonly resourceId: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
  readonly previewUrl?: string;
  readonly previewFallbackUrl?: string;
}

export interface AttachmentReferenceInput {
  readonly id?: string;
  readonly type: "image" | "file";
  readonly name: string;
  readonly attachmentId: string;
  readonly mimeType?: string;
  readonly previewUrl?: string;
  readonly previewFallbackUrl?: string;
}

export interface CapturedComposerDraft {
  readonly text: string;
  readonly attachments: AttachmentDraft[];
  readonly files: Map<string, File>;
  readonly uploads: Map<string, DraftUploadTask>;
  readonly draftMessageQuotes: Record<string, MessageQuotePayload>;
}

export interface RestoredComposerDraft {
  readonly text: string;
  readonly textPosition?: "prepend" | "append";
  readonly textSeparator?: string;
  readonly attachments: readonly AttachmentDraft[];
  readonly files: ReadonlyMap<string, File>;
  readonly uploads?: Map<string, DraftUploadTask>;
  readonly quotes?: Readonly<Record<string, MessageQuotePayload>>;
  readonly canceled?: boolean;
  readonly deferPendingOnFailure?: boolean;
  readonly persist?: boolean;
}

export interface ComposerDraftSlotConfig {
  readonly reserveRouterEnvelope?: boolean;
  readonly enforceBudgetOnAdd?: boolean;
  readonly onAddError?: (message: string) => void;
  readonly onUploadError?: (message: string) => void;
  readonly preuploadEnabled?: boolean;
  readonly persist?: boolean;
  readonly canPreupload?: () => boolean;
  readonly extraBudgetEntries?: () => readonly { readonly type: string; readonly size: number }[];
  readonly resolveAttachmentPreview?: (
    type: "image" | "file",
    attachmentId: string,
  ) => { readonly previewUrl?: string; readonly previewFallbackUrl?: string };
}

export interface PromoteDraftOptions {
  readonly mergeMode?: "append" | "prepend";
  readonly separator?: string;
  readonly persist?: boolean;
  readonly disposeSource?: boolean;
}

/** Public contract exposed across modules and presentation without leaking store classes. */
export interface ComposerDraftHandle<K extends string = string> {
  readonly key: K;
  readonly store: ComposerDraftSnapshot;
  readonly revision: number;
  readonly preuploadEnabled: boolean;
  hasContent(): boolean;
  hasAttachments(): boolean;
  localFile(id: string): File | undefined;
  setText(
    text: string,
    options?: { readonly persist?: boolean; readonly clearPersistedIfEmpty?: boolean },
  ): boolean;
  addFiles(files: readonly File[], options?: AddDraftFilesOptions): AddDraftFilesResult;
  addResourceAttachment(input: ResourceAttachmentInput): boolean;
  removeAttachment(id: string): boolean;
  reupload(id: string): { readonly ok: boolean; readonly error: string };
  replace(id: string, file: File): AddDraftFilesResult;
  insertMessageQuote(
    id: string,
    payload: MessageQuotePayload,
    options?: { readonly persist?: boolean },
  ): void;
  setError(error: string): void;
  clearError(): void;
  clear(options?: { readonly clearPersisted?: boolean }): void;
  flush(): void;
}

export interface ComposerDraftRegistryHandle<K extends string = DraftKey> {
  get(key: K, config?: ComposerDraftSlotConfig): ComposerDraftStore<K>;
  peek(key: K): ComposerDraftStore<K> | undefined;
  hasContent(key: K): boolean;
  setPreuploadEnabled(key: K, enabled: boolean): void;
  promote(fromKey: K, toKey: K, options?: PromoteDraftOptions): boolean;
  /** Empties a draft. Its holder can go on typing into the slot. */
  clearSlot(key: K, options?: { readonly clearPersisted?: boolean }): void;
  /** Ends a slot, which then ignores all input. Only its holder calls this: for a Thread, the ThreadService. */
  disposeSlot(key: K, options?: { readonly clearPersisted?: boolean }): void;
  disposeSlotsByPrefix(prefix: string, options?: { readonly clearPersisted?: boolean }): void;
  dispose(): void;
}

interface TakenSlotState {
  readonly text: string;
  readonly attachments: AttachmentDraft[];
  readonly files: Map<string, File>;
  readonly uploads: Map<string, DraftUploadTask>;
  readonly deferredUploads: Set<string>;
  readonly draftMessageQuotes: Record<string, MessageQuotePayload>;
}

/**
 * Unified composer draft and attachment pre-upload state machine.
 * Owns draft text, message quotes, staged files, blob preview URLs, bounded pre-upload tasks,
 * deferred retry guards, budget checks (including website comment screenshots), and single-store persistence.
 */
export class ComposerDraftStore<K extends string = string> implements ComposerDraftHandle<K> {
  readonly store = proxy<ComposerDraftState>({
    text: "",
    attachments: [],
    draftMessageQuotes: {},
    error: "",
  });

  private readonly files = new Map<string, File>();
  private readonly uploads = new Map<string, DraftUploadTask>();
  private readonly deferredUploads = new Set<string>();
  private readonly pendingQuoteInserts = new Set<string>();
  private readonly uploadFile: AccountFileUploader | undefined;
  private config: ComposerDraftSlotConfig;
  private preuploadEnabledFlag: boolean;
  private revisionCount = 0;
  private disposed = false;

  constructor(
    readonly key: K,
    options: {
      readonly accountId?: string;
      readonly uploadFile?: AccountFileUploader;
      readonly lifetimeSignal: AbortSignal;
      readonly config?: ComposerDraftSlotConfig;
    },
  ) {
    this.accountId = options.accountId ?? "";
    this.lifetimeSignal = options.lifetimeSignal;
    this.uploadFile = options.uploadFile ? createBoundedFileUploader(options.uploadFile) : undefined;
    this.config = { ...options.config };
    this.preuploadEnabledFlag = Boolean(this.config.preuploadEnabled);
    if (this.shouldPersist()) {
      const saved = readStoredDraft(this.key, this.accountId);
      this.store.text = saved.text;
      this.store.draftMessageQuotes = saved.quotes;
    }
  }

  private readonly accountId: string;
  private readonly lifetimeSignal: AbortSignal;

  get revision(): number {
    return this.revisionCount;
  }

  get preuploadEnabled(): boolean {
    return this.preuploadEnabledFlag;
  }

  configure(patch: Partial<ComposerDraftSlotConfig>): void {
    if (this.disposed) return;
    const wasEnabled = this.preuploadEnabledFlag;
    this.config = { ...this.config, ...patch };
    if (patch.preuploadEnabled !== undefined) {
      this.preuploadEnabledFlag = patch.preuploadEnabled;
    }
    if (this.preuploadEnabledFlag && (!wasEnabled || patch.canPreupload !== undefined)) {
      this.startPendingUploads();
    }
  }

  setPreuploadEnabled(enabled: boolean): void {
    if (this.disposed) return;
    const wasEnabled = this.preuploadEnabledFlag;
    this.preuploadEnabledFlag = enabled;
    if (enabled && !wasEnabled) {
      this.startPendingUploads();
    }
  }

  private shouldPersist(): boolean {
    return Boolean(this.config.persist && this.key);
  }

  hasContent(): boolean {
    return (
      this.store.text.trim().length > 0 ||
      this.store.attachments.length > 0 ||
      Object.keys(this.store.draftMessageQuotes).length > 0
    );
  }

  hasLiveState(): boolean {
    return (
      this.hasContent() ||
      this.pendingQuoteInserts.size > 0 ||
      this.files.size > 0 ||
      this.uploads.size > 0
    );
  }

  hasAttachments(): boolean {
    return this.store.attachments.length > 0;
  }

  localFile(id: string): File | undefined {
    return this.disposed || !id ? undefined : this.files.get(id);
  }

  setError(error: string): void {
    if (this.disposed) return;
    this.store.error = error;
  }

  clearError(): void {
    if (this.disposed) return;
    this.store.error = "";
  }

  setText(
    text: string,
    options?: { readonly persist?: boolean; readonly clearPersistedIfEmpty?: boolean },
  ): boolean {
    if (this.disposed || text === this.store.text) return false;
    this.revisionCount += 1;
    this.store.text = text;
    this.syncQuotesWithText(text);
    if (this.shouldPersist()) {
      if (options?.persist) {
        scheduleStoredDraft(this.key, text, this.store.draftMessageQuotes, this.accountId);
      } else if (options?.clearPersistedIfEmpty !== false && !text.trim()) {
        clearStoredDraft(this.key, this.accountId);
      }
    }
    return true;
  }

  persistCurrent(): void {
    if (this.disposed || !this.shouldPersist()) return;
    scheduleStoredDraft(this.key, this.store.text, this.store.draftMessageQuotes, this.accountId);
  }

  insertMessageQuote(
    id: string,
    payload: MessageQuotePayload,
    options?: { readonly persist?: boolean },
  ): void {
    if (this.disposed || !id) return;
    this.pendingQuoteInserts.add(id);
    this.revisionCount += 1;
    this.store.draftMessageQuotes = {
      ...this.store.draftMessageQuotes,
      [id]: payload,
    };
    if (options?.persist && this.shouldPersist() && this.store.text.trim()) {
      scheduleStoredDraft(this.key, this.store.text, this.store.draftMessageQuotes, this.accountId);
    }
  }

  private syncQuotesWithText(text: string): void {
    const currentKeys = Object.keys(this.store.draftMessageQuotes);
    if (currentKeys.length === 0 && this.pendingQuoteInserts.size === 0) return;
    const presentIds = filterDraftQuotesForText(text, this.store.draftMessageQuotes);
    for (const id of Object.keys(presentIds)) {
      this.pendingQuoteInserts.delete(id);
    }
    const kept = filterDraftQuotesForText(
      text,
      this.store.draftMessageQuotes,
      this.pendingQuoteInserts,
    );
    if (Object.keys(kept).length !== currentKeys.length) {
      this.store.draftMessageQuotes = kept;
    }
  }

  private budgetOptions(): InputBudgetOptions | undefined {
    return this.config.reserveRouterEnvelope ? { reserveRouterEnvelope: true } : undefined;
  }

  budgetAttachmentEntries(excludeId?: string): Array<{ type: string; size: number }> {
    const entries: Array<{ type: string; size: number }> = [];
    for (const item of this.store.attachments) {
      if (excludeId && item.id === excludeId) continue;
      entries.push({
        type: item.type ?? "file",
        size: this.files.get(item.id)?.size ?? item.sizeBytes ?? 0,
      });
    }
    const extra = this.config.extraBudgetEntries?.();
    if (extra) {
      for (const item of extra) entries.push({ type: item.type, size: item.size });
    }
    return entries;
  }

  budgetError(text = this.store.text): string {
    return inputBudgetError(text, this.budgetAttachmentEntries(), this.budgetOptions());
  }

  isWithinBudget(text = ""): boolean {
    return !this.budgetError(text);
  }

  addFiles(files: readonly File[], options?: AddDraftFilesOptions): AddDraftFilesResult {
    if (this.disposed || this.lifetimeSignal.aborted || !files.length) {
      return { added: 0, error: "", rejected: [] };
    }
    const shouldPreupload = options?.preupload !== false;
    const enforceBudget = options?.enforceBudget ?? this.config.enforceBudgetOnAdd ?? false;
    const onAddError = options?.onAddError ?? this.config.onAddError;
    const added: Array<readonly [string, File]> = [];
    const rejected: Array<{ readonly name: string; readonly limitMiB: number }> = [];
    const reportedErrors = new Set<string>();
    let lastError = "";
    const reportError = (message: string) => {
      lastError = message;
      if (!onAddError || reportedErrors.has(message)) return;
      reportedErrors.add(message);
      onAddError(message);
    };

    for (const file of files) {
      const image = isRunImageMime(file.type);
      const limitMiB = image ? DRAFT_IMAGE_LIMIT_MIB : DRAFT_FILE_LIMIT_MIB;
      if (file.size > limitMiB * 1024 * 1024) {
        rejected.push({ name: file.name, limitMiB });
        reportError(t("agent.errors.fileSizeLimitExceeded", { name: file.name, limit: limitMiB }));
        continue;
      }
      if (enforceBudget) {
        const budgetErr = inputBudgetError(
          "",
          [
            ...this.budgetAttachmentEntries(options?.replacing),
            { type: image ? "image" : "file", size: file.size },
          ],
          this.budgetOptions(),
        );
        if (budgetErr) {
          reportError(budgetErr);
          continue;
        }
      }
      const staged = createPendingFileDraft(file);
      if (!staged.ok) continue;
      const replaced = options?.replacing
        ? this.store.attachments.findIndex((item) => item.id === options.replacing)
        : -1;
      if (replaced >= 0) {
        this.removeAttachmentInternal(options!.replacing!, false);
      }
      this.files.set(staged.id, file);
      this.revisionCount += 1;
      this.store.attachments.splice(
        replaced >= 0 ? replaced : this.store.attachments.length,
        0,
        staged.attachment,
      );
      added.push([staged.id, file]);
    }

    if (lastError) {
      this.store.error = lastError;
    } else if (added.length > 0) {
      this.store.error = "";
    }

    if (shouldPreupload && added.length > 0) {
      this.startPendingUploads();
    }
    return { added: added.length, error: lastError, rejected };
  }

  addResourceAttachment(input: ResourceAttachmentInput): boolean {
    if (this.disposed) return false;
    const name = input.name.trim() || t("agent.conversation.fileFallbackName");
    const mimeType = input.mimeType || "";
    const image = isRunImageMime(mimeType);
    const id = crypto.randomUUID();
    const previewFallbackUrl =
      image && input.previewFallbackUrl && input.previewFallbackUrl !== input.previewUrl
        ? input.previewFallbackUrl
        : undefined;
    const video = !image && isPreviewableVideoAttachment(name, mimeType);
    const sizeBytes =
      typeof input.sizeBytes === "number" && Number.isFinite(input.sizeBytes) && input.sizeBytes > 0
        ? input.sizeBytes
        : undefined;
    this.revisionCount += 1;
    this.store.attachments.push({
      id,
      type: image ? "image" : "file",
      name,
      ...(mimeType ? { mimeType } : {}),
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      status: "ready",
      reference: { resourceId: input.resourceId },
      ...(image && input.previewUrl ? { previewUrl: input.previewUrl } : {}),
      ...(previewFallbackUrl ? { previewFallbackUrl } : {}),
      ...(video && input.previewUrl ? { videoPreviewUrl: input.previewUrl } : {}),
    });
    return true;
  }

  addAttachmentReference(input: AttachmentReferenceInput): string {
    const id = input.id || crypto.randomUUID();
    if (this.disposed) return id;
    const preview =
      input.previewUrl || input.previewFallbackUrl
        ? {
            ...(input.previewUrl ? { previewUrl: input.previewUrl } : {}),
            ...(input.previewFallbackUrl ? { previewFallbackUrl: input.previewFallbackUrl } : {}),
          }
        : (this.config.resolveAttachmentPreview?.(input.type, input.attachmentId) ?? {});
    this.revisionCount += 1;
    this.store.attachments.push({
      id,
      type: input.type,
      name: input.name,
      ...(input.mimeType ? { mimeType: input.mimeType } : {}),
      status: "ready",
      reference: { attachmentId: input.attachmentId },
      ...preview,
    });
    return id;
  }

  removeAttachment(id: string): boolean {
    if (this.disposed) return false;
    return this.removeAttachmentInternal(id, true);
  }

  removeAttachmentsById(ids: ReadonlySet<string>): void {
    if (this.disposed || ids.size === 0) return;
    let changed = false;
    for (const id of ids) {
      if (this.removeAttachmentInternal(id, false)) changed = true;
    }
    if (changed && this.store.attachments.length > 0) {
      this.startPendingUploads();
    }
  }

  private removeAttachmentInternal(id: string, resumePending: boolean): boolean {
    const item = this.store.attachments.find((entry) => entry.id === id);
    if (!item) return false;
    this.uploads.get(id)?.controller.abort();
    this.uploads.delete(id);
    this.deferredUploads.delete(id);
    this.files.delete(id);
    this.revisionCount += 1;
    this.store.attachments = this.store.attachments.filter((entry) => entry.id !== id);
    revokeDraftAttachmentUrls(item);
    this.store.error = "";
    if (resumePending && this.store.attachments.length > 0) {
      this.startPendingUploads();
    }
    return true;
  }

  reupload(id: string): { readonly ok: boolean; readonly error: string } {
    if (this.disposed) return { ok: false, error: "" };
    const attachment = this.store.attachments.find((item) => item.id === id);
    if (attachment?.status !== "failed" || !this.files.has(id)) {
      return { ok: false, error: "" };
    }
    const budgetErr = this.budgetError("");
    if (budgetErr) {
      this.store.error = budgetErr;
      return { ok: false, error: budgetErr };
    }
    this.patchAttachment(id, { status: "pending", error: undefined, recovery: undefined });
    this.deferredUploads.delete(id);
    this.startPendingUploads();
    return { ok: true, error: "" };
  }

  replace(id: string, file: File): AddDraftFilesResult {
    if (this.disposed || !this.store.attachments.some((item) => item.id === id)) {
      return { added: 0, error: "", rejected: [] };
    }
    return this.addFiles([file], { replacing: id });
  }

  startPendingUploads(): void {
    if (
      this.disposed ||
      this.lifetimeSignal.aborted ||
      !this.preuploadEnabledFlag ||
      !this.uploadFile ||
      (this.config.canPreupload && !this.config.canPreupload()) ||
      !this.isWithinBudget("")
    ) {
      return;
    }
    for (const [id, file] of this.files) {
      const attachment = this.store.attachments.find((item) => item.id === id);
      if (
        attachment &&
        attachment.status === "pending" &&
        !attachment.reference &&
        !this.uploads.has(id) &&
        !this.deferredUploads.has(id)
      ) {
        this.startPreupload(id, file);
      }
    }
  }

  private startPreupload(id: string, file: File): void {
    if (!this.uploadFile || this.disposed) return;
    this.patchAttachment(id, { status: "uploading", error: undefined, recovery: undefined });
    const task = createDraftUploadTask(this.uploadFile, file, this.lifetimeSignal);
    this.observeUploadTask(id, task);
  }

  private observeUploadTask(id: string, task: DraftUploadTask): void {
    this.uploads.set(id, task);
    void task.promise.then(
      (resourceId) => {
        if (this.uploads.get(id) !== task) return;
        this.uploads.delete(id);
        if (this.disposed || task.controller.signal.aborted) return;
        this.patchAttachment(id, { status: "ready", reference: { resourceId }, error: undefined });
      },
      (error) => {
        if (this.uploads.get(id) !== task) return;
        this.uploads.delete(id);
        if (this.disposed || task.controller.signal.aborted || this.lifetimeSignal.aborted) return;
        const msg = errorMessage(error, t("assistant.errors.dokodUnavailable"));
        this.patchAttachment(id, {
          status: "failed",
          error: msg,
          recovery: uploadRecovery(error, this.files.get(id)),
        });
        this.reselectIfUnreadable(id);
        this.config.onUploadError?.(msg);
      },
    );
  }

  private reselectIfUnreadable(id: string): void {
    const failed = () =>
      this.store.attachments.some((item) => item.id === id && item.recovery === "reupload");
    const file = this.files.get(id);
    if (!file || !failed()) return;
    void onFileUnreadable(file, () => {
      if (failed()) this.patchAttachment(id, { recovery: "reselect" });
    });
  }

  private patchAttachment(id: string, patch: Partial<AttachmentDraft>): void {
    const index = this.store.attachments.findIndex((item) => item.id === id);
    if (index >= 0) {
      this.store.attachments[index] = { ...this.store.attachments[index]!, ...patch };
    }
  }

  private resetFields(): void {
    this.store.text = "";
    this.store.draftMessageQuotes = {};
    this.store.error = "";
    this.pendingQuoteInserts.clear();
    this.deferredUploads.clear();
  }

  private extractSlotState(
    clearPersisted: boolean,
    includePendingQuotes: boolean,
  ): TakenSlotState {
    const text = this.store.text;
    const draftMessageQuotes = filterDraftQuotesForText(
      text,
      this.store.draftMessageQuotes,
      includePendingQuotes ? this.pendingQuoteInserts : undefined,
    );
    const deferredUploads = new Set(this.deferredUploads);
    this.revisionCount += 1;
    const batch = this.takeAttachmentsInternal();
    this.resetFields();
    if (clearPersisted && this.shouldPersist()) {
      clearStoredDraft(this.key, this.accountId);
    }
    return {
      text,
      attachments: batch.attachments,
      files: batch.files,
      uploads: batch.uploads,
      deferredUploads,
      draftMessageQuotes,
    };
  }

  /**
   * Atomically captures the current draft (text, quotes, attachments, File refs, and in-flight uploads)
   * and resets the composer slot for new input without revoking blob URLs or aborting live uploads.
   * With `clearPersisted: false`, a saved slot has the captured text and quotes in storage by the time this returns.
   */
  capture(options?: { readonly clearPersisted?: boolean }): CapturedComposerDraft {
    const clearPersisted = options?.clearPersisted !== false;
    const { deferredUploads: _deferred, ...captured } = this.extractSlotState(clearPersisted, false);
    if (!clearPersisted && this.shouldPersist()) {
      writeStoredDraftNow(this.key, captured.text, captured.draftMessageQuotes, this.accountId);
    }
    return captured;
  }

  /**
   * Restores a failed, canceled, or refused submission into this draft slot, preserving
   * already-uploaded resourceIds, live in-flight uploads, deferred retry guards, blob URLs,
   * and any follow-up text/attachments typed meanwhile.
   */
  prependRestored(restored: RestoredComposerDraft): void {
    if (this.disposed) {
      releaseDraftAttachmentBatch({
        attachments: [...restored.attachments],
        files: new Map(restored.files),
        uploads: new Map(restored.uploads ?? []),
      });
      return;
    }
    const separator = restored.textSeparator ?? "\n";
    const position = restored.textPosition ?? "prepend";
    const parts =
      position === "prepend"
        ? [restored.text, this.store.text]
        : [this.store.text, restored.text];
    const nextText = parts.filter(Boolean).join(separator);
    const hasQuotes = Boolean(restored.quotes && Object.keys(restored.quotes).length > 0);

    const existingIds = new Set(this.store.attachments.map((item) => item.id));
    const preservedUrls = new Set<string>();
    for (const item of this.store.attachments) {
      if (item.previewUrl) preservedUrls.add(item.previewUrl);
      if (item.videoPreviewUrl) preservedUrls.add(item.videoPreviewUrl);
    }
    const hasFailedAttachment =
      restored.deferPendingOnFailure !== false &&
      restored.attachments.some((item) => item.status === "failed");
    const canceled = Boolean(restored.canceled);
    const merged: AttachmentDraft[] = [];
    const tasksToObserve: Array<readonly [string, DraftUploadTask]> = [];
    const adoptedTaskIds = new Set<string>();

    for (const raw of restored.attachments) {
      if (existingIds.has(raw.id)) {
        revokeDraftAttachmentUrls(raw, preservedUrls);
        continue;
      }
      existingIds.add(raw.id);
      if (raw.previewUrl) preservedUrls.add(raw.previewUrl);
      if (raw.videoPreviewUrl) preservedUrls.add(raw.videoPreviewUrl);
      const task = restored.uploads?.get(raw.id);
      const file = restored.files.get(raw.id);
      let next: AttachmentDraft = { ...raw };
      if (next.reference?.attachmentId) {
        next = {
          ...next,
          status: "ready",
          error: undefined,
          ...(this.config.resolveAttachmentPreview?.(next.type, next.reference.attachmentId) ?? {}),
        };
      } else if (next.reference) {
        next = { ...next, status: "ready", error: undefined };
      } else if (task?.resourceId) {
        next = {
          ...next,
          status: "ready",
          reference: { resourceId: task.resourceId },
          error: undefined,
        };
      } else if (canceled) {
        next = { ...next, status: "pending", error: undefined };
        this.deferredUploads.add(next.id);
      } else if (task && !task.controller.signal.aborted && task.error === undefined) {
        restored.uploads?.delete(next.id);
        next = { ...next, status: "uploading", error: undefined };
        tasksToObserve.push([next.id, task]);
        adoptedTaskIds.add(next.id);
      } else if (next.status !== "failed" && task?.error !== undefined) {
        next = {
          ...next,
          status: "failed",
          error: next.error || errorMessage(task.error, t("assistant.errors.dokodUnavailable")),
          recovery: next.recovery ?? uploadRecovery(task.error, file),
        };
      } else {
        if (next.status === "uploading") {
          next = { ...next, status: "pending" };
        }
        if (hasFailedAttachment && next.status === "pending") {
          this.deferredUploads.add(next.id);
        }
      }
      merged.push(next);
      if (file) this.files.set(next.id, file);
    }

    if (restored.uploads) {
      for (const [id, task] of restored.uploads) {
        if (!adoptedTaskIds.has(id) && !task.resourceId) {
          task.controller.abort();
        }
      }
      restored.uploads.clear();
    }

    const textChanged = nextText !== this.store.text;
    if (textChanged || hasQuotes || merged.length > 0) {
      this.revisionCount += 1;
    }
    if (textChanged) {
      this.store.text = nextText;
    }
    if (hasQuotes) {
      this.store.draftMessageQuotes = {
        ...this.store.draftMessageQuotes,
        ...restored.quotes,
      };
    }
    if (merged.length > 0) {
      this.store.attachments =
        position === "prepend"
          ? [...merged, ...this.store.attachments]
          : [...this.store.attachments, ...merged];
    }
    for (const item of merged) this.reselectIfUnreadable(item.id);
    if (restored.persist !== false && this.shouldPersist() && this.store.text.trim()) {
      scheduleStoredDraft(this.key, this.store.text, this.store.draftMessageQuotes, this.accountId);
    }
    for (const [id, task] of tasksToObserve) {
      this.observeUploadTask(id, task);
    }
    if (!canceled) {
      this.startPendingUploads();
    }
  }

  private takeAttachmentsInternal(): DraftAttachmentBatch {
    const attachments = this.store.attachments.map((item) => {
      const task = this.uploads.get(item.id);
      if (!item.reference && task?.resourceId) {
        return { ...item, status: "ready" as const, reference: { resourceId: task.resourceId }, error: undefined };
      }
      return { ...item };
    });
    const uploads = new Map<string, DraftUploadTask>();
    for (const [id, task] of this.uploads) {
      if (!task.resourceId && task.error === undefined && !task.controller.signal.aborted) {
        uploads.set(id, task);
      }
    }
    const batch: DraftAttachmentBatch = {
      attachments,
      files: new Map(this.files),
      uploads,
    };
    this.store.attachments = [];
    this.files.clear();
    this.uploads.clear();
    return batch;
  }

  takeAttachments(): DraftAttachmentBatch {
    this.revisionCount += 1;
    const batch = this.takeAttachmentsInternal();
    this.deferredUploads.clear();
    return batch;
  }

  adoptBatch(
    batch: DraftAttachmentBatch | null | undefined,
    position: "append" | "prepend" = "append",
  ): void {
    if (!batch || this.disposed) {
      releaseDraftAttachmentBatch(batch);
      return;
    }
    this.prependRestored({
      text: "",
      textPosition: position,
      attachments: batch.attachments,
      files: batch.files,
      uploads: batch.uploads,
      deferPendingOnFailure: false,
      persist: false,
    });
  }

  /** @internal Zero-copy extraction for ComposerDraftRegistry.promote(). */
  takeState(clearPersisted = true): TakenSlotState {
    return this.extractSlotState(clearPersisted, true);
  }

  /** @internal Zero-copy merge for ComposerDraftRegistry.promote(). */
  mergeTakenState(
    taken: TakenSlotState,
    options?: Pick<PromoteDraftOptions, "mergeMode" | "separator" | "persist">,
  ): void {
    if (this.disposed) {
      releaseDraftAttachmentBatch({
        attachments: taken.attachments,
        files: taken.files,
        uploads: taken.uploads,
      });
      return;
    }
    for (const id of taken.deferredUploads) {
      this.deferredUploads.add(id);
    }
    this.prependRestored({
      text: taken.text,
      textPosition: options?.mergeMode === "prepend" ? "prepend" : "append",
      textSeparator: options?.separator ?? "\n\n",
      attachments: taken.attachments,
      files: taken.files,
      uploads: taken.uploads,
      quotes: taken.draftMessageQuotes,
      deferPendingOnFailure: false,
      persist: options?.persist !== false,
    });
  }

  clear(options?: { readonly clearPersisted?: boolean }): void {
    this.revisionCount += 1;
    releaseDraftAttachmentBatch(this.takeAttachmentsInternal());
    this.resetFields();
    if (options?.clearPersisted && this.shouldPersist()) {
      clearStoredDraft(this.key, this.accountId);
    }
  }

  flush(): void {
    if (this.shouldPersist()) {
      flushStoredDraft(this.key, this.accountId);
    }
  }

  dispose(options?: { readonly clearPersisted?: boolean }): void {
    if (this.disposed) return;
    if (options?.clearPersisted) {
      if (this.shouldPersist()) {
        clearStoredDraft(this.key, this.accountId);
      }
    } else {
      this.flush();
    }
    this.disposed = true;
    releaseDraftAttachmentBatch(this.takeAttachmentsInternal());
    this.resetFields();
  }
}

/**
 * Account-scoped registry holding composer draft slots under one lifecycle and one bounded uploader.
 * Treats slot keys as opaque strings; callers inject per-slot policy via `resolveSlotConfig` or `get(key, config)`.
 */
export class ComposerDraftRegistry<K extends string = DraftKey>
  implements ComposerDraftRegistryHandle<K>
{
  private readonly slots = new Map<K, ComposerDraftStore<K>>();
  private readonly preuploadEnabledByKey = new Map<K, boolean>();
  private readonly accountId: string;
  private readonly uploadFile: AccountFileUploader | undefined;
  private readonly lifetimeSignal: AbortSignal;
  private readonly defaultOnUploadError: ((message: string) => void) | undefined;
  private readonly resolveSlotConfig:
    | ((key: K) => ComposerDraftSlotConfig | undefined)
    | undefined;
  private disposed = false;

  constructor(options: {
    readonly accountId?: string;
    readonly uploadFile?: AccountFileUploader;
    readonly lifetimeSignal: AbortSignal;
    readonly onUploadError?: (message: string) => void;
    readonly resolveSlotConfig?: (key: K) => ComposerDraftSlotConfig | undefined;
  }) {
    this.accountId = options.accountId ?? "";
    this.uploadFile = options.uploadFile ? createBoundedFileUploader(options.uploadFile) : undefined;
    this.lifetimeSignal = options.lifetimeSignal;
    this.defaultOnUploadError = options.onUploadError;
    this.resolveSlotConfig = options.resolveSlotConfig;
  }

  get(key: K, config?: ComposerDraftSlotConfig): ComposerDraftStore<K> {
    let slot = this.slots.get(key);
    if (!slot) {
      const resolved = this.resolveSlotConfig?.(key);
      const preuploadOverride = this.preuploadEnabledByKey.get(key);
      const mergedConfig: ComposerDraftSlotConfig | undefined =
        resolved || preuploadOverride !== undefined || this.defaultOnUploadError !== undefined || config
          ? {
              ...(this.defaultOnUploadError ? { onUploadError: this.defaultOnUploadError } : {}),
              ...resolved,
              ...(preuploadOverride !== undefined ? { preuploadEnabled: preuploadOverride } : {}),
              ...config,
            }
          : undefined;
      slot = new ComposerDraftStore(key, {
        accountId: this.accountId,
        uploadFile: this.uploadFile,
        lifetimeSignal: this.lifetimeSignal,
        config: mergedConfig,
      });
      this.slots.set(key, slot);
    } else if (config) {
      slot.configure(config);
    }
    return slot;
  }

  peek(key: K): ComposerDraftStore<K> | undefined {
    return this.slots.get(key);
  }

  hasContent(key: K): boolean {
    return this.slots.get(key)?.hasContent() ?? false;
  }

  setPreuploadEnabled(key: K, enabled: boolean): void {
    if (this.disposed) return;
    this.preuploadEnabledByKey.set(key, enabled);
    const slot = this.slots.get(key);
    if (slot) slot.setPreuploadEnabled(enabled);
  }

  /**
   * Zero-copy O(1) promotion of a draft slot (text, quotes, attachments, File refs,
   * blob preview URLs, and live in-flight upload tasks) from `fromKey` to `toKey`.
   */
  promote(fromKey: K, toKey: K, options?: PromoteDraftOptions): boolean {
    if (this.disposed || fromKey === toKey) return false;
    const from = this.get(fromKey);
    const moves = from.hasContent();
    if (moves) this.get(toKey).mergeTakenState(from.takeState(true), options);
    if (options?.disposeSource) this.disposeSlot(fromKey, { clearPersisted: true });
    return moves;
  }

  clearSlot(key: K, options?: { readonly clearPersisted?: boolean }): void {
    const slot = this.slots.get(key);
    if (slot) {
      slot.clear(options);
    } else if (options?.clearPersisted) {
      clearStoredDraft(key, this.accountId);
    }
  }

  disposeSlot(key: K, options?: { readonly clearPersisted?: boolean }): void {
    const slot = this.slots.get(key);
    if (slot) {
      this.slots.delete(key);
      slot.dispose(options);
    } else if (options?.clearPersisted) {
      clearStoredDraft(key, this.accountId);
    }
  }

  disposeSlotsByPrefix(prefix: string, options?: { readonly clearPersisted?: boolean }): void {
    for (const [key, slot] of [...this.slots.entries()]) {
      if (!key.startsWith(prefix)) continue;
      this.slots.delete(key);
      slot.dispose(options);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const slot of this.slots.values()) {
      slot.dispose();
    }
    this.slots.clear();
    this.preuploadEnabledByKey.clear();
  }
}
