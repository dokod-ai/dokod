import { limits, type DOMContext, type DOMNodeContext } from "../contract.ts";
import { BridgeError, checkDeadline } from "./core.ts";

const omitted = new Set(["script", "style", "link", "meta", "base", "noscript", "template"]);
const locatorAttributes = new Set(["id", "class", "role", "name", "type", "title", "alt", "for", "placeholder", "dir", "lang", "tabindex", "href", "src", "action", "formaction", "poster", "xlink:href", "disabled", "checked", "selected", "multiple"]);
const locatorData = new Set(["data-source", "data-source-id", "data-source-file", "data-source-line", "data-source-column", "data-testid", "data-test-id", "data-test", "data-cy", "data-qa", "data-component", "data-file", "data-line", "data-column", "data-id", "data-name", "data-slot"]);
const urlAttributes = new Set(["href", "src", "action", "formaction", "poster", "xlink:href"]);
const sensitive = /(?:token|auth|password|secret|session|cookie|credential|api[-_]?key)/iu;

/** Capture location context without inspecting paint, input values or remote resources. */
export function collectDOMContext(target: Element, deadlineAt: number): DOMContext {
  let truncated = false;
  let nodeCount = 0;
  let inspected = 0;
  const positions = new Map<Element, { siblingIndex: number; siblingCount: number; typeIndex: number }>();
  const ancestry = new Map<Element, Element[]>();
  const inspect = () => {
    checkDeadline(deadlineAt);
    if (++inspected > limits.domScanNodes) throw new BridgeError("CAPTURE_TOO_LARGE", "dom_scan_limit");
  };
  const bound = (value: string, maximum: number) => {
    if (value.length > maximum) truncated = true;
    return value.slice(0, maximum);
  };
  const ancestorsOf = (element: Element): Element[] => {
    let result = ancestry.get(element);
    if (!result) {
      result = [];
      for (let parent = element.parentElement; parent; parent = parent.parentElement) { inspect(); result.unshift(parent); }
      ancestry.set(element, result);
    }
    return result;
  };
  const positionOf = (element: Element) => {
    const cached = positions.get(element);
    if (cached) return cached;
    const siblings = element.parentElement?.children ?? element.ownerDocument.children;
    const types = new Map<string, number>();
    for (let index = 0; index < siblings.length; index++) {
      inspect();
      const sibling = siblings.item(index)!;
      const typeIndex = (types.get(sibling.localName) ?? 0) + 1;
      types.set(sibling.localName, typeIndex);
      positions.set(sibling, { siblingIndex: index + 1, siblingCount: siblings.length, typeIndex });
    }
    return positions.get(element)!;
  };
  const selectorOf = (element: Element) => {
    const selector = [...ancestorsOf(element), element].map((node) => `${node.localName.replace(/[^a-z0-9_-]/giu, (character) => "\\" + character)}:nth-of-type(${positionOf(node).typeIndex})`).join(" > ");
    if (selector.length > limits.domSelectorLength) throw new BridgeError("CAPTURE_TOO_LARGE", "dom_selector_limit");
    return selector;
  };
  const pathOf = (value: string, element: Element): string | null => {
    try {
      const url = new URL(value, element.baseURI);
      return url.protocol === "http:" || url.protocol === "https:" ? url.pathname : null;
    } catch { return null; }
  };
  const attributesOf = (element: Element): Record<string, string> => {
    const result: Record<string, string> = {};
    for (let index = 0; index < element.attributes.length; index++) {
      inspect();
      const attribute = element.attributes.item(index)!;
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || ["value", "srcdoc", "nonce"].includes(name) || sensitive.test(name) || !(locatorAttributes.has(name) || locatorData.has(name) || name.startsWith("aria-"))) continue;
      if (name.length > limits.domAttributeNameLength || Object.keys(result).length >= limits.domAttributes) { truncated = true; continue; }
      let value = attribute.value;
      if (urlAttributes.has(name)) {
        const path = pathOf(value, element);
        if (path === null) continue;
        value = path;
      } else if (name === "data-source" || name === "data-source-file" || name === "data-file") {
        // Source locations can be local paths or URLs; neither needs query or fragment data.
        value = /^(?:https?:)?\/\//iu.test(value) ? pathOf(value, element) ?? "" : value.split(/[?#]/u, 1)[0];
      }
      result[name] = bound(value, limits.domAttributeLength);
    }
    return result;
  };
  const textOf = (element: Element): string => {
    let text = "";
    let scanned = 0;
    const visit = (node: Node): void => {
      checkDeadline(deadlineAt);
      if (++scanned > limits.domTextScanNodes) { truncated = true; return; }
      if (node instanceof Element && (omitted.has(node.localName) || ["input", "textarea", "select"].includes(node.localName))) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const value = node.textContent ?? "";
        const available = limits.domTextLength - text.length;
        if (value.length > available) truncated = true;
        text += value.slice(0, available);
      }
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (scanned >= limits.domTextScanNodes || text.length >= limits.domTextLength) { truncated = true; break; }
        visit(child);
      }
    };
    visit(element);
    return text.replace(/\s+/gu, " ").trim();
  };
  const describe = (element: Element, includeText = true): DOMNodeContext => {
    checkDeadline(deadlineAt);
    if (element.localName.length > limits.domAttributeNameLength) throw new BridgeError("CAPTURE_TOO_LARGE", "dom_tag_limit");
    nodeCount++;
    const attributes = attributesOf(element);
    const classes: string[] = [];
    for (const name of element.classList) {
      if (classes.length >= limits.domClasses) { truncated = true; break; }
      classes.push(bound(name, limits.domClassLength));
    }
    if (element.shadowRoot) truncated = true;
    return {
      tagName: element.localName,
      id: element.id ? bound(element.id, limits.domAttributeLength) : null,
      classes,
      attributes,
      text: includeText ? textOf(element) : "",
      selector: selectorOf(element),
      depth: ancestorsOf(element).length,
      ...positionOf(element),
      children: [],
    };
  };
  const ancestors = ancestorsOf(target);
  if (ancestors.length > limits.domAncestors) truncated = true;
  const targetContext = describe(target);
  const ancestorContext = ancestors.slice(-limits.domAncestors).map((element) => describe(element, false));
  const siblings = (direction: "previousElementSibling" | "nextElementSibling"): DOMNodeContext[] => {
    const result: DOMNodeContext[] = [];
    for (let sibling = target[direction]; sibling; sibling = sibling[direction]) {
      inspect();
      if (omitted.has(sibling.localName)) continue;
      if (result.length >= limits.domSiblings) { truncated = true; break; }
      result.push(describe(sibling));
    }
    return direction === "previousElementSibling" ? result.reverse() : result;
  };
  const previousSiblings = siblings("previousElementSibling");
  const nextSiblings = siblings("nextElementSibling");
  const descendants = (element: Element, context: DOMNodeContext, relativeDepth: number): void => {
    for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
      inspect();
      if (omitted.has(child.localName)) continue;
      if (relativeDepth >= limits.domDepth || nodeCount >= limits.domNodes) { truncated = true; break; }
      const childContext = describe(child);
      context.children.push(childContext);
      descendants(child, childContext, relativeDepth + 1);
    }
  };
  descendants(target, targetContext, 0);
  const result: DOMContext = { target: targetContext, ancestors: ancestorContext, previousSiblings, nextSiblings, truncated };
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > limits.domBytes) throw new BridgeError("CAPTURE_TOO_LARGE", "dom_payload_limit");
  return result;
}
