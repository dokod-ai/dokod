import * as cssTree from "css-tree";
import { limits } from "../contract.ts";
import { abortable, BridgeError, checkDeadline, isCaptureInterrupted, logResourceFailure } from "./core.ts";
import { bytesToData } from "./resources.ts";

type FontRule = { declarations: [string, string][]; base: string };
const familyName = (value: string): string => value.trim().replace(/^(["'])(.*)\1$/u, "$2").toLowerCase();
const words = (value: string): string => value.trim().toLowerCase().replace(/\s+/gu, " ");
function weight(value: string): string { return words(value).replace(/\bnormal\b/gu, "400").replace(/\bbold\b/gu, "700"); }
function stretch(value: string): string {
  const names: Record<string, string> = { "ultra-condensed": "50%", "extra-condensed": "62.5%", condensed: "75%", "semi-condensed": "87.5%", normal: "100%", "semi-expanded": "112.5%", expanded: "125%", "extra-expanded": "150%", "ultra-expanded": "200%" };
  return words(value).split(" ").map((part) => names[part] ?? part).join(" ");
}
function unicodeRange(value: string): string {
  return value.split(",").map((part) => {
    const range = part.trim().match(/^u\+([\da-f?]+)(?:-([\da-f]+))?$/iu);
    if (!range) throw new BridgeError("CAPTURE_UNSUPPORTED", "font_unicode_range_unsupported", { resourceKind: "font" });
    const low = parseInt(range[1].replace(/\?/gu, "0"), 16);
    const high = parseInt(range[2] ?? range[1].replace(/\?/gu, "f"), 16);
    return [low, high];
  }).sort(([a], [b]) => a - b).map(([low, high]) => low + "-" + high).join(",");
}
export function descriptorKey(family: string, style: string, fontWeight: string, fontStretch: string, range: string): string {
  return JSON.stringify([familyName(family), words(style), weight(fontWeight), stretch(fontStretch), unicodeRange(range)]);
}

/** Export only loaded faces used by the frozen viewport, using the source browser's read authority. */
export async function exportFontFaces(families: ReadonlySet<string>, deadlineAt: number, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<string[]> {
  checkDeadline(deadlineAt, signal);
  const preparationDeadline = Math.min(deadlineAt, Date.now() + limits.resourceMs);
  const wantedFamilies = new Set([...families].flatMap((value) => {
    const parsed = cssTree.parse(value, { context: "value" });
    const names: string[] = [];
    let current = "";
    cssTree.walk(parsed, (node) => {
      if (node.type === "Operator" && node.value === ",") { names.push(familyName(current)); current = ""; }
      else if (node.type === "String") current += node.value;
      else if (node.type === "Identifier") current += (current ? " " : "") + node.name;
    });
    if (current) names.push(familyName(current));
    return names;
  }));
  const operation = new AbortController();
  const combined = AbortSignal.any([signal, operation.signal]);
  let stopReason: "deadline" | "budget" | undefined;
  const stop = (reason: "deadline" | "budget") => { stopReason ??= reason; operation.abort(); };
  const stoppedFailure = () => stopReason === "budget" ? new BridgeError("CAPTURE_TOO_LARGE", "font_total_bytes_exceeded", { resourceKind: "font" }) : new BridgeError("TIMEOUT", "font_preparation_timeout", { resourceKind: "font" });
  const timer = setTimeout(() => stop("deadline"), Math.max(1, preparationDeadline - Date.now()));
  const supports = (condition: string): boolean => CSS.supports("(" + condition + ")");
  const result: string[] = [];
  const recover = (kind: "font" | "stylesheet", error: unknown) => {
    if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
    logResourceFailure("source", kind, error);
    if (combined.aborted || Date.now() >= preparationDeadline) throw error;
  };
  let totalBytes = 0;
  let visitedRules = 0;
  const requests = new Map<string, Promise<{ bytes: Uint8Array; mime: string }>>();
  const fetchResource = (value: string, base: string, kind: "stylesheet" | "font"): Promise<{ bytes: Uint8Array; mime: string }> => {
    const url = new URL(value, base);
    const localBlob = url.protocol === "blob:" && url.origin === location.origin;
    const inline = url.protocol === "data:";
    if (url.username || url.password || (!inline && !localBlob && url.protocol !== "https:") || (url.origin === location.origin && url.pathname.startsWith("/__cloud_annotations/"))) throw new BridgeError("CAPTURE_UNSUPPORTED", "font_resource_address_unsupported", { resourceKind: "font", protocol: url.protocol, sameOrigin: url.origin === location.origin });
    const key = kind + ":" + url.href;
    const existing = requests.get(key);
    if (existing) return existing;
    if (stopReason) throw stoppedFailure();
    if (totalBytes >= limits.totalResourceBytes) { stop("budget"); throw stoppedFailure(); }
    if (requests.size >= limits.nodes) throw new BridgeError("CAPTURE_TOO_LARGE");
    const result = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.min(limits.resourceMs, Math.max(1, preparationDeadline - Date.now())));
      const requestSignal = AbortSignal.any([combined, controller.signal]);
      let response: Response | undefined;
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      try {
        checkDeadline(preparationDeadline, requestSignal);
        const sameOrigin = url.origin === location.origin && !inline && !localBlob;
        if (sameOrigin && kind === "stylesheet") throw new BridgeError("CAPTURE_UNSUPPORTED", "stylesheet_rules_inaccessible", { sameOrigin: true });
        const fetched = fetcher(url.href, { method: "GET", mode: "cors", credentials: sameOrigin || localBlob ? "same-origin" : "omit", redirect: "error", cache: "no-store", signal: requestSignal }).then((value) => {
          if (!requestSignal.aborted) return value;
          void value.body?.cancel().catch(() => {});
          throw new BridgeError("CANCELLED");
        });
        response = await abortable(fetched, requestSignal, preparationDeadline);
        if (!response.ok || !response.body || response.redirected || response.type === "opaque" || response.type === "opaqueredirect") throw new BridgeError("RESOURCE_FAILED", kind + "_response_rejected", { resourceKind: "font" });
        let mime = (response.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
        if (kind === "stylesheet" ? mime !== "text/css" : !/^(?:font\/(?:woff2?|ttf|otf)|application\/(?:font-woff|vnd\.ms-opentype|x-font-ttf|x-font-opentype|octet-stream))$/u.test(mime)) throw new BridgeError("RESOURCE_FAILED", kind + "_mime_rejected", { resourceKind: "font" });
        const length = Number(response.headers.get("content-length"));
        if (length > limits.resourceBytes) throw new BridgeError("CAPTURE_TOO_LARGE", "font_resource_size_exceeded", { resourceKind: "font" });
        if (length > limits.totalResourceBytes - totalBytes) { stop("budget"); throw stoppedFailure(); }
        reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        while (true) {
          const next = await abortable(reader.read(), requestSignal, preparationDeadline);
          checkDeadline(preparationDeadline, requestSignal);
          if (next.done) break;
          if (next.value.byteLength > limits.totalResourceBytes - totalBytes) { totalBytes = limits.totalResourceBytes; stop("budget"); throw stoppedFailure(); }
          size += next.value.byteLength;
          totalBytes += next.value.byteLength;
          if (size > limits.resourceBytes) throw new BridgeError("CAPTURE_TOO_LARGE", "font_resource_size_exceeded", { resourceKind: "font" });
          chunks.push(next.value);
        }
        if (!size) throw new BridgeError("RESOURCE_FAILED", kind + "_empty", { resourceKind: "font" });
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        if (kind === "font") {
          const magic = String.fromCharCode(...bytes.subarray(0, 4));
          const actual = magic === "wOF2" ? "font/woff2" : magic === "wOFF" ? "font/woff" : magic === "OTTO" ? "font/otf" : bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0 ? "font/ttf" : "";
          if (!actual) throw new BridgeError("RESOURCE_FAILED", "font_bytes_rejected", { resourceKind: "font" });
          mime = actual;
        }
        return { bytes, mime };
      } catch (error) {
        if (signal.aborted) throw new BridgeError("CANCELLED");
        if (stopReason) throw stoppedFailure();
        if (controller.signal.aborted || Date.now() >= preparationDeadline) throw new BridgeError("TIMEOUT", "font_preparation_timeout", { resourceKind: "font" });
        if (combined.aborted) throw new BridgeError("TIMEOUT", "font_preparation_timeout", { resourceKind: "font" });
        throw error instanceof BridgeError ? error : new BridgeError("RESOURCE_FAILED", kind + "_fetch_failed", { resourceKind: "font" });
      } finally {
        controller.abort();
        if (reader) { await abortable(reader.cancel().catch(() => {}), combined, preparationDeadline).catch(() => {}); reader.releaseLock(); }
        else if (response?.body) await abortable(response.body.cancel().catch(() => {}), combined, preparationDeadline).catch(() => {});
        clearTimeout(timeout);
      }
    })();
    requests.set(key, result);
    return result;
  };
  try {
    try { await abortable(document.fonts.ready, combined, preparationDeadline); }
    catch (error) { recover("font", error); }
    checkDeadline(preparationDeadline, combined);
    const loaded = new Set<string>();
    for (const face of document.fonts) {
      if (!wantedFamilies.has(familyName(face.family))) continue;
      if (face.status === "error") logResourceFailure("source", "font", new BridgeError("RESOURCE_FAILED", "font_source_load_failed", { resourceKind: "font" }));
      if (face.status !== "loaded") continue;
      try { loaded.add(descriptorKey(face.family, face.style, face.weight, face.stretch, face.unicodeRange)); }
      catch (error) { recover("font", error); }
    }
    if (!loaded.size) return [];
    const matched = new Set<string>();
    const fonts: FontRule[] = [];
    const sheets = new Set<CSSStyleSheet>();
    const addresses = new Set<string>();
    const addFont = (declarations: [string, string][], base: string) => {
      const values = new Map(declarations);
      if (!values.has("font-family") || !wantedFamilies.has(familyName(values.get("font-family")!))) return;
      const key = descriptorKey(values.get("font-family")!, values.get("font-style") ?? "normal", values.get("font-weight") ?? "normal", values.get("font-stretch") ?? "normal", values.get("unicode-range") ?? "U+0-10FFFF");
      if (!loaded.has(key)) return;
      if (!values.has("src")) throw new BridgeError("CAPTURE_UNSUPPORTED", "font_definition_unavailable", { resourceKind: "font" });
      matched.add(key);
      fonts.push({ declarations, base });
    };
    const readText = async (text: string, base: string) => {
      let ast: cssTree.CssNode;
      try { ast = cssTree.parse(text, { parseValue: false, parseRulePrelude: false }); }
      catch { throw new BridgeError("CAPTURE_UNSUPPORTED", "font_stylesheet_parse_failed", { resourceKind: "font" }); }
      const visit = async (nodes: cssTree.List<cssTree.CssNode>) => {
        for (const node of nodes) {
          checkDeadline(preparationDeadline, combined);
          if (++visitedRules > limits.nodes) throw new BridgeError("CAPTURE_TOO_LARGE");
          if (node.type !== "Atrule") continue;
          const name = node.name.toLowerCase();
          try {
            if (name === "font-face" && node.block) {
              addFont([...node.block.children].filter((child): child is cssTree.Declaration => child.type === "Declaration").map((declaration) => [declaration.property.toLowerCase(), cssTree.generate(declaration.value)]), base);
            } else if (name === "import" && node.prelude?.type === "AtrulePrelude") {
              const parts = [...node.prelude.children];
              const address = parts.shift();
              if (!address || (address.type !== "Url" && address.type !== "String")) throw new BridgeError("CAPTURE_UNSUPPORTED", "font_import_unsupported", { resourceKind: "font" });
              let active = true;
              for (const condition of parts) {
                if (condition.type === "MediaQueryList" && !matchMedia(cssTree.generate(condition)).matches) active = false;
                if (condition.type === "Function" && condition.name.toLowerCase() === "supports") {
                  const text = cssTree.generate(condition).slice(9, -1);
                  if (!supports(text)) active = false;
                }
              }
              if (active) await readAddress(address.value, base);
            } else if (node.block) {
              if (name === "media" && node.prelude && !matchMedia(cssTree.generate(node.prelude)).matches) continue;
              if (name === "supports" && node.prelude && !supports(cssTree.generate(node.prelude))) continue;
              await visit(node.block.children);
            }
          } catch (error) { recover(name === "font-face" ? "font" : "stylesheet", error); }
        }
      };
      if (ast.type !== "StyleSheet") throw new BridgeError("CAPTURE_UNSUPPORTED", "font_stylesheet_parse_failed", { resourceKind: "font" });
      await visit(ast.children);
    };
    const readAddress = async (value: string, base: string) => {
      const url = new URL(value, base).href;
      if (addresses.has(url)) return;
      addresses.add(url);
      const resource = await fetchResource(url, base, "stylesheet");
      await readText(new TextDecoder().decode(resource.bytes), url);
    };
    const readSheet = async (sheet: CSSStyleSheet) => {
      if (sheets.has(sheet) || sheet.disabled || (sheet.media.mediaText && !matchMedia(sheet.media.mediaText).matches)) return;
      sheets.add(sheet);
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; }
      catch (error) {
        if (!(error instanceof DOMException) || error.name !== "SecurityError" || !sheet.href) throw new BridgeError("CAPTURE_UNSUPPORTED", "stylesheet_rules_inaccessible", { resourceKind: "font" });
        await readAddress(sheet.href, document.baseURI);
        return;
      }
      const readRules = async (list: CSSRuleList) => {
        for (const rule of list) {
          checkDeadline(preparationDeadline, combined);
          if (++visitedRules > limits.nodes) throw new BridgeError("CAPTURE_TOO_LARGE");
          try {
            if (rule.type === 5) await readText(rule.cssText, sheet.href || document.baseURI);
            else if (rule.type === 3) {
              const imported = rule as CSSImportRule;
              if (imported.media.mediaText && !matchMedia(imported.media.mediaText).matches) continue;
              if (imported.supportsText && !supports(imported.supportsText)) continue;
              if (imported.styleSheet) await readSheet(imported.styleSheet); else await readAddress(imported.href, sheet.href || document.baseURI);
            } else if ("cssRules" in rule) {
              if (rule.type === 4 && !matchMedia((rule as CSSMediaRule).conditionText).matches) continue;
              if (rule.type === 12 && !CSS.supports((rule as CSSSupportsRule).conditionText)) continue;
              await readRules((rule as CSSGroupingRule).cssRules);
            }
          } catch (error) { recover(rule.type === 5 ? "font" : "stylesheet", error); }
        }
      };
      await readRules(rules);
    };
    for (const sheet of document.styleSheets) {
      try { await readSheet(sheet); }
      catch (error) { recover("stylesheet", error); }
    }
    if ([...loaded].some((key) => !matched.has(key))) logResourceFailure("source", "font", new BridgeError("CAPTURE_UNSUPPORTED", "font_definition_unavailable", { resourceKind: "font" }));
    let cursor = 0;
    const worker = async () => {
      while (cursor < fonts.length && !combined.aborted && Date.now() < preparationDeadline) {
        const index = cursor++;
        const font = fonts[index];
        try {
          const declarations: string[] = [];
          for (const [property, value] of font.declarations) {
            if (property !== "src") { declarations.push(property + ":" + value); continue; }
            const ast = cssTree.parse(value, { context: "value" });
            const urls: cssTree.Url[] = [];
            cssTree.walk(ast, (node) => { if (node.type === "Url") urls.push(node); });
            for (const url of urls) { const resource = await fetchResource(url.value, font.base, "font"); url.value = bytesToData(resource.bytes, resource.mime); }
            declarations.push("src:" + cssTree.generate(ast));
          }
          result[index] = "@font-face{" + declarations.join(";") + "}";
        } catch (error) {
          if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
          logResourceFailure("source", "font", error);
        }
      }
    };
    const workers = Array.from({ length: Math.min(limits.resourceConcurrency, fonts.length) }, worker);
    try { await Promise.all(workers); }
    catch (error) { operation.abort(); await Promise.allSettled(workers); throw error; }
    checkDeadline(deadlineAt, signal);
    if (cursor < fonts.length) logResourceFailure("source", "font", stoppedFailure());
    return [...new Set(result.filter(Boolean))];
  } catch (error) {
    if (signal.aborted) throw new BridgeError("CANCELLED");
    if (Date.now() >= deadlineAt) throw new BridgeError("TIMEOUT");
    if (isCaptureInterrupted(error, deadlineAt, signal)) throw error;
    logResourceFailure("source", "font", error, { reason: "font_preparation_incomplete" });
    return [...new Set(result.filter(Boolean))];
  } finally { clearTimeout(timer); operation.abort(); }
}
