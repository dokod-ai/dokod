import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import { t } from "../../../i18n";
import { standaloneHtmlLogicalUrl } from "../../../shared/htmlPreview";
import type {
  CompanionSidebarContent,
  CompanionSidebarScopeKey,
  ICompanionSidebar,
} from "../../companion-sidebar/contract";
import { isPreviewImageResource } from "../../drive/contract";
import {
  ATTACHMENT_SIDEBAR_KIND,
  DRIVE_ITEM_SIDEBAR_KIND,
  IMAGE_URL_SIDEBAR_KIND,
  NEW_TAB_SIDEBAR_KIND,
  type NewTabDestination,
  type PreviewTab,
  WEBSITE_SIDEBAR_KIND,
  previewTabKey,
  previewTabKeyOf,
  type AttachmentSidebarPayload,
  type DriveItemSidebarPayload,
  type ImageUrlSidebarPayload,
  type IWebPreview,
  type PreviewQuotePayload,
  type PreviewSaveInboxExcerptInput,
  type PreviewSelectionHost,
  type PreviewTabFacts,
  type PreviewTabFiles,
  type PreviewTextLocate,
  type SidebarAttachmentResolver,
  type SidebarCiteTarget,
  type WebsitePreviewContext,
  type WebsiteSidebarPayload,
} from "../contract";
import type { PreviewTabs } from "./previewTabs";

interface PreviewEntryBinding {
  readonly resolver?: SidebarAttachmentResolver;
  readonly onCite?: (target: SidebarCiteTarget) => void;
}

interface UrlFrameVersionEntry {
  version: number;
  refCount: number;
}

/** Domain service for opening and managing web, attachment, and image items in the companion sidebar. */
export class WebPreviewService implements IWebPreview {
  readonly _serviceBrand = undefined;
  private readonly bindings = new Map<number, PreviewEntryBinding>();
  private readonly urlFrameVersions = new Map<string, UrlFrameVersionEntry>();
  private nextBindingId = 1;
  private nextFrameVersion = 1;
  private nextLocateRevision = 0;
  private readonly releaseDiscardSub: () => void;
  private tabFiles: PreviewTabFiles | null = null;
  private selectionHost: PreviewSelectionHost | null = null;
  private destination?: NewTabDestination;
  private disposed = false;

  constructor(
    private readonly origin: string,
    private readonly sidebar: ICompanionSidebar,
    private readonly previewTabs: PreviewTabs,
  ) {
    this.releaseDiscardSub = this.sidebar.onContentDiscarded((content, scopeKey) => {
      if (content.kind === WEBSITE_SIDEBAR_KIND) {
        if (scopeKey) {
          this.releaseUrlFrameVersion(`${scopeKey}\0${content.key}`);
        }
        return;
      }
      if (content.kind !== ATTACHMENT_SIDEBAR_KIND && content.kind !== IMAGE_URL_SIDEBAR_KIND) return;
      const bindingId = (content.payload as { readonly bindingId?: number } | null)?.bindingId;
      if (typeof bindingId === "number") {
        this.bindings.delete(bindingId);
      }
    });
  }

  get tabs() {
    return this.previewTabs.store;
  }

  bindTabFiles(files: PreviewTabFiles): void {
    this.tabFiles = files;
  }

  bindSelectionHost(host: PreviewSelectionHost | null): void {
    this.selectionHost = host;
  }

  canQuoteIn(scopeKey: CompanionSidebarScopeKey): boolean {
    if (this.disposed || !scopeKey) return false;
    return this.selectionHost?.canQuoteIn(scopeKey) ?? false;
  }

  insertQuoteIn(
    scopeKey: CompanionSidebarScopeKey,
    payload: PreviewQuotePayload,
    options?: { readonly label?: string },
  ): boolean {
    if (this.disposed || !scopeKey) return false;
    return this.selectionHost?.insertQuoteIn(scopeKey, payload, options) ?? false;
  }

