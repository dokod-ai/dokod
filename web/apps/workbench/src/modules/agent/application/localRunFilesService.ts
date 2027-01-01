import { evictDecodedImage, markImageDecoded } from "../../../shared/chat/imagePreloadCache";
import { resolveMarkdownMediaKind } from "../../../shared/chat/markdownPlugins";
import { desktopRunFilesBridge, type DesktopRunFilesBridge } from "../../../shared/desktopRunFiles";
import { holdLocalFileContent, releaseLocalFileContent } from "../../../shared/fileContentPreloadCache";
import type { LocalRunFilesService as LocalRunFilesContract, RunOutputFile } from "../contract";
import type { AttachmentDelivery } from "../domain/attachmentDelivery";
import { newLocalRunFileId } from "../domain/localRunFile";

export type LocalRunFileContent = {
  readonly url: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: string;
  readonly width?: number;
  readonly height?: number;
};

/** What a view of an upload needs to know besides its content. */
interface UploadDetails {
  readonly resourceId?: string;
  readonly threadId?: string;
  readonly durationMs?: number;
  readonly documentTitle?: string;
}
type LinkedUpload = RunOutputFile & UploadDetails;

/** This Mac's copy under the name and type of its upload. */
export type LocalUploadContent = LocalRunFileContent & UploadDetails & { readonly screenshotAttachmentId?: string };

interface Entry {
  readonly key: string;
  readonly request: { readonly threadId: string; readonly messageId: string; readonly path: string };
  refs: number;
  /** The first look for the file. */
  found: Promise<void> | null;
  attempt: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** Null until the desktop client confirmed the file, and again once it cannot be read. */
  file: RunOutputFile | null;
  content: LocalRunFileContent | null;
  body: Blob | null;
  /** Of what was read, once an upload is compared with it. */
  sha256: Promise<string> | null;
  /** Made for an SVG's first download, whose address to be drawn cannot be saved. */
  downloadUrl: string;
  reading: Promise<LocalRunFileContent> | null;
}

/** An upload this Mac may still hold the same file of. */
interface UploadLink {
  readonly upload: LinkedUpload;
  readonly entry: Entry;
  /** This page showed the file before its upload was done, and goes on doing so without comparing them. */
  readonly shown: boolean;
  content: LocalUploadContent | null;
  ready: Promise<LocalUploadContent | null> | null;
}

/** The Server may be out of reach for a moment; a file it did not confirm is never asked for again. */
const RETRY_MS = [3_000, 10_000, 30_000];
/** Files no card shows any more stay for a scroll back, up to this much. */
const MAX_IDLE_BYTES = 200 * 1024 * 1024;
/** An upload is shown instead when finding and reading this Mac's copy takes longer. */
export const LOCAL_COPY_WAIT_MS = 1_500;
/** Where paths of files on this Mac used to be kept. */
const FORMER_DIGESTED_KEY = "dokod.localRunFiles.digested";

/**
 * Files replies delivered from this Mac, shown before their upload is done and in place of it
 * afterwards. The desktop client decides which files these are; without it, or on another
 * computer, there are none.
 */
export class LocalRunFilesService implements LocalRunFilesContract {
  private readonly entries = new Map<string, Entry>();
  private readonly byId = new Map<string, Entry>();
  private readonly links = new Map<string, UploadLink>();
  /** Uploads that are shown themselves for as long as this page is open. */
  private readonly refused = new Set<string>();
  private readonly listeners = new Set<() => void>();
  /** Null until the desktop client answered; empty when it knows of none. */
  private thisComputerId: string | null = null;
  private disposed = false;

  constructor(private readonly bridge: () => DesktopRunFilesBridge | null = desktopRunFilesBridge) {
    try {
      localStorage.removeItem(FORMER_DIGESTED_KEY);
    } catch {
      // Nothing could be kept there either.
    }
    void this.bridge()?.computerId().then(
      (id) => { this.thisComputerId = id ?? ""; },
      () => { this.thisComputerId = ""; },
    );
  }

