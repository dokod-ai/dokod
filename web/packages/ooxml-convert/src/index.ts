export type OoxmlConvertDocumentKind = "docx" | "pptx" | "xlsx";

export interface OoxmlConvertFileInput {
  bytes: ArrayBuffer;
  entries?: Record<string, Uint8Array>;
  extension?: string;
  mimeType?: string;
  name: string;
  sizeBytes?: number;
}

export interface OoxmlConvertOptions {
  assetBaseUrl?: string;
  fflate?: FflateModule;
  moduleFactory?: DokodOoxmlModuleFactory;
  wasmBinary?: Uint8Array;
}

export interface OoxmlConvertResult {
  binaryParts: OoxmlConvertBinaryPart[];
  documentKind: OoxmlConvertDocumentKind;
  json: unknown;
  jsonSizeBytes: number;
  jsonText?: string;
}

export interface OoxmlConvertBinaryPart {
  bytes: Uint8Array;
  contentType: string;
  packagePath: string;
}

export interface OoxmlConvertDiagnostics {
  contentType?: string;
  documentKind?: OoxmlConvertDocumentKind;
  entryCount?: number;
  fileName: string;
  metadataPartCount?: number;
  packagePath?: string;
  partSizeBytes?: number;
  phase: string;
  sizeBytes: number;
  textPartCount?: number;
  zipPath?: string;
}

interface ContentTypes {
  defaults: Map<string, string>;
  overrides: Map<string, string>;
}

export interface DokodOoxmlModule {
  _free(pointer: number): void;
  _malloc(size: number): number;
  UTF8ToString(pointer: number): string;
  ccall(
    name: string,
    returnType: "number" | null,
    argumentTypes: string[],
    values: unknown[]
  ): number;
  lengthBytesUTF8(value: string): number;
  stringToUTF8(value: string, pointer: number, maxBytesToWrite: number): void;
}

export interface DokodOoxmlModuleFactoryOptions {
  locateFile?: (path: string, prefix?: string) => string;
  wasmBinary?: Uint8Array;
}

export type DokodOoxmlModuleFactory = (
  options?: DokodOoxmlModuleFactoryOptions
) => Promise<DokodOoxmlModule>;

export interface FflateModule {
  unzipSync(bytes: Uint8Array): Record<string, Uint8Array>;
}

interface PartSizeSummary {
  packagePath: string;
  sizeBytes: number;
}

const OOXML_CONVERT_LOG_PREFIX = "[ooxml-convert]";
const DOKOD_OOXML_MODULE_FILE_NAME = "dokod_ooxml_import.js";
const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const XLSX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const decoder = new TextDecoder();

export class OoxmlConvertError extends Error {
  constructor(
    message: string,
    readonly diagnostics: OoxmlConvertDiagnostics,
    readonly cause: unknown
  ) {
    super(message);
    this.name = "OoxmlConvertError";
  }
}

function logOoxmlConvertError(
  event: string,
  payload: Record<string, unknown>
): void {
  console.error(OOXML_CONVERT_LOG_PREFIX, JSON.stringify({ event, ...payload }));
}

