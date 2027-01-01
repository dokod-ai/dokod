import type { DocxRenderBlock, DocxRenderInline } from "../model";

const inlineKeys = new WeakMap<DocxRenderInline, string>();
let nextInlineKey = 1;

export function keyForInline(inline: DocxRenderInline): string {
  const existing = inlineKeys.get(inline);
  if (existing) {
    return existing;
  }

  const next = `inline-${nextInlineKey}`;
  nextInlineKey += 1;
  inlineKeys.set(inline, next);
  return next;
}

export function keyForBlock(block: DocxRenderBlock): string {
  return block.id;
}