  file(threadId: string, messageId: string, path: string): RunOutputFile | null {
    return this.entries.get(entryKey(threadId, messageId, path))?.file ?? null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  watch(threadId: string, messageId: string, path: string): () => void {
    if (this.disposed || !this.bridge()) return () => {};
    const entry = this.entry(threadId, messageId, path);
    entry.found ??= this.find(entry);
    return this.hold(entry);
  }

  /** Only notes the pair, so a card can call it while it renders. */
  link(upload: RunOutputFile, at: AttachmentDelivery): void {
    if (!this.canLink(upload.attachmentId)) return;
    if (this.thisComputerId && at.computerId !== this.thisComputerId) return;
    const entry = this.entry(at.threadId, at.messageId, at.path);
    this.links.set(upload.attachmentId, {
      upload,
      entry,
      shown: Boolean(entry.content ?? entry.reading),
      content: entry.content && asUpload(entry.content, upload),
      ready: null,
    });
  }

  /**
   * Has an upload another conversation shows compared with this Mac's copy, whatever this page
   * showed before. False when the upload itself is to be shown, from now on if nothing here delivered it.
   */
  linkDelivered(upload: LinkedUpload, at: AttachmentDelivery | null): boolean {
    if (this.links.has(upload.attachmentId)) return true;
    if (!this.canLink(upload.attachmentId)) return false;
    if (!at || (this.thisComputerId !== null && at.computerId !== this.thisComputerId)) {
      this.refuse(upload.attachmentId);
      return false;
    }
    this.links.set(upload.attachmentId, {
      upload,
      entry: this.entry(at.threadId, at.messageId, at.path),
      shown: false,
      content: null,
      ready: null,
    });
    return true;
  }

  /** Whether this page runs where files can be read from the disk at all. */
  available(): boolean {
    return !this.disposed && this.bridge() !== null;
  }

  /** This Mac, as registered: null until the desktop client answered, empty when it knows of none. */
  get computerId(): string | null {
    return this.thisComputerId;
  }

  /** Whether it is still open which of the two an upload is shown from. */
  canLink(uploadId: string): boolean {
    return !this.disposed && !this.links.has(uploadId) && !this.refused.has(uploadId) && this.bridge() !== null;
  }

  holdUpload(uploadId: string): () => void {
    const link = this.links.get(uploadId);
    if (!link) return () => {};
    // What was read of the upload so far must not be shown instead.
    if (!link.content) this.notify();
    return this.hold(link.entry);
  }

  /** Null while this Mac's copy is still to be compared; undefined when the upload itself is shown. */
  peekUpload(uploadId: string): LocalUploadContent | null | undefined {
    return this.links.get(uploadId)?.content;
  }

  /** This Mac's copy, if it is still what was uploaded and can be told so in time. */
  readUpload(uploadId: string, waitMs = LOCAL_COPY_WAIT_MS): Promise<LocalUploadContent | null> {
    const link = this.links.get(uploadId);
    if (!link) return Promise.resolve(null);
    if (link.content) return Promise.resolve(link.content);
    link.ready ??= withinWait(this.compare(link), waitMs).then((content) => {
      // Decided once, even when nothing kept the entry: a file that turns up later would only make the card blink.
      if (!content) {
        this.refuse(uploadId);
        return null;
      }
      if (this.links.get(uploadId) !== link) return null;
      link.content = content;
      return content;
    });
    return link.ready;
  }

  /** Saves this Mac's copy of an upload it was compared with; null when there is none. */
  async downloadUpload(uploadId: string): Promise<{ url: string; fileName: string } | null> {
    const link = this.links.get(uploadId);
    if (!link?.content || link.shown || !link.entry.file) return null;
    const { url } = await this.download(link.entry.file.attachmentId);
    return { url, fileName: link.upload.name };
  }

  /** Another address for this Mac's copy of an upload, which whoever asked revokes. */
  copyUploadUrl(uploadId: string): string | undefined {
    const body = this.links.get(uploadId)?.entry.body;
    return body ? URL.createObjectURL(body) : undefined;
  }

  /** This Mac's copy could not be shown. */
  refuseUpload(uploadId: string): void {
    if (!this.links.has(uploadId)) return;
    this.refuse(uploadId);
    this.notify();
  }

  /** The absolute path on this Mac once confirmed present on disk in this session. */
  verifiedPathOf(id: string): string | undefined {
    if (!this.available()) return undefined;
    const direct = this.byId.get(id);
    if (direct?.file) return direct.request.path;
    const link = this.links.get(id);
    if (link?.content) return link.entry.request.path;
    return undefined;
  }

  peek(id: string): LocalRunFileContent | null {
    return this.byId.get(id)?.content ?? null;
  }

  read(id: string, compared = false): Promise<LocalRunFileContent> {
    const entry = this.byId.get(id);
    if (!entry) return Promise.reject(new Error("The local file is no longer available"));
    if (entry.content) return Promise.resolve(entry.content);
    entry.reading ??= this.load(entry, id, compared)
      .catch((error: unknown) => {
        // The card goes back to waiting for the upload.
        this.forgetFile(entry);
        throw error;
      })
      .finally(() => {
        entry.reading = null;
        // Its card may have gone away meanwhile.
        if (entry.refs === 0) this.releaseIdle();
      });
    return entry.reading;
  }

  /** The file was read but could not be shown. */
  forget(id: string): void {
    const entry = this.byId.get(id);
    if (entry) this.forgetFile(entry);
  }

  async download(id: string): Promise<{ url: string; fileName: string }> {
    const { url, fileName } = await this.read(id);
    if (url.startsWith("blob:")) return { url, fileName };
    const entry = this.byId.get(id);
    if (!entry?.body) throw new Error("The local file is no longer shown");
    entry.downloadUrl ||= URL.createObjectURL(entry.body);
    return { url: entry.downloadUrl, fileName };
  }

  /** Drops what no card shows, oldest first, until the rest fits. */
  private releaseIdle(): void {
    const idle = [...this.entries.values()].filter(({ refs, reading }) => refs === 0 && !reading);
    let total = idle.reduce((sum, { content }) => sum + Number(content?.sizeBytes ?? 0), 0);
    for (const entry of idle) {
      if (entry.content && total <= MAX_IDLE_BYTES) continue;
      total -= Number(entry.content?.sizeBytes ?? 0);
      this.drop(entry);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of [...this.entries.values()]) this.drop(entry);
    this.listeners.clear();
  }

  private refuse(uploadId: string): void {
    this.links.delete(uploadId);
    this.refused.add(uploadId);
  }

  private entry(threadId: string, messageId: string, path: string): Entry {
    const key = entryKey(threadId, messageId, path);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { key, request: { threadId, messageId, path }, refs: 0, found: null, attempt: 0, timer: null, file: null, content: null, body: null, sha256: null, downloadUrl: "", reading: null };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private hold(entry: Entry): () => void {
    entry.refs += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.refs -= 1;
      // A card that draws again lets go and takes hold in one go.
      queueMicrotask(() => { if (entry.refs === 0) this.releaseIdle(); });
    };
  }

  private async compare({ upload, entry, shown }: UploadLink): Promise<LocalUploadContent | null> {
    const release = this.hold(entry);
    try {
      await (entry.found ??= this.find(entry));
      const { file } = entry;
      if (!file) return null;
      if (shown) return asUpload(await this.read(file.attachmentId), upload);
      if (!upload.sizeBytes || file.sizeBytes !== upload.sizeBytes) return null;
      if (!upload.sha256) return null;
      const content = await this.read(file.attachmentId, true);
      if (content.sizeBytes !== upload.sizeBytes || !entry.body) return null;
      // A card may have had it read before there was anything to compare it with.
      entry.sha256 ??= entry.body.arrayBuffer().then(digestOf);
      if (await entry.sha256 !== upload.sha256.toLowerCase()) return null;
      return asUpload(content, upload);
    } catch {
      return null;
    } finally {
      release();
    }
  }

  private async find(entry: Entry): Promise<void> {
    const reply = await this.bridge()?.stat(entry.request).catch(() => null);
    if (this.entries.get(entry.key) !== entry) return;
    if (reply?.code === "OK" && reply.data) {
      const id = newLocalRunFileId();
      entry.file = {
        attachmentId: id,
        name: entry.request.path.slice(entry.request.path.lastIndexOf("/") + 1),
        // Unknown, so every view goes by the extension.
        mimeType: "",
        sizeBytes: String(reply.data.size),
      };
      this.byId.set(id, entry);
      this.notify();
      return;
    }
    const delay = reply?.code === "UNAVAILABLE" ? RETRY_MS[entry.attempt] : undefined;
    if (delay === undefined) return;
    entry.attempt += 1;
    entry.timer = setTimeout(() => {
      entry.timer = null;
      void this.find(entry);
    }, delay);
  }

  private async load(entry: Entry, id: string, compared: boolean): Promise<LocalRunFileContent> {
    const reply = await this.bridge()?.read(entry.request);
    if (reply?.code !== "OK" || !reply.data) throw new Error("The local file cannot be read");
    const { bytes } = reply.data;
    // From the bytes at hand: reading a large Blob back takes longer than the digest, and as much memory again.
    const sha256 = compared ? digestOf(bytes) : null;
    const fileName = entry.file?.name ?? "";
    const kind = resolveMarkdownMediaKind(fileName);
    const body = new Blob([bytes], { type: "application/octet-stream" });
    const url = localFileUrl(fileName, bytes, body);
    let size: { width: number; height: number } | null = null;
    if (kind === "image") size = await decodedSize(url).catch((error: unknown) => { revoke(url); throw error; });
    if (this.byId.get(id) !== entry) {
      revoke(url);
      throw new Error("The local file is no longer shown");
    }
    if (kind === "image") markImageDecoded(url, size);
    else if (!kind) holdLocalFileContent(url, bytes);
    entry.body = body;
    entry.sha256 = sha256;
    entry.content = { url, fileName, mimeType: "", sizeBytes: String(bytes.byteLength), ...size };
    return entry.content;
  }

  private forgetFile(entry: Entry): void {
    if (!entry.file) return;
    this.byId.delete(entry.file.attachmentId);
    entry.file = null;
    for (const [id, link] of this.links) if (link.entry === entry) this.refuse(id);
    this.notify();
  }

  private drop(entry: Entry): void {
    if (entry.timer) clearTimeout(entry.timer);
    this.entries.delete(entry.key);
    for (const [id, link] of this.links) if (link.entry === entry) this.links.delete(id);
    if (entry.file) this.byId.delete(entry.file.attachmentId);
    if (entry.downloadUrl) revoke(entry.downloadUrl);
    if (!entry.content) return;
    evictDecodedImage(entry.content.url);
    releaseLocalFileContent(entry.content.url);
    revoke(entry.content.url);
    this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

const entryKey = (threadId: string, messageId: string, path: string) => [threadId, messageId, path].join("\0");

const asUpload = (content: LocalRunFileContent, upload: LinkedUpload): LocalUploadContent => ({
  ...content,
  fileName: upload.name,
  mimeType: upload.mimeType,
  width: content.width ?? upload.width,
  height: content.height ?? upload.height,
  screenshotAttachmentId: upload.screenshotAttachmentId,
  resourceId: upload.resourceId,
  threadId: upload.threadId,
  durationMs: upload.durationMs,
  documentTitle: upload.documentTitle,
});

/** Null when it takes longer. */
export function withinWait<T>(work: Promise<T | null>, waitMs = LOCAL_COPY_WAIT_MS): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Empty when it cannot be told, which no upload matches. */
async function digestOf(bytes: BufferSource): Promise<string> {
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

/**
 * An address for `<img>`, `<video>` and downloads. A Blob URL belongs to the workbench's origin, so its
 * type never makes it a page or script there. Only an SVG has to name its type to be drawn, and a
 * `data:` address keeps that one outside the workbench's origin.
 */
function localFileUrl(fileName: string, bytes: Uint8Array<ArrayBuffer>, body: Blob): string {
  if (/\.svg$/i.test(fileName)) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new TextDecoder().decode(bytes))}`;
  }
  return URL.createObjectURL(body);
}

function revoke(url: string): void {
  if (url.startsWith("blob:")) URL.revokeObjectURL(url);
}

async function decodedSize(url: string): Promise<{ width: number; height: number } | null> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image.naturalWidth > 0 ? { width: image.naturalWidth, height: image.naturalHeight } : null;
}