  canSaveExcerptToInbox(): boolean {
    if (this.disposed) return false;
    return Boolean(this.selectionHost?.saveExcerptToInbox);
  }

  saveExcerptToInbox(input: PreviewSaveInboxExcerptInput): boolean {
    if (this.disposed || !this.selectionHost?.saveExcerptToInbox) return false;
    return this.selectionHost.saveExcerptToInbox(input) !== false;
  }

  private buildLocate(
    locate?: { readonly text: string; readonly location?: string },
  ): PreviewTextLocate | undefined {
    const text = locate?.text.trim();
    if (!text) return undefined;
    return {
      text,
      ...(locate?.location?.trim() ? { location: locate.location.trim() } : {}),
      revision: ++this.nextLocateRevision,
    };
  }

  async prefetchTabAttachment(id: string) {
    if (this.disposed || !this.tabFiles) return null;
    return this.tabFiles.resolver.prefetchContent(id);
  }

  newTab(scopeKey: string): void {
    this.showBlank(scopeKey, crypto.randomUUID());
  }

  private showBlank(scopeKey: string, id: string): void {
    const kind = NEW_TAB_SIDEBAR_KIND;
    if (this.sidebar.open(scopeKey, { kind, key: id, payload: id, tabbed: true })) {
      this.previewTabs.record(scopeKey, { kind, id, name: "", mimeType: "", afterBrowser: "end" });
    }
  }

  // Catalog openers synchronously register the panel, before any file data arrives.
  fillTab(destination: NewTabDestination, open: () => void): void {
    const previous = this.destination;
    this.destination = destination;
    try {
      open();
    } finally {
      this.destination = previous;
    }
  }

  private recordTab(scopeKey: string, tab: PreviewTab): void {
    this.previewTabs.record(scopeKey, tab, this.destination);
  }

  openTab(scopeKey: CompanionSidebarScopeKey, key: string, options?: { opener?: HTMLElement | null }): void {
    const tab = this.previewTabs.find(scopeKey, key);
    if (!tab || (this.sidebar.isOpenFor(scopeKey) && previewTabKeyOf(this.sidebar.store.content) === key)) return;
    const { id, name, mimeType, annotationContext } = tab;
    const { opener } = options ?? {};
    if (tab.kind === NEW_TAB_SIDEBAR_KIND) {
      this.showBlank(scopeKey, id);
    } else if (tab.kind === IMAGE_URL_SIDEBAR_KIND) {
      this.openImageUrl({
        scopeKey, url: id, name, annotationContext, opener,
        onCite: tab.canCite ? this.tabFiles?.citeIn(scopeKey) : undefined,
      });
    } else if (tab.kind === WEBSITE_SIDEBAR_KIND) {
      this.open(id, scopeKey, { annotationContext, opener });
    } else if (tab.kind === DRIVE_ITEM_SIDEBAR_KIND) {
      this.openDriveItem({ scopeKey, itemId: id, name, mimeType, annotationContext, opener });
    } else if (this.tabFiles) {
      this.openAttachment({
        scopeKey,
        attachmentId: id,
        name,
        mimeType,
        resolver: this.tabFiles.resolver,
        onCite: tab.canCite ? this.tabFiles.citeIn(scopeKey) : undefined,
        canSaveToDrive: tab.canSaveToDrive,
        annotationContext,
        opener,
      });
    }
  }

  closeTab(scopeKey: CompanionSidebarScopeKey, key: string, fallback?: CompanionSidebarContent | null): void {
    const tab = this.previewTabs.find(scopeKey, key);
    if (!tab) return;
    const { content } = this.sidebar.store;
    const onScreen = this.sidebar.isOpenFor(scopeKey) && previewTabKeyOf(content) === key;
    const next = this.previewTabs.remove(scopeKey, key);
    if (onScreen && next) this.openTab(scopeKey, previewTabKey(next));
    else if (onScreen && fallback) this.sidebar.open(scopeKey, fallback);
    this.sidebar.remove(scopeKey, {
      kind: tab.kind,
      key: tab.kind === DRIVE_ITEM_SIDEBAR_KIND ? `drive:${tab.id}` : tab.id,
    });
    // The catalog of the conversation is no reason to stay once nothing is open.
    if (!next && !fallback && content === null && this.sidebar.isOpenFor(scopeKey)) this.sidebar.close();
  }

