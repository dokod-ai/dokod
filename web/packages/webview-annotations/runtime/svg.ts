import * as cssTree from "css-tree";
import { BridgeError } from "./core.ts";

/** SVG-as-image must not hide missing or externally loaded subresources. */
export function inspectSVGData(value: string): void {
  if (!/^data:image\/svg\+xml[;,]/iu.test(value)) return;
  let text: string;
  try {
    const comma = value.indexOf(",");
    const body = value.slice(comma + 1);
    text = /;base64$/iu.test(value.slice(0, comma)) ? new TextDecoder().decode(Uint8Array.from(atob(body), (character) => character.charCodeAt(0))) : decodeURIComponent(body);
  } catch { throw new BridgeError("RESOURCE_FAILED"); }
  const document = new DOMParser().parseFromString(text, "image/svg+xml");
  if (document.querySelector("parsererror") || document.documentElement.localName !== "svg") throw new BridgeError("RESOURCE_FAILED");
  const checkCSS = (value: string, context: "value" | "stylesheet") => {
    const ast = cssTree.parse(value, { context });
    cssTree.walk(ast, (node) => {
      if (node.type === "Atrule" && node.name.toLowerCase() === "import") throw new BridgeError("CAPTURE_UNSUPPORTED", "svg_css_import_unsupported");
      if (node.type === "Url" && !node.value.startsWith("#")) throw new BridgeError("CAPTURE_UNSUPPORTED", "svg_external_css_resource");
    });
  };
  for (const element of document.querySelectorAll("*")) {
    if (["script", "foreignobject", "image", "iframe", "object", "embed"].includes(element.localName.toLowerCase())) throw new BridgeError("CAPTURE_UNSUPPORTED", "svg_element_unsupported", { tag: element.localName.toLowerCase() });
    for (const attribute of element.attributes) {
      if (/^on/iu.test(attribute.name)) throw new BridgeError("CAPTURE_UNSUPPORTED", "svg_event_attribute_unsupported", { tag: element.localName });
      if (["href", "xlink:href"].includes(attribute.name.toLowerCase()) && !attribute.value.startsWith("#")) throw new BridgeError("CAPTURE_UNSUPPORTED", "svg_external_reference", { tag: element.localName });
      if (/url\s*\(/iu.test(attribute.value)) checkCSS(attribute.value, "value");
    }
    if (element.localName === "style") checkCSS(element.textContent ?? "", "stylesheet");
  }
}
