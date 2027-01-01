declare module "rtf.js/dist/RTFJS.bundle.js" {
  export interface RtfJsDocument {
    render(): Promise<HTMLElement[]>;
    metadata(): Record<string, unknown>;
  }

  export interface RtfJsModule {
    Document: new (
      buffer: ArrayBuffer,
      settings?: Record<string, unknown>
    ) => RtfJsDocument;
    loggingEnabled?: (enabled: boolean) => void;
  }

  export const RTFJS: RtfJsModule | undefined;
  const defaultExport: RtfJsModule;
  export default defaultExport;
}
