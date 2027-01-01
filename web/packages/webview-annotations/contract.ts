/** dokod-owned website annotation contract. Only authenticated parent MessagePorts carry RPCs. */
export const channel = "cloud:website-annotations";
export const version = 2;
export const limits = {
  annotations: 32,
  pixels: 8_000_000,
  nodes: 10_000,
  regionRecords: 512,
  regionTextBytes: 64 * 1024,
  resourceBytes: 8 * 1024 * 1024,
  totalResourceBytes: 32 * 1024 * 1024,
  resourceConcurrency: 4,
  handshakeMs: 5000,
  validationMs: 5000,
  resourceMs: 5000,
  captureMs: 30_000,
  domNodes: 128,
  domDepth: 3,
  domAncestors: 16,
  domSiblings: 4,
  domTextLength: 500,
  domAttributes: 24,
  domAttributeLength: 500,
  domAttributeNameLength: 120,
  domClasses: 16,
  domClassLength: 120,
  domSelectorLength: 2000,
  domBytes: 64 * 1024,
  domScanNodes: 10_000,
  domTextScanNodes: 256,
} as const;
export interface Rect { x: number; y: number; width: number; height: number }
export interface Viewport { width: number; height: number; scrollX: number; scrollY: number; devicePixelRatio: number }
export type Selection = { type: "element"; elementId: string; rect: Rect } | { type: "rectangle"; rect: Rect };
export type ErrorCode = "INVALID_REQUEST" | "DOCUMENT_CHANGED" | "SELECTION_STALE" | "VALIDATION_UNSUPPORTED" | "CAPTURE_UNSUPPORTED" | "CAPTURE_TOO_LARGE" | "CAPTURE_FAILED" | "RESOURCE_FAILED" | "TIMEOUT" | "CANCELLED";
export interface Resource { id: string; url: string; kind: "image" | "font" }
export interface FrozenText { type: "text"; text: string }
export interface FrozenElement {
  type: "element";
  tag: string;
  svg: boolean;
  attributes: Record<string, string>;
  style: Record<string, string>;
  before: Record<string, string> | null;
  after: Record<string, string> | null;
  scrollLeft: number;
  scrollTop: number;
  children: FrozenNode[];
}
export type FrozenNode = FrozenText | FrozenElement;
export interface FrozenDocument { root: FrozenElement; resources: Resource[]; fontFaces: string[]; viewport: Viewport }
/** Light DOM only. depth starts at html=0; all sibling/type indices are 1-based. */
export interface DOMNodeContext {
  tagName: string;
  id: string | null;
  classes: string[];
  attributes: Record<string, string>;
  text: string;
  selector: string;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  typeIndex: number;
  children: DOMNodeContext[];
}
export interface DOMContext {
  target: DOMNodeContext;
  /** Root to parent order; when truncated, retains the nearest ancestors. */
  ancestors: DOMNodeContext[];
  /** DOM order, bounded independently on each side of the target. */
  previousSiblings: DOMNodeContext[];
  nextSiblings: DOMNodeContext[];
  truncated: boolean;
}
export interface SnapshotResult {
  documentId: string;
  /** Relative page address used to reopen the draft, including search and hash. */
  pagePath: string;
  layoutToken: string;
  selection: Selection;
  viewport: Viewport;
  /** Exactly one payload: rectangle exports snapshot; element exports domContext. */
  snapshot?: FrozenDocument;
  domContext?: DOMContext;
}
export interface ValidationTarget { layoutToken: string; selection: Selection; viewport: Viewport }
export interface ValidationResult {
  valid: boolean;
  invalid: { layoutToken: string; code: "SELECTION_STALE" | "VALIDATION_UNSUPPORTED" }[];
}
export type SourceEvent = { kind: "viewport"; documentId: string; viewport: Viewport } | { kind: "invalidated"; documentId: string };
/** render data is {bytes:ArrayBuffer,width:number,height:number,mimeType:"image/png"}; transfer bytes. */
export interface RenderResult { bytes: ArrayBuffer; width: number; height: number; mimeType: "image/png" }
/** Either side can cancel {kind:"cancel",requestId}; disposal sends {kind:"disconnect"}. */
/** source emits {kind:"invalidated",documentId} on navigation/pagehide; it never silently rebinds old tokens. */
