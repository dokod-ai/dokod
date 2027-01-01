export function requestCardAttachmentId(cardKind: string, requestId: string): string {
  return `request-card:${cardKind}:${requestId}`;
}
