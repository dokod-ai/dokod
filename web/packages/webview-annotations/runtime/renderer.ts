import html2canvas from "html2canvas";
import * as cssTree from "css-tree";
import { limits, type FrozenDocument, type FrozenNode, type RenderResult } from "../contract.ts";
import { abortable, BridgeError, checkDeadline, emptyImageDataURL, isCaptureInterrupted, logResourceFailure, substituteCSS, substituteURL, validatePixels } from "./core.ts";
import { descriptorKey } from "./fonts.ts";
import { loadResources } from "./resources.ts";
import { inspectSVGData } from "./svg.ts";

const forbiddenTags = new Set(["script", "style", "link", "meta", "base", "iframe", "object", "embed", "video", "audio", "source", "foreignobject"]);
const forbiddenAttributes = new Set(["srcset", "sizes", "srcdoc", "nonce", "integrity", "action", "formaction", "ping"]);
const directives = new Set(["default-src", "img-src", "font-src", "connect-src", "style-src", "style-src-elem", "style-src-attr", "script-src", "script-src-elem", "script-src-attr", "frame-src", "child-src", "object-src", "base-uri", "form-action"]);

/** html2canvas reads only rgb() and hsl(), and fails the whole capture at any other color function. */
const unreadableColor = /^(?:color|color-mix|hwb|lab|lch|oklab|oklch)$/iu;
function readableColors(): (value: string) => string {
  const known = new Map<string, string>();
  let context: CanvasRenderingContext2D | null = null;
  const rgba = (color: string): string => {
    let result = known.get(color);
    if (result) return result;
    if (!context) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new BridgeError("CAPTURE_FAILED", "canvas_context_missing");
    }
    // A color the canvas cannot read leaves the transparent one in place.
    context.fillStyle = "transparent";
    context.fillStyle = color;
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    result = `rgba(${red},${green},${blue},${Number((alpha! / 255).toFixed(3))})`;
    known.set(color, result);
    return result;
  };
  const values = new Map<string, string>();
  return (value) => {
    if (!/(?:color|color-mix|hwb|lab|lch)\(/iu.test(value)) return value;
    const converted = values.get(value);
    if (converted !== undefined) return converted;
    let ast: cssTree.CssNode;
    try {
      ast = cssTree.parse(value, { context: "value" });
    } catch {
      return value;
    }
    cssTree.walk(ast, {
      visit: "Function",
      enter(node, item, list) {
        if (!unreadableColor.test(node.name)) return;
        const raw: cssTree.Raw = { type: "Raw", value: rgba(cssTree.generate(node)) };
        if (list) list.replace(item, list.createItem(raw));
        return cssTree.walk.skip;
      },
    });
    const result = cssTree.generate(ast);
    values.set(value, result);
    return result;
  };
}

/** What stopped the rendering, without the page's own text. */
function renderFailure(error: unknown): BridgeError {
  const cssFunction = error instanceof Error ? /unsupported \w+ function "([a-z-]{1,40})"/iu.exec(error.message)?.[1] : undefined;
  return new BridgeError("CAPTURE_FAILED", "render_failed", { ...(error instanceof Error ? { errorName: error.name } : {}), ...(cssFunction ? { cssFunction } : {}) });
}