function normalizeAssetBaseUrl(assetBaseUrl: string): string {
  const trimmed = assetBaseUrl.trim();
  if (!trimmed) {
    throw new Error("OOXML convert requires assetBaseUrl");
  }

  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

function extensionFromFile(file: OoxmlConvertFileInput): string {
  const explicitExtension = file.extension?.trim().toLowerCase();
  if (explicitExtension) {
    return explicitExtension.replace(/^\./u, "");
  }

  const name = file.name.split(/[?#]/u)[0] ?? "";
  const parts = name.trim().toLowerCase().split(".");
  return parts.length > 1 ? (parts[parts.length - 1] ?? "") : "";
}

function mimeTypeFromFile(file: OoxmlConvertFileInput): string {
  return file.mimeType?.trim().toLowerCase().split(";")[0] ?? "";
}

function documentKindFromFile(
  file: OoxmlConvertFileInput
): OoxmlConvertDocumentKind {
  const extension = extensionFromFile(file);
  if (extension === "docx" || extension === "pptx" || extension === "xlsx") {
    return extension;
  }

  const mimeType = mimeTypeFromFile(file);
  if (mimeType === DOCX_MIME_TYPE) {
    return "docx";
  }
  if (mimeType === PPTX_MIME_TYPE) {
    return "pptx";
  }
  if (mimeType === XLSX_MIME_TYPE) {
    return "xlsx";
  }

  throw new Error(
    `Unsupported OOXML file type: ${extension || mimeType || file.name}`
  );
}

function bytesFromFile(file: OoxmlConvertFileInput): Uint8Array {
  return new Uint8Array(file.bytes);
}

function decodeBytes(bytes: Uint8Array): string {
  return bytes.buffer instanceof ArrayBuffer
    ? decoder.decode(bytes)
    : decoder.decode(bytes.slice());
}

function normalizePackagePath(zipPath: string): string {
  return `/${zipPath}`.replace(/\/+/gu, "/");
}

function shouldSendTextPart(zipPath: string): boolean {
  return zipPath.endsWith(".xml") || zipPath.endsWith(".rels");
}

function shouldKeepBinaryPart(zipPath: string, contentType: string): boolean {
  return (
    contentType.startsWith("image/") ||
    /(^|\/)media\/.+\.(avif|bmp|gif|jpeg|jpg|png|svg|webp)$/iu.test(zipPath)
  );
}

function parseContentTypes(entries: Record<string, Uint8Array>): ContentTypes {
  const contentTypes: ContentTypes = {
    defaults: new Map(),
    overrides: new Map()
  };
  const bytes = entries["[Content_Types].xml"];
  if (!bytes) {
    return contentTypes;
  }

  const contentTypesXml = decodeBytes(bytes);
  for (const attributes of xmlTagAttributes(contentTypesXml, "Default")) {
    contentTypes.defaults.set(
      attributes.Extension ?? "",
      attributes.ContentType ?? ""
    );
  }
  for (const attributes of xmlTagAttributes(contentTypesXml, "Override")) {
    contentTypes.overrides.set(
      attributes.PartName ?? "",
      attributes.ContentType ?? ""
    );
  }

  return contentTypes;
}

function xmlTagAttributes(
  xml: string,
  localName: string
): Array<Record<string, string>> {
  const tagPattern = new RegExp(
    `<(?:[\\w.-]+:)?${localName}\\b([^>]*)>`,
    "giu"
  );
  return Array.from(xml.matchAll(tagPattern), (match) =>
    parseXmlAttributes(match[1] ?? "")
  );
}

function parseXmlAttributes(attributesXml: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const attributePattern =
    /(?:^|\s)([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/giu;
  for (const match of attributesXml.matchAll(attributePattern)) {
    const name = match[1];
    if (!name) {
      continue;
    }
    attributes[name] = xmlAttributeValue(match[2] ?? match[3] ?? "");
  }
  return attributes;
}

function xmlAttributeValue(value: string): string {
  return value
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&");
}

function contentTypeFor(
  packagePath: string,
  contentTypes: ContentTypes
): string {
  const override = contentTypes.overrides.get(packagePath);
  if (override) {
    return override;
  }

  const extensionStart = packagePath.lastIndexOf(".") + 1;
  const extension = extensionStart > 0 ? packagePath.slice(extensionStart) : "";
  return contentTypes.defaults.get(extension) ?? "";
}

function callVoid(
  moduleInstance: DokodOoxmlModule,
  name: string,
  argumentTypes: string[],
  values: unknown[]
): void {
  moduleInstance.ccall(name, null, argumentTypes, values);
}

function callNumber(
  moduleInstance: DokodOoxmlModule,
  name: string,
  argumentTypes: string[],
  values: unknown[]
): number {
  return moduleInstance.ccall(name, "number", argumentTypes, values);
}

function withCString<T>(
  moduleInstance: DokodOoxmlModule,
  value: string,
  callback: (pointer: number) => T
): T {
  const byteLength = moduleInstance.lengthBytesUTF8(value) + 1;
  const pointer = moduleInstance._malloc(byteLength);
  if (!pointer) {
    throw new Error(`wasm malloc failed for ${byteLength} bytes`);
  }

  try {
    moduleInstance.stringToUTF8(value, pointer, byteLength);
    return callback(pointer);
  } finally {
    moduleInstance._free(pointer);
  }
}

function callAddPartMetadata(
  moduleInstance: DokodOoxmlModule,
  packagePointer: number,
  packagePath: string,
  contentType: string
): void {
  withCString(moduleInstance, packagePath, (pathPointer) => {
    withCString(moduleInstance, contentType, (contentTypePointer) => {
      callVoid(
        moduleInstance,
        "dokod_ooxml_add_part_metadata",
        ["number", "number", "number"],
        [packagePointer, pathPointer, contentTypePointer]
      );
    });
  });
}

function callAddTextPart(
  moduleInstance: DokodOoxmlModule,
  packagePointer: number,
  packagePath: string,
  text: string,
  contentType: string
): void {
  withCString(moduleInstance, packagePath, (pathPointer) => {
    withCString(moduleInstance, text, (textPointer) => {
      withCString(moduleInstance, contentType, (contentTypePointer) => {
        callVoid(
          moduleInstance,
          "dokod_ooxml_add_text_part",
          ["number", "number", "number", "number"],
          [packagePointer, pathPointer, textPointer, contentTypePointer]
        );
      });
    });
  });
}

function errorMessageFromUnknown(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function isWasmRuntimeTrap(error: unknown): boolean {
  return (
    error instanceof WebAssembly.RuntimeError ||
    /memory access out of bounds|unreachable|Aborted/iu.test(
      errorMessageFromUnknown(error)
    )
  );
}

function summarizePartSizes(parts: PartSizeSummary[]): PartSizeSummary[] {
  return [...parts]
    .sort((left, right) => right.sizeBytes - left.sizeBytes)
    .slice(0, 8);
}

const sharedWasmModuleFactories = new Map<
  string,
  Promise<DokodOoxmlModuleFactory>
>();
const sharedWasmModuleInstances = new Map<string, Promise<DokodOoxmlModule>>();
const sharedInjectedModuleInstances = new WeakMap<
  DokodOoxmlModuleFactory,
  Promise<DokodOoxmlModule>
>();
const sharedFflateModules = new Map<string, Promise<FflateModule>>();

function cacheSharedPromise<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  factory: () => Promise<T>
): Promise<T> {
  const existing = cache.get(key);
  if (existing) {
    return existing;
  }

  const created = factory().then(
    (value) => value,
    (error: unknown) => {
      if (cache.get(key) === created) {
        cache.delete(key);
      }
      throw error;
    }
  );
  cache.set(key, created);
  return created;
}

export class OoxmlConvertService {
  private readonly assetBaseUrl?: string;
  private readonly injectedFflate?: FflateModule;
  private readonly injectedModuleFactory?: DokodOoxmlModuleFactory;
  private readonly wasmBinary?: Uint8Array;
  private modulePromise: Promise<DokodOoxmlModule> | null = null;

  constructor(options: OoxmlConvertOptions) {
    this.assetBaseUrl = options.assetBaseUrl
      ? normalizeAssetBaseUrl(options.assetBaseUrl)
      : undefined;
    this.injectedFflate = options.fflate;
    this.injectedModuleFactory = options.moduleFactory;
    this.wasmBinary = options.wasmBinary;

    if (
      !this.assetBaseUrl &&
      (!this.injectedFflate || !this.injectedModuleFactory)
    ) {
      throw new Error(
        "OOXML convert requires assetBaseUrl or injected fflate and moduleFactory"
      );
    }
  }

  async convert(file: OoxmlConvertFileInput): Promise<OoxmlConvertResult> {
    const sizeBytes = file.sizeBytes ?? file.bytes.byteLength;
    let diagnostics: OoxmlConvertDiagnostics = {
      fileName: file.name,
      phase: "detect-document-kind",
      sizeBytes
    };
    let moduleInstance: DokodOoxmlModule | null = null;
    let loadedModulePromise: Promise<DokodOoxmlModule> | null = null;
    let packagePointer = 0;
    let largestTextParts: PartSizeSummary[] = [];

    try {
      const documentKind = documentKindFromFile(file);
      diagnostics = {
        ...diagnostics,
        documentKind,
        phase: "load-runtime"
      };
      loadedModulePromise = this.loadModule();
      let entries: Record<string, Uint8Array>;
      if (file.entries) {
        moduleInstance = await loadedModulePromise;
        entries = file.entries;
      } else {
        const [loadedModule, fflate] = await Promise.all([
          loadedModulePromise,
          this.loadFflate()
        ]);
        moduleInstance = loadedModule;
        diagnostics = {
          ...diagnostics,
          phase: "unzip"
        };
        entries = fflate.unzipSync(bytesFromFile(file));
      }
      const entryCount = Object.keys(entries).length;
      diagnostics = {
        ...diagnostics,
        entryCount,
        phase: "parse-content-types"
      };
      const contentTypes = parseContentTypes(entries);
      const binaryParts: OoxmlConvertBinaryPart[] = [];

      diagnostics = {
        ...diagnostics,
        phase: "create-package"
      };
      packagePointer = callNumber(
        moduleInstance,
        "dokod_ooxml_create_package",
        [],
        []
      );
      let textPartCount = 0;
      let metadataPartCount = 0;

      for (const [zipPath, partBytes] of Object.entries(entries)) {
        const packagePath = normalizePackagePath(zipPath);
        const contentType = contentTypeFor(packagePath, contentTypes);
        diagnostics = {
          ...diagnostics,
          contentType,
          metadataPartCount,
          packagePath,
          partSizeBytes: partBytes.byteLength,
          phase: shouldSendTextPart(zipPath)
            ? "add-text-part"
            : "add-part-metadata",
          textPartCount,
          zipPath
        };

        if (!shouldSendTextPart(zipPath)) {
          callAddPartMetadata(
            moduleInstance,
            packagePointer,
            packagePath,
            contentType
          );
          if (shouldKeepBinaryPart(zipPath, contentType)) {
            binaryParts.push({
              bytes: new Uint8Array(partBytes),
              contentType,
              packagePath
            });
          }
          metadataPartCount += 1;
          continue;
        }

        callAddTextPart(
          moduleInstance,
          packagePointer,
          packagePath,
          decodeBytes(partBytes),
          contentType
        );
        textPartCount += 1;
        largestTextParts.push({ packagePath, sizeBytes: partBytes.byteLength });
      }

      largestTextParts = summarizePartSizes(largestTextParts);
      diagnostics = {
        ...diagnostics,
        metadataPartCount,
        packagePath: undefined,
        partSizeBytes: undefined,
        phase: "build-relationship-graph",
        textPartCount,
        zipPath: undefined
      };
      callVoid(
        moduleInstance,
        "dokod_ooxml_build_relationship_graph",
        ["number"],
        [packagePointer]
      );
      const convertFunction =
        documentKind === "xlsx"
          ? "dokod_ooxml_convert_xlsx"
          : documentKind === "pptx"
            ? "dokod_ooxml_convert_pptx"
            : "dokod_ooxml_convert_docx";
      diagnostics = {
        ...diagnostics,
        phase: convertFunction
      };
      const jsonPointer = callNumber(
        moduleInstance,
        convertFunction,
        ["number"],
        [packagePointer]
      );
      diagnostics = {
        ...diagnostics,
        phase: "read-json-string"
      };
      const rawJsonText = moduleInstance.UTF8ToString(jsonPointer);
      const jsonSizeBytes = rawJsonText.length;
      diagnostics = {
        ...diagnostics,
        phase: "free-json-string"
      };
      callVoid(
        moduleInstance,
        "dokod_ooxml_free_string",
        ["number"],
        [jsonPointer]
      );

      diagnostics = {
        ...diagnostics,
        phase: "parse-json"
      };
      const json = JSON.parse(rawJsonText) as unknown;

      return {
        binaryParts,
        documentKind,
        json,
        jsonSizeBytes
      };
    } catch (error) {
      if (isWasmRuntimeTrap(error) && loadedModulePromise) {
        this.invalidateModule(loadedModulePromise);
      }

      const message = errorMessageFromUnknown(error);
      logOoxmlConvertError("convert-error", {
        ...diagnostics,
        largestTextParts,
        message
      });

      throw new OoxmlConvertError(
        `OOXML convert failed at ${diagnostics.phase}: ${message}`,
        diagnostics,
        error
      );
    } finally {
      if (moduleInstance && packagePointer) {
        try {
          callVoid(
            moduleInstance,
            "dokod_ooxml_destroy_package",
            ["number"],
            [packagePointer]
          );
        } catch (destroyError) {
          logOoxmlConvertError("destroy-package-error", {
            ...diagnostics,
            message: errorMessageFromUnknown(destroyError)
          });
        }
      }
    }
  }

  private invalidateModule(trappedPromise: Promise<DokodOoxmlModule>): void {
    if (this.modulePromise === trappedPromise) {
      this.modulePromise = null;
    }
    if (
      !this.wasmBinary &&
      !this.injectedModuleFactory &&
      this.assetBaseUrl &&
      sharedWasmModuleInstances.get(this.assetBaseUrl) === trappedPromise
    ) {
      sharedWasmModuleInstances.delete(this.assetBaseUrl);
    }
    if (
      !this.wasmBinary &&
      this.injectedModuleFactory &&
      sharedInjectedModuleInstances.get(this.injectedModuleFactory) ===
        trappedPromise
    ) {
      sharedInjectedModuleInstances.delete(this.injectedModuleFactory);
    }
  }

  private loadModule(): Promise<DokodOoxmlModule> {
    if (!this.wasmBinary && !this.injectedModuleFactory && this.assetBaseUrl) {
      return cacheSharedPromise(
        sharedWasmModuleInstances,
        this.assetBaseUrl,
        () => this.importWasmModule()
      );
    }
    if (!this.wasmBinary && this.injectedModuleFactory) {
      const factory = this.injectedModuleFactory;
      const existing = sharedInjectedModuleInstances.get(factory);
      if (existing) {
        return existing;
      }
      const created = this.importWasmModule().then(
        (value) => value,
        (error: unknown) => {
          if (sharedInjectedModuleInstances.get(factory) === created) {
            sharedInjectedModuleInstances.delete(factory);
          }
          throw error;
        }
      );
      sharedInjectedModuleInstances.set(factory, created);
      return created;
    }
    if (!this.modulePromise) {
      const created = this.importWasmModule().then(
        (value) => value,
        (error: unknown) => {
          if (this.modulePromise === created) {
            this.modulePromise = null;
          }
          throw error;
        }
      );
      this.modulePromise = created;
    }
    return this.modulePromise;
  }

  private async importWasmModule(): Promise<DokodOoxmlModule> {
    const moduleFactory =
      this.injectedModuleFactory ?? (await this.loadWasmModuleFactory());
    const moduleInstance = await moduleFactory({
      locateFile: (path) =>
        this.assetBaseUrl ? `${this.assetBaseUrl}${path}` : path,
      ...(this.wasmBinary ? { wasmBinary: this.wasmBinary } : {})
    });

    return moduleInstance;
  }

  private loadWasmModuleFactory(): Promise<DokodOoxmlModuleFactory> {
    if (!this.assetBaseUrl) {
      return Promise.reject(
        new Error(
          "OOXML convert requires assetBaseUrl to load the WASM module"
        )
      );
    }

    const assetBaseUrl = this.assetBaseUrl;
    return cacheSharedPromise(sharedWasmModuleFactories, assetBaseUrl, async () => {
      const moduleUrl = `${assetBaseUrl}${DOKOD_OOXML_MODULE_FILE_NAME}`;
      const moduleFactory = (await import(
        /* webpackIgnore: true */ /* @vite-ignore */ moduleUrl
      )) as {
        default: DokodOoxmlModuleFactory;
      };
      return moduleFactory.default;
    });
  }

  private loadFflate(): Promise<FflateModule> {
    if (this.injectedFflate) {
      return Promise.resolve(this.injectedFflate);
    }
    if (!this.assetBaseUrl) {
      return Promise.reject(
        new Error("OOXML convert requires assetBaseUrl to load fflate")
      );
    }
    const assetBaseUrl = this.assetBaseUrl;
    return cacheSharedPromise(
      sharedFflateModules,
      assetBaseUrl,
      () =>
        import(
          /* webpackIgnore: true */ /* @vite-ignore */ `${assetBaseUrl}fflate.js`
        ) as Promise<FflateModule>
    );
  }
}
