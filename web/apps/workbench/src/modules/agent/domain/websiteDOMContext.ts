import type { WebsiteDOMContext } from "../../web-preview/contract";

export interface CompactWebsiteDOMNode {
  readonly tagName: string;
  readonly id?: string;
  readonly classes?: readonly string[];
  readonly attributes?: Readonly<Record<string, string>>;
  readonly text?: string;
  readonly siblingIndex: number;
  readonly siblingCount: number;
  readonly typeIndex: number;
  readonly children?: readonly CompactWebsiteDOMNode[];
}

export interface CompactWebsiteDOMContext {
  readonly target: CompactWebsiteDOMNode & { readonly selector: string; readonly depth: number };
  readonly ancestors?: readonly CompactWebsiteDOMNode[];
  readonly previousSiblings?: readonly CompactWebsiteDOMNode[];
  readonly nextSiblings?: readonly CompactWebsiteDOMNode[];
  readonly truncated: boolean;
}

/** Keep one exact selector; the ordered path and nested children express the remaining hierarchy. */
export function compactWebsiteDOMContext(context: WebsiteDOMContext): CompactWebsiteDOMContext {
  const compactNode = (node: WebsiteDOMContext["target"]): CompactWebsiteDOMNode => {
    const attributes = Object.fromEntries(Object.entries(node.attributes).filter(([name, value]) => {
      if (name === "id" && node.id && value === node.id) return false;
      if (name === "class" && node.classes.length) {
        const classes = new Set(value.split(/\s+/u).filter(Boolean));
        if (classes.size === node.classes.length && node.classes.every(value => classes.has(value))) return false;
      }
      return true;
    }));
    return {
      tagName: node.tagName,
      ...(node.id ? { id: node.id } : {}),
      ...(node.classes.length ? { classes: [...node.classes] } : {}),
      ...(Object.keys(attributes).length ? { attributes } : {}),
      ...(node.text ? { text: node.text } : {}),
      siblingIndex: node.siblingIndex,
      siblingCount: node.siblingCount,
      typeIndex: node.typeIndex,
      ...(node.children.length ? { children: node.children.map(compactNode) } : {}),
    };
  };
  return {
    target: { ...compactNode(context.target), selector: context.target.selector, depth: context.target.depth },
    ...(context.ancestors.length ? { ancestors: context.ancestors.map(compactNode) } : {}),
    ...(context.previousSiblings.length ? { previousSiblings: context.previousSiblings.map(compactNode) } : {}),
    ...(context.nextSiblings.length ? { nextSiblings: context.nextSiblings.map(compactNode) } : {}),
    truncated: context.truncated,
  };
}
