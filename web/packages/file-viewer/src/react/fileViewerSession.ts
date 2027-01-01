import { downloadFileBytes } from "./downloadFileBytes.ts";
export class FileViewerSession<T extends { dispose(): void }> {
  private readonly controller = new AbortController();
  private document: T | undefined;
  private readonly validate?: (document: T) => void;
  constructor(validate?: (document: T) => void) {
    this.validate = validate;
  }
  async open(input: {
    buffer?: ArrayBuffer;
    url?: string;
    fileName: string;
    mimeType?: string;
    load: () => Promise<{
      open(input: {
        buffer: ArrayBuffer;
        fileName: string;
        mimeType?: string;
        signal: AbortSignal;
      }): Promise<T>;
    }>;
  }): Promise<T> {
    const signal = this.controller.signal;
    signal.throwIfAborted();
    const enginePromise = input.load();
    void enginePromise.catch(() => undefined);
    let buffer = input.buffer;
    if (!buffer) {
      if (!input.url) throw new Error("Missing file source");
      buffer = await downloadFileBytes(input.url, signal);
    }
    const engine = await enginePromise;
    signal.throwIfAborted();
    const document = await engine.open({
      buffer,
      fileName: input.fileName,
      mimeType: input.mimeType,
      signal
    });
    try {
      signal.throwIfAborted();
      this.validate?.(document);
    } catch (error) {
      document.dispose();
      throw error;
    }
    this.document = document;
    return document;
  }
  dispose(): void {
    this.controller.abort();
    this.document?.dispose();
    this.document = undefined;
  }
}
