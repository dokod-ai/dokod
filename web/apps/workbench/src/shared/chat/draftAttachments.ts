import {
  ComposerDraftStore,
  type AccountFileUploader,
  type AttachmentDraft,
  type DraftAttachmentBatch,
} from "./composerDraftStore";

export {
  BOOT_PREVIEW_DRAFT_KEY,
  ComposerDraftRegistry,
  ComposerDraftStore,
  MAX_CONCURRENT_DRAFT_UPLOADS,
  ROUTER_SETUP_DRAFT_KEY,
  buildInputBlocksFromAttachments,
  checkAccountDraftBudget,
  createBoundedFileUploader,
  createDraftUploadTask,
  ensureDraftAttachmentsUploaded,
  matterDraftKey,
  onFileUnreadable,
  releaseDraftAttachmentBatch,
  revokeDraftAttachmentUrls,
  routerDraftKey,
  sharedDraftFileUploader,
  threadDraftKey,
  toPendingDraftAttachments,
  uploadRecovery,
  type AccountFileUploader,
  type AddDraftFilesOptions,
  type AddDraftFilesResult,
  type AttachmentDraft,
  type AttachmentRecovery,
  type CapturedComposerDraft,
  type ComposerDraftHandle,
  type ComposerDraftRegistryHandle,
  type ComposerDraftSlotConfig,
  type ComposerDraftSnapshot,
  type ComposerDraftState,
  type DraftAttachmentBatch,
  type DraftAttachmentReference,
  type DraftKey,
  type DraftUploadTask,
  type PromoteDraftOptions,
  type ResourceAttachmentInput,
  type RestoredComposerDraft,
} from "./composerDraftStore";

/**
 * Narrow attachment-only view over `ComposerDraftStore` for standalone callers/tests.
 */
export class DraftAttachmentStore {
  private readonly inner: ComposerDraftStore;

  constructor(
    uploadFile: AccountFileUploader | undefined,
    lifetimeSignal: AbortSignal,
    onAddError?: (message: string) => void,
  ) {
    this.inner = new ComposerDraftStore("", {
      uploadFile,
      lifetimeSignal,
      config: {
        reserveRouterEnvelope: true,
        enforceBudgetOnAdd: true,
        onAddError,
        preuploadEnabled: Boolean(uploadFile),
        persist: false,
      },
    });
  }

  get store(): { attachments: AttachmentDraft[] } {
    return this.inner.store;
  }

  hasContent(): boolean {
    return this.inner.hasAttachments();
  }

  localFile(id: string): File | undefined {
    return this.inner.localFile(id);
  }

  addFiles(
    files: readonly File[],
    options?: { readonly preupload?: boolean; readonly enforceBudget?: boolean; readonly replacing?: string },
  ): void {
    this.inner.addFiles(files, options);
  }

  reupload(id: string): void {
    this.inner.reupload(id);
  }

  replace(id: string, file: File): void {
    this.inner.replace(id, file);
  }

  remove(id: string): void {
    this.inner.removeAttachment(id);
  }

  take(): DraftAttachmentBatch {
    return this.inner.takeAttachments();
  }

  restore(batch: DraftAttachmentBatch | null | undefined): void {
    this.inner.adoptBatch(batch, "prepend");
  }

  clear(): void {
    this.inner.clear();
  }

  dispose(): void {
    this.inner.dispose();
  }
}