  describeTab(scopeKey: CompanionSidebarScopeKey, key: string, facts: PreviewTabFacts): void {
    // Only images explicitly opened in a new tab keep their slot when metadata arrives.
    if (isPreviewImageResource(facts.name, facts.mimeType) && this.previewTabs.find(scopeKey, key)?.afterBrowser === undefined) {
      this.previewTabs.remove(scopeKey, key);
    } else this.previewTabs.describe(scopeKey, key, facts);
  }

  verifyTabMacPath(attachmentId: string, options?: { readonly forceRefresh?: boolean }): void {
    if (this.disposed || !attachmentId || !this.tabFiles) return;
    if (!options?.forceRefresh) {
      const verified = this.tabFiles.verifiedMacPathOf?.(attachmentId);
      if (verified) {
        this.previewTabs.setVerifiedMacPath(attachmentId, verified);
        return;
      }
    }
    const verify = this.tabFiles.verifyMacPath;
    if (!verify) return;
    void verify(attachmentId, options)
      .then((path) => {
        if (!this.disposed) this.previewTabs.setVerifiedMacPath(attachmentId, path);
      })
      .catch(() => undefined);
  }

  attachmentSourceIsCloud(attachmentId: string, threadId?: string): boolean | undefined {
    if (this.disposed || !attachmentId) return undefined;
    return this.tabFiles?.sourceIsCloudOf?.(attachmentId, threadId);
  }

  toggleOpened(
    scopeKey: CompanionSidebarScopeKey,
    options?: { opener?: HTMLElement | null; fallback?: CompanionSidebarContent | null },
  ): void {
    const { opener, fallback } = options ?? {};
    const { content } = this.sidebar.store;
    if (this.sidebar.isOpenFor(scopeKey) && (!content || content.tabbed)) {
      this.sidebar.close({ restoreFocus: true });
      return;
    }
    const selected = this.previewTabs.selected(scopeKey);
    const lastShown = previewTabKeyOf(content);
    if (
      content?.tabbed &&
      ((lastShown && this.previewTabs.find(scopeKey, lastShown)) || (content.kind === fallback?.kind && content.key === fallback.key))
    ) {
      this.sidebar.show(scopeKey, { opener });
    } else if (selected) {
      this.openTab(scopeKey, previewTabKey(selected), { opener });
    } else if (fallback) {
      this.sidebar.open(scopeKey, fallback, { opener });
    }
  }

  private releaseUrlFrameVersion(versionKey: string): void {
    const existing = this.urlFrameVersions.get(versionKey);
    if (!existing) return;
    existing.refCount -= 1;
    if (existing.refCount <= 0) {
      this.urlFrameVersions.delete(versionKey);
    }
  }

  private allocateBinding(binding: PreviewEntryBinding): number {
    const bindingId = this.nextBindingId++;
    this.bindings.set(bindingId, binding);
    return bindingId;
  }

  attachmentResolverFor(bindingId: number): SidebarAttachmentResolver | null {
    return this.bindings.get(bindingId)?.resolver ?? null;
  }

