export const documentKinds = ["user"] as const;
export type DocumentKind = typeof documentKinds[number];

export interface AssistantDocument {
  readonly kind: DocumentKind;
  readonly content: string;
  /** The saved file's version; "" when the document was never saved. */
  readonly sha256: string;
}