/** A renderer owns one frozen capture. The parent disposes its entire frame on every terminal path. */
export class RendererRuntime {
  private used = false;
  async render(snapshot: FrozenDocument, deadlineAt: number, signal: AbortSignal): Promise<RenderResult> {
    if (this.used) throw new BridgeError("INVALID_REQUEST");
    this.used = true;
    if (!snapshot?.root || !Array.isArray(snapshot.resources) || !Array.isArray(snapshot.fontFaces)) throw new BridgeError("INVALID_REQUEST");
    if (deadlineAt > Date.now() + limits.captureMs + 1000) throw new BridgeError("INVALID_REQUEST");
    validatePixels(snapshot.viewport);
    checkDeadline(deadlineAt, signal);
    if (innerWidth !== snapshot.viewport.width || innerHeight !== snapshot.viewport.height) throw new BridgeError("DOCUMENT_CHANGED");
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    const onViolation = (event: SecurityPolicyViolationEvent) => {
      const directive = directives.has(event.effectiveDirective) ? event.effectiveDirective : "unknown";
      logResourceFailure("renderer", directive === "font-src" ? "font" : "image", new BridgeError("RESOURCE_FAILED", "capture_csp_violation", { effectiveDirective: directive }));
    };
    document.addEventListener("securitypolicyviolation", onViolation);
    const timer = setTimeout(() => controller.abort(), Math.max(1, deadlineAt - Date.now()));
    const check = () => checkDeadline(deadlineAt, combined);
    const scrolls: { node: Element; left: number; top: number }[] = [];
    const imageWriters = new Map<string, Set<() => void>>();
    const failedImages = new Set<string>();
    const countedData = new Set<string>();
    const pseudoRules = new Map<string, string>();
    const pseudoStyle = document.createElement("style");
    let nodes = 0;
    let inlineBytes = 0;
    try {
      const resources = await loadResources(snapshot.resources, location.origin, deadlineAt, combined);
      const imageResources = new Map(resources);
      for (const resource of snapshot.resources) if (resource.kind === "image" && !imageResources.has(resource.id)) imageResources.set(resource.id, emptyImageDataURL);
      const validateData = (value: string, kind: "image" | "font"): string => {
        if (!value.startsWith("data:")) throw new BridgeError("INVALID_REQUEST");
        const mime = value.slice(5, value.search(/[;,]/u)).toLowerCase();
        if (kind === "image" ? !/^image\/(?:png|jpeg|gif|webp|avif|svg\+xml)$/u.test(mime) : !/^(?:font\/(?:woff2?|ttf|otf)|application\/(?:font-woff|vnd\.ms-opentype|x-font-ttf|x-font-opentype|octet-stream))$/u.test(mime)) throw new BridgeError("RESOURCE_FAILED", "inline_resource_mime_rejected");
        if (!countedData.has(value)) {
          const comma = value.indexOf(",");
          if (comma < 0) throw new BridgeError("RESOURCE_FAILED", "inline_resource_invalid");
          const body = value.slice(comma + 1);
          const size = /;base64$/iu.test(value.slice(0, comma)) ? Math.ceil(body.length * 0.75) - (body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0) : new TextEncoder().encode(decodeURIComponent(body)).byteLength;
          if (size > limits.resourceBytes || size > limits.totalResourceBytes - inlineBytes) throw new BridgeError("CAPTURE_TOO_LARGE", "inline_resource_bytes_exceeded");
          if (kind === "image") inspectSVGData(value);
          inlineBytes += size;
          countedData.add(value);
        }
        return value;
      };
      const imageURL = (value: string): string => {
        if (failedImages.has(value)) return emptyImageDataURL;
        try { return validateData(substituteURL(value, imageResources), "image"); }
        catch (error) {
          if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
          failedImages.add(value);
          logResourceFailure("renderer", "image", error);
          return emptyImageDataURL;
        }
      };
      const trackImage = (data: string, replace: () => void) => {
        if (data === emptyImageDataURL || data.startsWith("#")) return;
        let writers = imageWriters.get(data);
        if (!writers) { writers = new Set(); imageWriters.set(data, writers); }
        writers.add(replace);
      };
      const replaceFailedCSS = (value: string): string => {
        const ast = cssTree.parse(value, { context: "value" });
        cssTree.walk(ast, (node) => { if (node.type === "Url" && failedImages.has(node.value)) node.value = emptyImageDataURL; });
        return cssTree.generate(ast);
      };
      const readable = readableColors();
      const bindStyle = (style: Record<string, string>, apply: (css: string) => void) => {
        const values = Object.entries(style).map(([property, frozenValue]) => {
          if (!/^(?:--[a-zA-Z0-9_-]+|-?[a-zA-Z][a-zA-Z0-9-]*)$/u.test(property) || typeof frozenValue !== "string") throw new BridgeError("INVALID_REQUEST");
          const value = readable(frozenValue);
          if (!/url\s*\(/iu.test(value)) return property + ":" + value;
          const urls = new Set<string>();
          try {
            const ast = cssTree.parse(value, { context: "value" });
            cssTree.walk(ast, (node) => {
              if (node.type !== "Url" || node.value.startsWith("#")) return;
              node.value = imageURL(node.value);
              urls.add(node.value);
            });
            return { property, value: cssTree.generate(ast), urls };
          } catch (error) {
            if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
            logResourceFailure("renderer", "image", error, { property });
            return property + ":none";
          }
        });
        const update = () => apply(values.map((entry) => typeof entry === "string" ? entry : entry.property + ":" + entry.value).join(";"));
        for (const entry of values) if (typeof entry !== "string") for (const data of entry.urls) trackImage(data, () => { entry.value = replaceFailedCSS(entry.value); update(); });
        update();
      };
      const restore = (frozen: FrozenNode): Node => {
        check();
        if (++nodes > limits.nodes) throw new BridgeError("CAPTURE_TOO_LARGE");
        if (frozen.type === "text") return document.createTextNode(frozen.text);
        if (frozen.type !== "element" || !/^[a-zA-Z][a-zA-Z0-9-]*$/u.test(frozen.tag)) throw new BridgeError("CAPTURE_UNSUPPORTED", "snapshot_node_unsupported");
        if (forbiddenTags.has(frozen.tag.toLowerCase())) throw new BridgeError("CAPTURE_UNSUPPORTED", "snapshot_tag_forbidden", { tag: frozen.tag.toLowerCase() });
        const node = frozen.svg ? document.createElementNS("http://www.w3.org/2000/svg", frozen.tag) : document.createElement(frozen.tag);
        for (const [name, value] of Object.entries(frozen.attributes)) {
          if (/^on/iu.test(name) || forbiddenAttributes.has(name.toLowerCase()) || typeof value !== "string") throw new BridgeError("INVALID_REQUEST");
          if (["src", "href", "xlink:href"].includes(name.toLowerCase())) {
            if (name !== "src" && value.startsWith("#")) node.setAttribute(name, value);
            else { const data = imageURL(value); node.setAttribute(name, data); trackImage(data, () => node.setAttribute(name, emptyImageDataURL)); }
          } else node.setAttribute(name, value);
        }
        bindStyle(frozen.style, (css) => node.setAttribute("style", css));
        const id = "capture-" + nodes;
        node.setAttribute("data-dokod-capture-id", id);
        for (const [pseudo, style] of [["before", frozen.before], ["after", frozen.after]] as const) if (style) {
          const selector = '[data-dokod-capture-id="' + id + '"]::' + pseudo;
          bindStyle(style, (css) => { pseudoRules.set(selector, selector + "{" + css + "}"); pseudoStyle.textContent = [...pseudoRules.values()].join("\n"); });
        }
        for (const child of frozen.children) node.appendChild(restore(child));
        scrolls.push({ node, left: frozen.scrollLeft, top: frozen.scrollTop });
        return node;
      };
      const root = restore(snapshot.root) as HTMLElement;
      if (root.localName !== "html") throw new BridgeError("INVALID_REQUEST");
      document.replaceChild(root, document.documentElement);
      const fontStyle = document.createElement("style");
      const fontRules: string[] = [];
      for (const face of snapshot.fontFaces) {
        if (typeof face !== "string") throw new BridgeError("INVALID_REQUEST");
        try {
          const ast = cssTree.parse(face, { context: "stylesheet" });
          if (ast.type !== "StyleSheet" || [...ast.children].some((node) => node.type !== "Atrule" || node.name.toLowerCase() !== "font-face")) throw new BridgeError("INVALID_REQUEST");
          fontRules.push(substituteCSS(face, resources, true, (url) => { if (!url.startsWith("#")) validateData(url, "font"); }));
        }
        catch (error) { if (isCaptureInterrupted(error, deadlineAt, signal)) throw error; logResourceFailure("renderer", "font", error); }
      }
      fontStyle.textContent = fontRules.join("\n");
      (document.head || root).append(fontStyle, pseudoStyle);
      for (const scroll of scrolls) { scroll.node.scrollLeft = scroll.left; scroll.node.scrollTop = scroll.top; }
      window.scrollTo(snapshot.viewport.scrollX, snapshot.viewport.scrollY);
      const imageDeadline = Math.min(deadlineAt, Date.now() + limits.resourceMs);
      const imageController = new AbortController();
      const imageSignal = AbortSignal.any([combined, imageController.signal]);
      const imageTimer = setTimeout(() => imageController.abort(), Math.max(1, imageDeadline - Date.now()));
      const imageEntries = [...imageWriters.entries()];
      let imageCursor = 0;
      const imageWorker = async () => {
        while (imageCursor < imageEntries.length) {
          const [src, writers] = imageEntries[imageCursor++];
          const image = new Image();
          try {
            checkDeadline(imageDeadline, imageSignal);
            image.src = src;
            await abortable(image.decode(), imageSignal, imageDeadline);
            if (!image.naturalWidth || !image.naturalHeight) throw new BridgeError("RESOURCE_FAILED", "image_dimensions_missing");
          } catch (error) {
            if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
            failedImages.add(src);
            for (const replace of writers) replace();
            logResourceFailure("renderer", "image", error, { reason: "image_decode_failed" });
          } finally { image.src = emptyImageDataURL; }
        }
      };
      const imageWorkers = Array.from({ length: Math.min(limits.resourceConcurrency, imageEntries.length) }, imageWorker);
      try { await Promise.all(imageWorkers); }
      catch (error) { imageController.abort(); await Promise.allSettled(imageWorkers); throw error; }
      finally { clearTimeout(imageTimer); imageController.abort(); }

      // Start font matching/layout before observing the FontFaceSet's readiness.
      root.getBoundingClientRect();
      const fontDeadline = Math.min(deadlineAt, Date.now() + limits.resourceMs);
      const fontController = new AbortController();
      const fontSignal = AbortSignal.any([combined, fontController.signal]);
      const fontTimer = setTimeout(() => fontController.abort(), Math.max(1, fontDeadline - Date.now()));
      let fontWaitFailed = false;
      try { await abortable(document.fonts.ready, fontSignal, fontDeadline); }
      catch (error) {
        if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
        fontWaitFailed = true;
        logResourceFailure("renderer", "font", error, { reason: "font_decode_incomplete" });
      } finally { clearTimeout(fontTimer); fontController.abort(); }
      const failedFonts = new Set<string>();
      for (const font of document.fonts) if (font.status === "error" || fontWaitFailed && font.status !== "loaded") {
        failedFonts.add(descriptorKey(font.family, font.style, font.weight, font.stretch, font.unicodeRange));
        logResourceFailure("renderer", "font", new BridgeError("RESOURCE_FAILED", font.status === "error" ? "font_decode_failed" : "font_decode_incomplete"));
      }
      if (failedFonts.size && fontStyle.sheet) {
        const retained: string[] = [];
        for (const rule of fontStyle.sheet.cssRules) {
          if (rule.type !== 5) throw new BridgeError("INVALID_REQUEST");
          const style = (rule as CSSFontFaceRule).style;
          const key = descriptorKey(style.getPropertyValue("font-family"), style.getPropertyValue("font-style") || "normal", style.getPropertyValue("font-weight") || "normal", style.getPropertyValue("font-stretch") || "normal", style.getPropertyValue("unicode-range") || "U+0-10FFFF");
          if (!failedFonts.has(key)) retained.push(rule.cssText);
        }
        // Updating text also removes failed definitions from html2canvas's cloned document.
        fontStyle.textContent = retained.join("\n");
      }
      check();
      const canvas = await abortable(html2canvas(root, {
        x: snapshot.viewport.scrollX, y: snapshot.viewport.scrollY,
        width: snapshot.viewport.width, height: snapshot.viewport.height,
        windowWidth: snapshot.viewport.width, windowHeight: snapshot.viewport.height,
        scrollX: snapshot.viewport.scrollX, scrollY: snapshot.viewport.scrollY,
        scale: 1, allowTaint: false, useCORS: false, logging: false,
        imageTimeout: Math.min(limits.resourceMs, Math.max(1, deadlineAt - Date.now())),
        removeContainer: true,
      }), combined, deadlineAt);
      check();
      if (canvas.width !== snapshot.viewport.width || canvas.height !== snapshot.viewport.height) throw new BridgeError("CAPTURE_FAILED");
      const blob = await abortable(new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png")), combined, deadlineAt);
      canvas.width = canvas.height = 0;
      check();
      if (!blob || blob.type !== "image/png" || !blob.size) throw new BridgeError("CAPTURE_FAILED");
      if (blob.size > limits.resourceBytes) throw new BridgeError("CAPTURE_TOO_LARGE");
      return { bytes: await blob.arrayBuffer(), width: snapshot.viewport.width, height: snapshot.viewport.height, mimeType: "image/png" };
    } catch (error) {
      if (Date.now() >= deadlineAt) throw new BridgeError("TIMEOUT");
      if (signal.aborted) throw new BridgeError("CANCELLED");
      throw error instanceof BridgeError ? error : renderFailure(error);
    } finally {
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("securitypolicyviolation", onViolation);
      for (const frame of document.querySelectorAll("iframe.html2canvas-container")) frame.remove();
    }
  }
}
