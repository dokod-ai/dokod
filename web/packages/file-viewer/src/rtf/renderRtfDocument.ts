/// <reference path="./rtfjs.d.ts" />
import {
  parseRtfStructure,
  type RtfTableBlock,
} from "./parseRtfStructure.ts";

interface RtfJsDocument {
  render(): Promise<HTMLElement[]>;
}

interface RtfJsModule {
  Document: new (
    buffer: ArrayBuffer,
    settings?: Record<string, unknown>
  ) => RtfJsDocument;
  loggingEnabled?: (enabled: boolean) => void;
}

let cachedRtfJsPromise: Promise<RtfJsModule> | null = null;

async function loadRtfJs(): Promise<RtfJsModule> {
  if (!cachedRtfJsPromise) {
    cachedRtfJsPromise = import("rtf.js/dist/RTFJS.bundle.js").then((mod) => {
      const resolved = mod.RTFJS ?? mod.default ?? (mod as unknown as RtfJsModule);
      resolved.loggingEnabled?.(false);
      return resolved;
    });
  }
  return cachedRtfJsPromise;
}

export async function renderRtfDocumentToElements(
  buffer: ArrayBuffer,
  options?: {
    readonly signal?: AbortSignal;
    readonly doc?: Document;
  }
): Promise<HTMLElement[]> {
  options?.signal?.throwIfAborted();
  const RTFJS = await loadRtfJs();
  options?.signal?.throwIfAborted();

  const parsed = parseRtfStructure(buffer);
  const domDoc = options?.doc ?? document;

  if (!parsed.hasTables) {
    const rtfDoc = new RTFJS.Document(buffer, {});
    return sanitizeRtfLinks(await rtfDoc.render());
  }

  const output: HTMLElement[] = [];

  for (const block of parsed.blocks) {
    options?.signal?.throwIfAborted();
    if (block.kind === "fragment") {
      const elements = await renderFragment(RTFJS, block.rtfBytes);
      trimTrailingEmptyParagraphArtifact(elements);
      output.push(...elements);
    } else {
      const tableWrapper = await renderTableBlock(RTFJS, block, domDoc, options?.signal);
      if (tableWrapper) {
        output.push(tableWrapper);
      }
    }
  }

  return sanitizeRtfLinks(output);
}

const SAFE_RTF_LINK_SCHEME = /^(?:https?:\/\/|mailto:|tel:)/iu;
const HTTP_LINK_SCHEME = /^https?:\/\//iu;
const ASCII_CONTROL_CHAR = /[\u0000-\u001f\u007f]/u;

function sanitizeRtfLinks(elements: HTMLElement[]): HTMLElement[] {
  for (const el of elements) {
    const anchors: Element[] = el.tagName === "A" ? [el] : [];
    anchors.push(...el.querySelectorAll("a"));
    for (const anchor of anchors) {
      const rawHref = anchor.getAttribute("href")?.trim() ?? "";
      const allowed =
        rawHref.length > 0 &&
        !ASCII_CONTROL_CHAR.test(rawHref) &&
        (rawHref.startsWith("#") || SAFE_RTF_LINK_SCHEME.test(rawHref));
      if (!allowed) {
        anchor.removeAttribute("href");
        anchor.removeAttribute("target");
        anchor.removeAttribute("rel");
      } else if (HTTP_LINK_SCHEME.test(rawHref)) {
        anchor.setAttribute("href", rawHref);
        anchor.setAttribute("target", "_blank");
        anchor.setAttribute("rel", "noopener noreferrer");
      } else {
        anchor.setAttribute("href", rawHref);
        anchor.removeAttribute("target");
        anchor.removeAttribute("rel");
      }
    }
  }
  return elements;
}

async function renderFragment(
  RTFJS: RtfJsModule,
  rtfBytes: Uint8Array
): Promise<HTMLElement[]> {
  const slice = toArrayBuffer(rtfBytes);
  const rtfDoc = new RTFJS.Document(slice, {});
  return rtfDoc.render();
}

async function renderTableBlock(
  RTFJS: RtfJsModule,
  block: RtfTableBlock,
  domDoc: Document,
  signal?: AbortSignal
): Promise<HTMLElement | null> {
  if (block.rows.length === 0) return null;

  const wrapper = domDoc.createElement("div");
  wrapper.className = "dokod-rtf-table-wrap";

  const table = domDoc.createElement("table");
  table.className = "dokod-rtf-table";

  const totalTwips = block.columnWidthsTwips.reduce((sum, width) => sum + width, 0);
  if (block.columnWidthsTwips.length > 0 && totalTwips > 0) {
    table.dataset.rtfLayout = "fixed";
    const colgroup = domDoc.createElement("colgroup");
    for (const width of block.columnWidthsTwips) {
      const col = domDoc.createElement("col");
      const pct = Math.max(1, (width / totalTwips) * 100);
      col.style.width = `${pct.toFixed(2)}%`;
      colgroup.appendChild(col);
    }
    table.appendChild(colgroup);
  }

  const tbody = domDoc.createElement("tbody");

  for (const row of block.rows) {
    signal?.throwIfAborted();
    const tr = domDoc.createElement("tr");
    if (row.isHeader) {
      tr.dataset.rtfHeader = "true";
    }

    for (const cell of row.cells) {
      signal?.throwIfAborted();
      const cellEl = domDoc.createElement(row.isHeader ? "th" : "td");
      if (cell.colSpan > 1) {
        cellEl.colSpan = cell.colSpan;
      }
      if (cell.rowSpan > 1) {
        cellEl.rowSpan = cell.rowSpan;
      }
      if (cell.vAlign === "center") {
        cellEl.style.verticalAlign = "middle";
      } else if (cell.vAlign === "bottom") {
        cellEl.style.verticalAlign = "bottom";
      }

      if (!cell.isEmpty) {
        const rendered = await renderFragment(RTFJS, cell.rtfBytes);
        trimTrailingEmptyParagraphArtifact(rendered);
        for (const el of rendered) {
          cellEl.appendChild(el);
        }
      }

      tr.appendChild(cellEl);
    }

    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  wrapper.appendChild(table);
  return wrapper;
}

/**
 * rtf.js creates a new trailing empty <div> whenever a fragment ends with \par.
 * Drop that single trailing empty artifact so cells and paragraphs before a
 * table do not get spurious trailing whitespace, while preserving intentional
 * multi-paragraph breaks.
 */
function trimTrailingEmptyParagraphArtifact(elements: HTMLElement[]): void {
  if (elements.length <= 1) return;
  const last = elements[elements.length - 1];
  if (!last || last.tagName !== "DIV") return;
  if (isVisuallyEmptyElement(last)) {
    elements.pop();
  }
}

function isVisuallyEmptyElement(el: HTMLElement): boolean {
  if ((el.textContent ?? "").trim().length > 0) return false;
  return el.querySelector("img, svg, canvas, table, hr, br") === null;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