  open(
    raw: string,
    scopeKey: CompanionSidebarScopeKey,
    options?: { annotationContext?: WebsitePreviewContext | null; opener?: HTMLElement | null },
  ): string | null {
    if (this.disposed || !scopeKey || this.sidebar.store.scopeKey !== scopeKey) {
      return t("workspaces.preview.service.threadSwitched");
    }
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return t("workspaces.preview.service.invalidHttpsUrl");
    }
    if (url.protocol !== "https:" || url.username || url.password) {
      return t("workspaces.preview.service.invalidHttpsUrl");
    }
    if (url.origin === this.origin) {
      return t("workspaces.preview.service.sameOriginDisallowed");
    }
    const versionKey = `${scopeKey}\0${url.href}`;
    const existingFrame = this.urlFrameVersions.get(versionKey);
    const frameVersion = existingFrame ? existingFrame.version : this.nextFrameVersion++;
    if (existingFrame) {
      existingFrame.refCount += 1;
    } else {
      this.urlFrameVersions.set(versionKey, { version: frameVersion, refCount: 1 });
    }
    const payload: WebsiteSidebarPayload = {
      url: url.href,
      logicalUrl: url.origin + url.pathname,
      frameVersion,
      annotationContext: options?.annotationContext,
    };
    const opened = this.sidebar.open(
      scopeKey,
      { kind: WEBSITE_SIDEBAR_KIND, key: url.href, payload, tabbed: true },
      { opener: options?.opener },
    );
    if (!opened) {
      this.releaseUrlFrameVersion(versionKey);
      return t("workspaces.preview.service.threadSwitched");
    }
    this.recordTab(scopeKey, {
      kind: WEBSITE_SIDEBAR_KIND,
      id: url.href,
      name: "",
      mimeType: "",
      annotationContext: options?.annotationContext,
    });
    return null;
  }

  openAttachment(input: {
    scopeKey: CompanionSidebarScopeKey;
    attachmentId: string;
    name: string;
    mimeType?: string;
    resolver: SidebarAttachmentResolver;
    opener?: HTMLElement | null;
    onCite?: (target: SidebarCiteTarget) => void;
    canSaveToDrive?: boolean;
    annotationContext?: WebsitePreviewContext | null;
    locate?: { readonly text: string; readonly location?: string };
  }): void {
    if (this.disposed || !input.scopeKey || this.sidebar.store.scopeKey !== input.scopeKey) return;
    const bindingId = this.allocateBinding({
      resolver: input.resolver,
      onCite: input.onCite,
    });
    const unlistedImage = isPreviewImageResource(input.name, input.mimeType) && !this.destination &&
      !this.previewTabs.find(input.scopeKey, previewTabKey({ kind: ATTACHMENT_SIDEBAR_KIND, id: input.attachmentId }));
    const displayName = input.name || t("workspaces.preview.attachmentFallbackName");
    const mimeType = input.mimeType ?? "";
    const locate = this.buildLocate(input.locate);
    const payload: AttachmentSidebarPayload = {
      bindingId,
      attachmentId: input.attachmentId,
      name: displayName,
      mimeType,
      logicalUrl: isWorkspaceHtmlFile(displayName, mimeType)
        ? standaloneHtmlLogicalUrl(displayName, this.origin)
        : "",
      canCite: Boolean(input.onCite),
      canSaveToDrive: input.canSaveToDrive,
      annotationContext: input.annotationContext,
      ...(locate ? { locate } : {}),
    };
    const opened = this.sidebar.open(
      input.scopeKey,
      { kind: ATTACHMENT_SIDEBAR_KIND, key: input.attachmentId, payload, tabbed: !unlistedImage },
      { opener: input.opener },
    );
    if (!opened) {
      this.bindings.delete(bindingId);
      return;
    }
    if (!unlistedImage) {
      this.recordTab(input.scopeKey, {
        kind: ATTACHMENT_SIDEBAR_KIND,
        id: input.attachmentId,
        name: input.name,
        mimeType,
        canCite: payload.canCite,
        canSaveToDrive: input.canSaveToDrive,
        annotationContext: input.annotationContext,
      });
      if (!isPreviewImageResource(input.name, mimeType)) this.verifyTabMacPath(input.attachmentId);
    }
    void input.resolver.prepare(input.attachmentId);
  }

  openDriveItem(input: {
    scopeKey: CompanionSidebarScopeKey;
    itemId: string;
    name: string;
    mimeType?: string;
    opener?: HTMLElement | null;
    annotationContext?: WebsitePreviewContext | null;
    locate?: { readonly text: string; readonly location?: string };
  }): void {
    const itemId = input.itemId.trim();
    if (this.disposed || !itemId || !input.scopeKey || this.sidebar.store.scopeKey !== input.scopeKey) return;
    const locate = this.buildLocate(input.locate);
    const payload: DriveItemSidebarPayload = {
      itemId,
      name: input.name || t("workspaces.preview.attachmentFallbackName"),
      mimeType: input.mimeType ?? "",
      annotationContext: input.annotationContext,
      ...(locate ? { locate } : {}),
    };
    const unlistedImage = isPreviewImageResource(input.name, input.mimeType) && !this.destination &&
      !this.previewTabs.find(input.scopeKey, previewTabKey({ kind: DRIVE_ITEM_SIDEBAR_KIND, id: itemId }));
    const opened = this.sidebar.open(
      input.scopeKey,
      { kind: DRIVE_ITEM_SIDEBAR_KIND, key: `drive:${itemId}`, payload, tabbed: !unlistedImage },
      { opener: input.opener },
    );
    if (!opened || unlistedImage) return;
    this.recordTab(input.scopeKey, {
      kind: DRIVE_ITEM_SIDEBAR_KIND,
      id: itemId,
      name: input.name,
      mimeType: payload.mimeType,
      annotationContext: input.annotationContext,
    });
  }

  openArtifactOrigin(input: {
    readonly kind: "attachment" | "drive-item";
    readonly id: string;
    readonly name?: string;
    readonly mimeType?: string;
    readonly locate?: { readonly text: string; readonly location?: string };
  }): boolean {
    const id = input.id.trim();
    const scopeKey = this.sidebar.store.scopeKey;
    if (this.disposed || !id || !scopeKey) return false;
    if (input.kind === "drive-item") {
      const tab = this.previewTabs.find(scopeKey, previewTabKey({ kind: DRIVE_ITEM_SIDEBAR_KIND, id }));
      this.openDriveItem({
        scopeKey,
        itemId: id,
        name: tab?.name || input.name || "",
        mimeType: tab?.mimeType || input.mimeType || "",
        annotationContext: tab?.annotationContext,
        locate: input.locate,
      });
      return true;
    }
    const current = this.sidebar.store.content;
    if (
      current?.kind === ATTACHMENT_SIDEBAR_KIND &&
      (current.payload as AttachmentSidebarPayload).attachmentId === id
    ) {
      const payload = current.payload as AttachmentSidebarPayload;
      if (this.bindings.has(payload.bindingId)) {
        const locate = this.buildLocate(input.locate);
        const updated = this.sidebar.update(scopeKey, {
          ...current,
          payload: { ...payload, ...(locate ? { locate } : {}) },
        });
        if (updated) {
          this.sidebar.show(scopeKey);
          return true;
        }
      }
    }
    if (!this.tabFiles) return false;
    const tab = this.previewTabs.find(scopeKey, previewTabKey({ kind: ATTACHMENT_SIDEBAR_KIND, id }));
    const peeked = this.tabFiles.resolver.peekContent(id);
    this.openAttachment({
      scopeKey,
      attachmentId: id,
      name: tab?.name || peeked?.fileName || input.name || "",
      mimeType: tab?.mimeType || peeked?.mimeType || input.mimeType || "",
      resolver: this.tabFiles.resolver,
      onCite: tab?.canCite ? this.tabFiles.citeIn(scopeKey) : undefined,
      canSaveToDrive: tab?.canSaveToDrive,
      annotationContext: tab?.annotationContext,
      locate: input.locate,
    });
    return true;
  }

  openImageUrl(input: {
    scopeKey: CompanionSidebarScopeKey;
    url: string;
    name: string;
    opener?: HTMLElement | null;
    onCite?: (target: SidebarCiteTarget) => void;
    annotationContext?: WebsitePreviewContext | null;
  }): void {
    if (this.disposed || !input.scopeKey || this.sidebar.store.scopeKey !== input.scopeKey) return;
    const raw = input.url.trim();
    if (!raw) return;
    let safeUrl = raw;
    if (!/^data:image\//iu.test(raw) && !raw.startsWith("blob:")) {
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        return;
      }
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return;
      safeUrl = parsed.href;
    }
    const bindingId = this.allocateBinding({
      onCite: input.onCite,
    });
    const payload: ImageUrlSidebarPayload = {
      bindingId,
      url: safeUrl,
      name: input.name || t("workspaces.preview.imageFallbackName"),
      canCite: Boolean(input.onCite),
      annotationContext: input.annotationContext,
    };
    const kind = IMAGE_URL_SIDEBAR_KIND;
    const tabbed = Boolean(this.destination || this.previewTabs.find(input.scopeKey, previewTabKey({ kind, id: safeUrl })));
    const opened = this.sidebar.open(
      input.scopeKey,
      { kind, key: safeUrl, payload, tabbed },
      { opener: input.opener },
    );
    if (!opened) {
      this.bindings.delete(bindingId);
    } else if (tabbed) {
      this.recordTab(input.scopeKey, {
        kind, id: safeUrl, name: payload.name, mimeType: "image/*",
        annotationContext: payload.annotationContext, canCite: payload.canCite,
      });
    }
  }

  cite(overrides?: { name?: string; mimeType?: string }): boolean {
    if (this.disposed || !this.sidebar.store.open) return false;
    const current = this.sidebar.store.content;
    if (!current) return false;
    if (current.kind === ATTACHMENT_SIDEBAR_KIND) {
      const payload = current.payload as AttachmentSidebarPayload;
      const handler = this.bindings.get(payload.bindingId)?.onCite;
      if (!handler || !payload.attachmentId) return false;
      handler({
        kind: "attachment",
        attachmentId: payload.attachmentId,
        name: overrides?.name?.trim() || payload.name,
        mimeType: overrides?.mimeType?.trim() || payload.mimeType || undefined,
      });
      return true;
    }
    if (current.kind === IMAGE_URL_SIDEBAR_KIND) {
      const payload = current.payload as ImageUrlSidebarPayload;
      const handler = this.bindings.get(payload.bindingId)?.onCite;
      if (!handler || !payload.url) return false;
      handler({
        kind: "image-url",
        url: payload.url,
        name: overrides?.name?.trim() || payload.name,
      });
      return true;
    }
    return false;
  }

  frameVersion(scopeKey: CompanionSidebarScopeKey, payload: WebsiteSidebarPayload): number {
    // Always read: the sidebar renders again only for the fields that a render has read.
    const opened = payload.frameVersion;
    return this.urlFrameVersions.get(`${scopeKey}\0${payload.url}`)?.version ?? opened;
  }

  reload(): void {
    if (this.disposed) return;
    const scopeKey = this.sidebar.store.scopeKey;
    const current = this.sidebar.store.content;
    if (!scopeKey || !current) return;
    if (current.kind === WEBSITE_SIDEBAR_KIND) {
      const payload = current.payload as WebsiteSidebarPayload;
      const frameVersion = this.nextFrameVersion++;
      const versionKey = `${scopeKey}\0${payload.url}`;
      const existingFrame = this.urlFrameVersions.get(versionKey);
      if (existingFrame) {
        existingFrame.version = frameVersion;
      } else {
        this.urlFrameVersions.set(versionKey, { version: frameVersion, refCount: 1 });
      }
      this.sidebar.update(scopeKey, {
        ...current,
        payload: { ...payload, frameVersion },
      });
      return;
    }
    if (current.kind === ATTACHMENT_SIDEBAR_KIND) {
      const payload = current.payload as AttachmentSidebarPayload;
      const resolver = this.attachmentResolverFor(payload.bindingId);
      if (payload.attachmentId && resolver) {
        void resolver.prepare(payload.attachmentId, { forceRefresh: true });
      }
    }
  }

  dispose(): void {
    this.releaseDiscardSub();
    this.bindings.clear();
    this.urlFrameVersions.clear();
    this.disposed = true;
  }
}
