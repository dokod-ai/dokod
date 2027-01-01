/**
 * Structural RTF parser that preserves document headers (fonttbl/colortbl/
 * stylesheet/codepage) and reconstructs RTF tables (\trowd, \cellx, \intbl,
 * \cell, \row, horizontal/vertical cell merges, multi-paragraph cells,
 * embedded \pict, and degraded nested tables) into self-contained RTF
 * fragments ready for rendering via rtf.js.
 */

export type RtfMergeState = "none" | "first" | "continue";
export type RtfVerticalAlign = "top" | "center" | "bottom";

export interface RtfTableCell {
  readonly rtfBytes: Uint8Array;
  readonly colSpan: number;
  readonly rowSpan: number;
  readonly vAlign?: RtfVerticalAlign;
  readonly isEmpty: boolean;
}

export interface RtfTableRow {
  readonly isHeader: boolean;
  readonly cells: readonly RtfTableCell[];
}

export interface RtfTableBlock {
  readonly kind: "table";
  readonly columnWidthsTwips: readonly number[];
  readonly rows: readonly RtfTableRow[];
}

export interface RtfFragmentBlock {
  readonly kind: "fragment";
  readonly rtfBytes: Uint8Array;
}

export type RtfDocumentBlock = RtfFragmentBlock | RtfTableBlock;

export interface ParsedRtfDocument {
  readonly hasTables: boolean;
  readonly blocks: readonly RtfDocumentBlock[];
}

interface ChpState {
  f?: number;
  fs?: number;
  b?: boolean;
  i?: boolean;
  ul?: string;
  strike?: boolean;
  striked?: boolean;
  cf?: number;
  highlight?: number;
  superSub?: "none" | "super" | "sub";
}

interface PapState {
  intbl: boolean;
  itap: number;
  align?: "ql" | "qc" | "qr" | "qj";
  sb?: number;
  sa?: number;
  charType?: "loch" | "hich" | "dbch";
}

interface GroupFrame {
  chp: ChpState;
  pap: PapState;
  ucn: number;
  openedInBuffer: RawFragmentBuffer | null;
}

interface RawFragmentBuffer {
  prefix: string;
  bytes: number[];
  openBraces: number;
  hasContent: boolean;
}

interface RawCellDef {
  rightTwips: number;
  hMerge: RtfMergeState;
  vMerge: RtfMergeState;
  vAlign?: RtfVerticalAlign;
}

interface RawRowDef {
  isHeader: boolean;
  trleft: number;
  cells: RawCellDef[];
}

interface RawCell {
  buffer: RawFragmentBuffer;
}

interface RawRow {
  rowDef: RawRowDef | null;
  cells: RawCell[];
}

interface ActiveTable {
  rows: RawRow[];
  pendingRowDef: RawRowDef | null;
  lastRowDef: RawRowDef | null;
  implicitIntbl: boolean;
  pendingCellFlags: {
    hMerge: RtfMergeState;
    vMerge: RtfMergeState;
    vAlign?: RtfVerticalAlign;
  };
  pendingCells: RawCell[];
  currentCell: RawFragmentBuffer | null;
}

type RawBlock =
  | { readonly kind: "fragment"; readonly buffer: RawFragmentBuffer }
  | { readonly kind: "table"; readonly rows: readonly RawRow[] };

const HEADER_GROUP_DESTINATIONS = new Set([
  "fonttbl",
  "colortbl",
  "stylesheet",
  "info",
]);

const OPAQUE_CONTENT_DESTINATIONS = new Set([
  "pict",
  "shppict",
  "nonshppict",
  "field",
  "upr",
]);

const SKIP_DESTINATIONS = new Set([
  "header",
  "headerf",
  "headerl",
  "headerr",
  "footer",
  "footerf",
  "footerl",
  "footerr",
  "footnote",
  "ftncn",
  "ftnsep",
  "ftnsepc",
  "private1",
  "rxe",
  "tc",
  "txe",
  "xe",
  "listtable",
  "listoverridetable",
  "revtbl",
  "rsidtbl",
  "generator",
  "fldinst",
  "nesttableprops",
  "nonesttables",
  "themedata",
  "colorschememapping",
  "latentstyles",
  "datastore",
  "xmlnstbl",
  "pgdsctbl",
  "mmathPr",
  "filetbl",
  "pnseclvl",
  "pntext",
  "listtext",
  "bkmkstart",
  "bkmkend",
  "object",
  "objdata",
  "datafield",
  "themedata",
]);

const KEEP_IGNORABLE_DESTINATIONS = new Set([
  "shppict",
  "nonshppict",
  "pict",
  "field",
  "fldrslt",
  "upr",
  "ud",
]);

const DOC_HEADER_KEYWORDS = new Set([
  "rtf",
  "ansi",
  "mac",
  "pc",
  "pca",
  "ansicpg",
  "deff",
  "adeff",
  "paperw",
  "paperh",
  "margl",
  "margr",
  "margt",
  "margb",
  "facingp",
  "landscape",
  "pgnstart",
]);

const CONTENT_CONTROL_WORDS = new Set([
  "tab",
  "emdash",
  "endash",
  "emspace",
  "enspace",
  "qmspace",
  "bullet",
  "lquote",
  "rquote",
  "ldblquote",
  "rdblquote",
]);

const UNDERLINE_KEYWORDS = new Set([
  "ul",
  "uld",
  "uldash",
  "uldashd",
  "uldashdd",
  "uldb",
  "ulhwave",
  "ulldash",
  "ulth",
  "ulthd",
  "ulthdash",
  "ulthdashd",
  "ulthdashdd",
  "ululdbwave",
  "ulw",
  "ulwave",
]);

const TABLE_PROP_EXACT = new Set([
  "tcelld",
  "lastrow",
  "trgaph",
  "trrh",
  "trql",
  "trqr",
  "trqc",
  "trautofit",
  "trkeep",
  "trbrdrt",
  "trbrdrl",
  "trbrdrb",
  "trbrdrr",
  "trbrdrh",
  "trbrdrv",
  "clbrdrt",
  "clbrdrl",
  "clbrdrb",
  "clbrdrr",
  "clshdng",
  "clcbpat",
  "clcfpat",
  "clpadt",
  "clpadl",
  "clpadb",
  "clpadr",
  "clpadft",
  "clpadfl",
  "clpadfb",
  "clpadfr",
  "clftsWidth",
  "clwWidth",
  "clNoWrap",
  "clfittext",
]);

const CELL_BOUNDARY_TOLERANCE_TWIPS = 20;
// rtf.js resets parser.state.chp/pap on \plain and \pard without emitting a
// renderer.setChp/setPap instruction until a subsequent property keyword runs.
const RTF_RESET_CHP =
  "\\plain\\b0\\i0\\ulnone\\strike0\\striked0\\cf0\\highlight0\\nosupersub\\fs24 ";
const RTF_RESET_PAP = "\\pard\\ql\\sb0\\sa0 ";

export function hasRtfSignature(bytes: Uint8Array): boolean {
  let offset = 0;
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    offset = 3;
  }
  while (
    offset < bytes.byteLength &&
    (bytes[offset] === 0x20 ||
      bytes[offset] === 0x09 ||
      bytes[offset] === 0x0a ||
      bytes[offset] === 0x0d)
  ) {
    offset += 1;
  }
  if (offset + 5 > bytes.byteLength) return false;
  return (
    bytes[offset] === 0x7b && // {
    bytes[offset + 1] === 0x5c && // \
    bytes[offset + 2] === 0x72 && // r
    bytes[offset + 3] === 0x74 && // t
    bytes[offset + 4] === 0x66 // f
  );
}

export function parseRtfStructure(input: ArrayBuffer | Uint8Array): ParsedRtfDocument {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let pos = 0;
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    pos = 3;
  }
  while (pos < bytes.byteLength && isAsciiSpace(bytes[pos]!)) {
    pos += 1;
  }
  if (pos >= bytes.byteLength || bytes[pos] !== 0x7b) {
    return {
      hasTables: false,
      blocks: [{ kind: "fragment", rtfBytes: bytes }],
    };
  }

  const headerKeywords: string[] = [];
  let hasRtfKeyword = false;
  const headerGroups: Uint8Array[] = [];
  const rawBlocks: RawBlock[] = [];
  let sawTable = false;

  const groupStack: GroupFrame[] = [
    {
      chp: {},
      pap: { intbl: false, itap: 0 },
      ucn: 1,
      openedInBuffer: null,
    },
  ];
  pos += 1; // consume opening '{' of root group

  const scan: {
    body: RawFragmentBuffer | null;
    table: ActiveTable | null;
  } = {
    body: null,
    table: null,
  };

  const currentFrame = (): GroupFrame => groupStack[groupStack.length - 1]!;

  const makeBuffer = (frame: GroupFrame): RawFragmentBuffer => ({
    prefix: serializeStatePrefix(frame),
    bytes: [],
    openBraces: 0,
    hasContent: false,
  });

  const flushBody = () => {
    if (scan.body && scan.body.hasContent) {
      rawBlocks.push({ kind: "fragment", buffer: scan.body });
    }
    scan.body = null;
  };

  const ensureTable = (): ActiveTable => {
    if (!scan.table) {
      flushBody();
      sawTable = true;
      scan.table = {
        rows: [],
        pendingRowDef: null,
        lastRowDef: null,
        implicitIntbl: false,
        pendingCellFlags: { hMerge: "none", vMerge: "none" },
        pendingCells: [],
        currentCell: null,
      };
    }
    return scan.table;
  };

  const ensureCell = (): RawFragmentBuffer => {
    const table = ensureTable();
    if (!table.currentCell) {
      table.currentCell = makeBuffer(currentFrame());
    }
    return table.currentCell;
  };

  const commitCurrentCell = (allowEmpty: boolean) => {
    const table = scan.table;
    if (!table) return;
    if (table.currentCell) {
      if (allowEmpty || table.currentCell.hasContent) {
        table.pendingCells.push({ buffer: table.currentCell });
      }
      table.currentCell = null;
    } else if (allowEmpty) {
      table.pendingCells.push({ buffer: makeBuffer(currentFrame()) });
    }
  };

  const commitCurrentRow = () => {
    const table = scan.table;
    if (!table) return;
    if (table.currentCell && table.currentCell.hasContent) {
      table.pendingCells.push({ buffer: table.currentCell });
    }
    table.currentCell = null;

    const rowDef = table.pendingRowDef ?? table.lastRowDef;
    if (table.pendingCells.length > 0) {
      table.rows.push({
        rowDef: rowDef ? cloneRowDef(rowDef) : null,
        cells: table.pendingCells,
      });
    }
    if (rowDef) {
      table.lastRowDef = {
        isHeader: false,
        trleft: rowDef.trleft,
        cells: rowDef.cells.map((cell) => ({
          rightTwips: cell.rightTwips,
          hMerge: "none",
          vMerge: "none",
          vAlign: cell.vAlign,
        })),
      };
    }
    table.pendingRowDef = null;
    table.implicitIntbl = false;
    table.pendingCellFlags = { hMerge: "none", vMerge: "none" };
    table.pendingCells = [];
  };

  const closeTable = () => {
    const table = scan.table;
    if (!table) return;
    if (
      table.pendingCells.length > 0 ||
      (table.currentCell && table.currentCell.hasContent)
    ) {
      commitCurrentRow();
    }
    if (table.rows.length > 0) {
      rawBlocks.push({ kind: "table", rows: table.rows });
    }
    scan.table = null;
  };

  const isInsideTableContent = (): boolean => {
    const table = scan.table;
    if (!table) return false;
    const frame = currentFrame();
    return frame.pap.intbl || table.implicitIntbl;
  };

  const ensureContentTarget = (): RawFragmentBuffer => {
    if (scan.table) {
      if (isInsideTableContent()) {
        return ensureCell();
      }
      closeTable();
    }
    if (!scan.body) {
      scan.body = makeBuffer(currentFrame());
    }
    return scan.body;
  };

  const activeBuffer = (): RawFragmentBuffer | null => {
    if (scan.table) {
      return isInsideTableContent() ? scan.table.currentCell : null;
    }
    return scan.body;
  };

  while (pos < bytes.byteLength && groupStack.length > 0) {
    const ch = bytes[pos]!;

    // Raw CR/LF are ignored in RTF
    if (ch === 0x0d || ch === 0x0a) {
      pos += 1;
      continue;
    }

    if (ch === 0x7b) {
      // '{' - peek group destination to classify header / skip / opaque / normal
      const peek = peekGroupDestination(bytes, pos);
      if (
        groupStack.length === 1 &&
        peek.keyword !== null &&
        HEADER_GROUP_DESTINATIONS.has(peek.keyword)
      ) {
        const end = scanBalancedGroupEnd(bytes, pos);
        headerGroups.push(bytes.subarray(pos, end));
        pos = end;
        continue;
      }

      if (
        peek.keyword !== null &&
        (SKIP_DESTINATIONS.has(peek.keyword) ||
          (peek.ignorable && !KEEP_IGNORABLE_DESTINATIONS.has(peek.keyword)))
      ) {
        pos = scanBalancedGroupEnd(bytes, pos);
        continue;
      }

      if (
        peek.keyword !== null &&
        OPAQUE_CONTENT_DESTINATIONS.has(peek.keyword)
      ) {
        const end = scanBalancedGroupEnd(bytes, pos);
        const target = ensureContentTarget();
        appendSlice(target.bytes, bytes, pos, end);
        target.hasContent = true;
        pos = end;
        continue;
      }

      // Normal inline/formatting group
      const parent = currentFrame();
      const buf = activeBuffer();
      const child: GroupFrame = {
        chp: { ...parent.chp },
        pap: { ...parent.pap },
        ucn: parent.ucn,
        openedInBuffer: buf,
      };
      if (buf) {
        buf.bytes.push(0x7b);
        buf.openBraces += 1;
      }
      groupStack.push(child);
      pos += 1;
      continue;
    }

    if (ch === 0x7d) {
      // '}'
      const popped = groupStack.pop()!;
      pos += 1;
      if (groupStack.length === 0) {
        break;
      }
      const buf = activeBuffer();
      if (buf) {
        if (popped.openedInBuffer === buf && buf.openBraces > 0) {
          buf.bytes.push(0x7d);
          buf.openBraces -= 1;
        } else {
          // Group started outside this fragment; restore parent formatting instead of unmatched '}'
          const restored = currentFrame();
          appendAscii(
            buf.bytes,
            `${RTF_RESET_CHP}${RTF_RESET_PAP}${serializeStatePrefix(restored)}`
          );
        }
      }
      continue;
    }

    if (ch === 0x5c) {
      // '\' control sequence
      const tokenStart = pos;
      pos += 1;
      if (pos >= bytes.byteLength) break;
      const next = bytes[pos]!;

      // Hex escape \'hh
      if (next === 0x27) {
        pos = Math.min(bytes.byteLength, pos + 3);
        const target = ensureContentTarget();
        appendSlice(target.bytes, bytes, tokenStart, pos);
        target.hasContent = true;
        continue;
      }

      // Escaped CR / LF acts as \par
      if (next === 0x0d || next === 0x0a) {
        pos += 1;
        if (next === 0x0d && pos < bytes.byteLength && bytes[pos] === 0x0a) {
          pos += 1;
        }
        const target = ensureContentTarget();
        appendAscii(target.bytes, "\\par ");
        target.hasContent = true;
        continue;
      }

      // Non-alpha control symbol (\{, \}, \\, \~, \_, \-, \*, etc.)
      if (!isAsciiAlpha(next)) {
        pos += 1;
        if (next === 0x2a) {
          // Stray \* outside group start
          continue;
        }
        const target = ensureContentTarget();
        appendSlice(target.bytes, bytes, tokenStart, pos);
        target.hasContent = true;
        continue;
      }

      // Control word: \[a-zA-Z]+(-?[0-9]+)?[ ]?
      const kwStart = pos;
      while (pos < bytes.byteLength && isAsciiAlpha(bytes[pos]!)) {
        pos += 1;
      }
      const keyword = asciiSlice(bytes, kwStart, pos);

      let param: number | null = null;
      const numStart = pos;
      if (pos < bytes.byteLength && bytes[pos] === 0x2d) {
        pos += 1;
      }
      const digitsStart = pos;
      while (pos < bytes.byteLength && isAsciiDigit(bytes[pos]!)) {
        pos += 1;
      }
      if (pos > digitsStart) {
        param = Number.parseInt(asciiSlice(bytes, numStart, pos), 10);
      } else {
        pos = numStart;
      }

      if (pos < bytes.byteLength && bytes[pos] === 0x20) {
        pos += 1;
      }
      const tokenEnd = pos;

      // Handle \binN immediately so binary bytes are never parsed as RTF
      if (keyword === "bin" && param !== null && param > 0) {
        const binEnd = Math.min(bytes.byteLength, pos + param);
        const target = activeBuffer();
        if (target) {
          appendSlice(target.bytes, bytes, tokenStart, binEnd);
        }
        pos = binEnd;
        continue;
      }

      // Document-level header keywords at root group
      if (groupStack.length === 1 && DOC_HEADER_KEYWORDS.has(keyword)) {
        if (keyword === "rtf") {
          hasRtfKeyword = true;
        }
        headerKeywords.push(
          param !== null ? `\\${keyword}${param}` : `\\${keyword}`
        );
        continue;
      }

      const frame = currentFrame();

      // Unicode character count \ucN
      if (keyword === "uc") {
        if (param !== null && param >= 0) {
          frame.ucn = param;
          const buf = activeBuffer();
          if (buf) {
            appendSlice(buf.bytes, bytes, tokenStart, tokenEnd);
          }
        }
        continue;
      }

      // Unicode escape \uN (counts as real content)
      if (keyword === "u") {
        const target = ensureContentTarget();
        appendSlice(target.bytes, bytes, tokenStart, tokenEnd);
        target.hasContent = true;
        // Also copy the exact ucn fallback characters immediately so they stay attached to \uN
        for (let skip = 0; skip < frame.ucn && pos < bytes.byteLength; skip += 1) {
          const b = bytes[pos]!;
          if (b === 0x7b || b === 0x7d) break;
          if (b === 0x5c && pos + 1 < bytes.byteLength) {
            if (bytes[pos + 1] === 0x27 && pos + 3 < bytes.byteLength) {
              appendSlice(target.bytes, bytes, pos, pos + 4);
              pos += 4;
              continue;
            }
            if (!isAsciiAlpha(bytes[pos + 1]!)) {
              appendSlice(target.bytes, bytes, pos, pos + 2);
              pos += 2;
              continue;
            }
            break;
          }
          target.bytes.push(b);
          pos += 1;
        }
        continue;
      }

      // --- Table structural keywords ---
      if (keyword === "trowd") {
        const table = ensureTable();
        table.pendingRowDef = { isHeader: false, trleft: 0, cells: [] };
        table.implicitIntbl = true;
        table.pendingCellFlags = { hMerge: "none", vMerge: "none" };
        continue;
      }

      if (keyword === "trhdr") {
        const table = ensureTable();
        if (!table.pendingRowDef) {
          table.pendingRowDef = { isHeader: false, trleft: 0, cells: [] };
        }
        table.pendingRowDef.isHeader = true;
        continue;
      }

      if (keyword === "trleft") {
        const table = ensureTable();
        if (!table.pendingRowDef) {
          table.pendingRowDef = { isHeader: false, trleft: 0, cells: [] };
        }
        table.pendingRowDef.trleft = param ?? 0;
        continue;
      }

      if (keyword === "clmgf") {
        ensureTable().pendingCellFlags.hMerge = "first";
        continue;
      }
      if (keyword === "clmrg") {
        ensureTable().pendingCellFlags.hMerge = "continue";
        continue;
      }
      if (keyword === "clvmgf") {
        ensureTable().pendingCellFlags.vMerge = "first";
        continue;
      }
      if (keyword === "clvmrg") {
        ensureTable().pendingCellFlags.vMerge = "continue";
        continue;
      }
      if (keyword === "clvertalt") {
        ensureTable().pendingCellFlags.vAlign = "top";
        continue;
      }
      if (keyword === "clvertalc") {
        ensureTable().pendingCellFlags.vAlign = "center";
        continue;
      }
      if (keyword === "clvertalb") {
        ensureTable().pendingCellFlags.vAlign = "bottom";
        continue;
      }

      if (keyword === "cellx") {
        const table = ensureTable();
        if (!table.pendingRowDef) {
          table.pendingRowDef = { isHeader: false, trleft: 0, cells: [] };
        }
        table.pendingRowDef.cells.push({
          rightTwips: param ?? 0,
          hMerge: table.pendingCellFlags.hMerge,
          vMerge: table.pendingCellFlags.vMerge,
          vAlign: table.pendingCellFlags.vAlign,
        });
        table.pendingCellFlags = { hMerge: "none", vMerge: "none" };
        continue;
      }

      if (keyword === "intbl") {
        const wasInCell = Boolean(scan.table?.currentCell);
        frame.pap.intbl = true;
        if (frame.pap.itap === 0) {
          frame.pap.itap = 1;
        }
        const cell = ensureCell();
        if (wasInCell) {
          // Continuing inside the same cell after \pard; resync paragraph & char state
          appendAscii(
            cell.bytes,
            `${RTF_RESET_CHP}${RTF_RESET_PAP}${serializePapPrefix(frame.pap)}${serializeChpPrefix(frame.chp)}`
          );
        }
        continue;
      }

      if (keyword === "itap") {
        const depth = param ?? 1;
        frame.pap.itap = depth;
        if (depth >= 1) {
          const wasInCell = Boolean(scan.table?.currentCell);
          frame.pap.intbl = true;
          const cell = ensureCell();
          if (wasInCell) {
            appendAscii(
              cell.bytes,
              `${RTF_RESET_CHP}${RTF_RESET_PAP}${serializePapPrefix(frame.pap)}${serializeChpPrefix(frame.chp)}`
            );
          }
        } else {
          frame.pap.intbl = false;
        }
        continue;
      }

      if (keyword === "cell") {
        if (!scan.table) {
          // Malformed RTF with \cell outside \trowd/\intbl: recover gracefully
          ensureTable();
        }
        commitCurrentCell(true);
        continue;
      }

      if (keyword === "row") {
        if (scan.table) {
          commitCurrentRow();
        }
        continue;
      }

      // Nested table degradation: separate nested cells/rows cleanly inside the outer cell
      if (keyword === "nestcell") {
        const target = ensureContentTarget();
        appendAscii(target.bytes, "\\tab ");
        target.hasContent = true;
        continue;
      }
      if (keyword === "nestrow") {
        const target = ensureContentTarget();
        appendAscii(target.bytes, "\\par ");
        target.hasContent = true;
        continue;
      }

      // Other table row/cell styling keywords: consume cleanly
      if (isTablePropertyKeyword(keyword)) {
        continue;
      }

      // Paragraph reset \pard (resets intbl, but does NOT close table until non-table content arrives)
      if (keyword === "pard") {
        frame.pap = { intbl: false, itap: 0 };
        if (scan.table) {
          if (
            scan.table.currentCell !== null ||
            scan.table.pendingCells.length > 0 ||
            scan.table.pendingRowDef === null
          ) {
            scan.table.implicitIntbl = false;
          }
        } else if (scan.body) {
          appendAscii(scan.body.bytes, "\\pard ");
        }
        continue;
      }

      // Character reset \plain
      if (keyword === "plain") {
        frame.chp = {};
        const buf = activeBuffer();
        if (buf) {
          appendAscii(buf.bytes, RTF_RESET_CHP);
        }
        continue;
      }

      // Paragraph / line / page breaks
      if (keyword === "par" || keyword === "line") {
        const target = ensureContentTarget();
        appendAscii(target.bytes, `\\${keyword} `);
        target.hasContent = true;
        continue;
      }

      if (keyword === "page" || keyword === "sect") {
        if (scan.table && !isInsideTableContent()) {
          closeTable();
        } else if (scan.body && scan.body.hasContent) {
          appendAscii(scan.body.bytes, "\\par ");
        }
        continue;
      }

      // Inline content symbols (\tab, \emdash, \endash, \bullet, quotes, etc.)
      if (CONTENT_CONTROL_WORDS.has(keyword)) {
        const target = ensureContentTarget();
        appendSlice(target.bytes, bytes, tokenStart, tokenEnd);
        target.hasContent = true;
        continue;
      }

      // Track formatting state updates
      updateFormattingState(frame, keyword, param);
      const buf = activeBuffer();
      if (buf) {
        appendSlice(buf.bytes, bytes, tokenStart, tokenEnd);
      }
      continue;
    }

    // Ordinary text byte
    // Ignore pure whitespace between rows (after \row, before \trowd or \intbl)
    // so pretty-printed RTF indentation doesn't prematurely split a table.
    if (
      scan.table &&
      !isInsideTableContent() &&
      scan.table.currentCell === null &&
      isAsciiSpace(ch)
    ) {
      pos += 1;
      continue;
    }

    const target = ensureContentTarget();
    target.bytes.push(ch);
    target.hasContent = true;
    pos += 1;
  }

  // Finalize any open table or trailing body fragment
  if (scan.table) {
    closeTable();
  }
  flushBody();

  if (!sawTable) {
    return {
      hasTables: false,
      blocks: [{ kind: "fragment", rtfBytes: bytes }],
    };
  }

  // Build shared RTF document header bytes
  const headerOut: number[] = [];
  appendAscii(headerOut, "{");
  if (!hasRtfKeyword) {
    appendAscii(headerOut, "\\rtf1");
  }
  if (headerKeywords.length > 0) {
    appendAscii(headerOut, `${headerKeywords.join("")} `);
  }
  for (const group of headerGroups) {
    appendSlice(headerOut, group, 0, group.byteLength);
  }
  const headerBytes = new Uint8Array(headerOut);

  const materializeFragment = (buf: RawFragmentBuffer): Uint8Array => {
    const out: number[] = [];
    appendSlice(out, headerBytes, 0, headerBytes.byteLength);
    if (buf.prefix.length > 0) {
      appendAscii(out, buf.prefix);
    }
    for (let i = 0; i < buf.bytes.length; i += 1) {
      out.push(buf.bytes[i]!);
    }
    for (let i = 0; i < buf.openBraces; i += 1) {
      out.push(0x7d);
    }
    out.push(0x7d); // close root '{'
    return new Uint8Array(out);
  };

  const blocks: RtfDocumentBlock[] = [];
  for (const raw of rawBlocks) {
    if (raw.kind === "fragment") {
      blocks.push({
        kind: "fragment",
        rtfBytes: materializeFragment(raw.buffer),
      });
    } else {
      const table = finalizeTable(raw.rows, materializeFragment);
      if (table.rows.length > 0) {
        blocks.push(table);
      }
    }
  }

  return {
    hasTables: true,
    blocks,
  };
}

interface MutableTableCell {
  buffers: RawFragmentBuffer[];
  colStart: number;
  colSpan: number;
  rowSpan: number;
  hMerge: RtfMergeState;
  vMerge: RtfMergeState;
  vAlign?: RtfVerticalAlign;
  leftTwips?: number;
  rightTwips?: number;
  covered: boolean;
}

function finalizeTable(
  rawRows: readonly RawRow[],
  materializeFragment: (buf: RawFragmentBuffer) => Uint8Array
): RtfTableBlock {
  // Step 1: Resolve horizontal merges (\clmrg) per row and collect boundary coordinates
  const boundaryCandidates: number[] = [];
  const preparedRows: { isHeader: boolean; cells: MutableTableCell[] }[] = [];

  for (const rawRow of rawRows) {
    if (rawRow.cells.length === 0) continue;
    const rowDef = rawRow.rowDef;
    const rowCells: MutableTableCell[] = [];
    let lastVisible: MutableTableCell | null = null;
    let prevRight = rowDef?.trleft ?? 0;

    if (rowDef && rowDef.cells.length > 0) {
      boundaryCandidates.push(prevRight);
    }

    for (let i = 0; i < rawRow.cells.length; i += 1) {
      const cellDef = rowDef?.cells[i];
      const leftTwips = cellDef ? prevRight : undefined;
      const rightTwips = cellDef ? cellDef.rightTwips : undefined;
      if (cellDef) {
        boundaryCandidates.push(cellDef.rightTwips);
        prevRight = cellDef.rightTwips;
      }

      const hMerge = cellDef?.hMerge ?? "none";
      const vMerge = cellDef?.vMerge ?? "none";
      const cellBuf = rawRow.cells[i]!.buffer;

      if (hMerge === "continue" && lastVisible !== null) {
        lastVisible.colSpan += 1;
        if (rightTwips !== undefined) {
          lastVisible.rightTwips = rightTwips;
        }
        if (cellBuf.hasContent) {
          lastVisible.buffers.push(cellBuf);
        }
        continue;
      }

      const cell: MutableTableCell = {
        buffers: [cellBuf],
        colStart: rowCells.length,
        colSpan: 1,
        rowSpan: 1,
        hMerge,
        vMerge,
        vAlign: cellDef?.vAlign,
        leftTwips,
        rightTwips,
        covered: false,
      };
      rowCells.push(cell);
      lastVisible = cell;
    }

    preparedRows.push({
      isHeader: rowDef?.isHeader ?? false,
      cells: rowCells,
    });
  }

  // Step 2: Build canonical column grid from \cellx boundaries (if present)
  const boundaries = clusterSortedBoundaries(boundaryCandidates);
  const columnWidthsTwips: number[] = [];
  if (boundaries.length >= 2) {
    for (let i = 1; i < boundaries.length; i += 1) {
      const width = boundaries[i]! - boundaries[i - 1]!;
      if (width > 0) {
        columnWidthsTwips.push(width);
      }
    }
  }

  // Align cells to canonical grid columns so implicit \cellx spans & \clvmrg line up accurately
  if (boundaries.length >= 2) {
    for (const row of preparedRows) {
      let fallbackCol = 0;
      for (const cell of row.cells) {
        if (cell.leftTwips !== undefined && cell.rightTwips !== undefined) {
          const startIdx = findNearestBoundaryIndex(boundaries, cell.leftTwips);
          const endIdx = findNearestBoundaryIndex(boundaries, cell.rightTwips);
          cell.colStart = startIdx;
          const gridSpan = Math.max(1, endIdx - startIdx);
          cell.colSpan = Math.max(cell.colSpan, gridSpan);
          fallbackCol = startIdx + cell.colSpan;
        } else {
          cell.colStart = fallbackCol;
          fallbackCol += cell.colSpan;
        }
      }
    }
  } else {
    for (const row of preparedRows) {
      let col = 0;
      for (const cell of row.cells) {
        cell.colStart = col;
        col += cell.colSpan;
      }
    }
  }

  // Step 3: Resolve vertical merges (\clvmgf / \clvmrg) across rows
  const activeAnchorByCol = new Map<number, MutableTableCell>();
  for (const row of preparedRows) {
    const incrementedInRow = new Set<MutableTableCell>();
    for (const cell of row.cells) {
      if (cell.vMerge === "continue") {
        const anchor = activeAnchorByCol.get(cell.colStart);
        if (anchor) {
          if (!incrementedInRow.has(anchor)) {
            anchor.rowSpan += 1;
            incrementedInRow.add(anchor);
          }
          for (const extraBuf of cell.buffers) {
            if (extraBuf.hasContent) {
              anchor.buffers.push(extraBuf);
            }
          }
          cell.covered = true;
          continue;
        }
      }
      // Visible cell becomes the new vertical anchor for its grid columns
      for (let c = cell.colStart; c < cell.colStart + cell.colSpan; c += 1) {
        activeAnchorByCol.set(c, cell);
      }
    }
  }

  // Step 4: Materialize cell RTF byte buffers
  const rows: RtfTableRow[] = [];
  for (const row of preparedRows) {
    const visibleCells: RtfTableCell[] = [];
    for (const cell of row.cells) {
      if (cell.covered) continue;
      const merged = mergeCellBuffers(cell.buffers);
      visibleCells.push({
        rtfBytes: materializeFragment(merged),
        colSpan: cell.colSpan,
        rowSpan: cell.rowSpan,
        vAlign: cell.vAlign,
        isEmpty: !merged.hasContent,
      });
    }
    if (visibleCells.length > 0) {
      rows.push({
        isHeader: row.isHeader,
        cells: visibleCells,
      });
    }
  }

  return {
    kind: "table",
    columnWidthsTwips,
    rows,
  };
}

function mergeCellBuffers(buffers: readonly RawFragmentBuffer[]): RawFragmentBuffer {
  const first = buffers[0]!;
  if (buffers.length === 1) return first;
  const combined: number[] = [...first.bytes];
  let openBraces = first.openBraces;
  let hasContent = first.hasContent;

  for (let i = 1; i < buffers.length; i += 1) {
    const extra = buffers[i]!;
    if (!extra.hasContent) continue;
    for (let k = 0; k < openBraces; k += 1) {
      combined.push(0x7d);
    }
    openBraces = 0;
    if (hasContent) {
      appendAscii(combined, "\\par ");
    }
    if (extra.prefix.length > 0) {
      appendAscii(combined, `${RTF_RESET_CHP}${RTF_RESET_PAP}${extra.prefix}`);
    }
    for (let j = 0; j < extra.bytes.length; j += 1) {
      combined.push(extra.bytes[j]!);
    }
    openBraces = extra.openBraces;
    hasContent = true;
  }

  return {
    prefix: first.prefix,
    bytes: combined,
    openBraces,
    hasContent,
  };
}

function clusterSortedBoundaries(values: readonly number[]): number[] {
  if (values.length < 2) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const clustered: number[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    const val = sorted[i]!;
    if (val - clustered[clustered.length - 1]! > CELL_BOUNDARY_TOLERANCE_TWIPS) {
      clustered.push(val);
    }
  }
  return clustered;
}

function findNearestBoundaryIndex(
  boundaries: readonly number[],
  target: number
): number {
  let bestIndex = 0;
  let bestDistance = Math.abs(boundaries[0]! - target);
  for (let i = 1; i < boundaries.length; i += 1) {
    const dist = Math.abs(boundaries[i]! - target);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function cloneRowDef(def: RawRowDef): RawRowDef {
  return {
    isHeader: def.isHeader,
    trleft: def.trleft,
    cells: def.cells.map((cell) => ({ ...cell })),
  };
}

function updateFormattingState(
  frame: GroupFrame,
  keyword: string,
  param: number | null
): void {
  switch (keyword) {
    case "b":
      frame.chp.b = param === null || param !== 0;
      return;
    case "i":
      frame.chp.i = param === null || param !== 0;
      return;
    case "strike":
      frame.chp.strike = param === null || param !== 0;
      return;
    case "striked":
      frame.chp.striked = param === null || param !== 0;
      return;
    case "ulnone":
      frame.chp.ul = "ulnone";
      return;
    case "f":
      if (param !== null) frame.chp.f = param;
      return;
    case "fs":
      if (param !== null) frame.chp.fs = param;
      return;
    case "cf":
      if (param !== null) frame.chp.cf = param;
      return;
    case "highlight":
      if (param !== null) frame.chp.highlight = param;
      return;
    case "super":
      frame.chp.superSub = "super";
      return;
    case "sub":
      frame.chp.superSub = "sub";
      return;
    case "nosupersub":
      frame.chp.superSub = "none";
      return;
    case "ql":
    case "qc":
    case "qr":
    case "qj":
      frame.pap.align = keyword;
      return;
    case "sb":
      if (param !== null) frame.pap.sb = param;
      return;
    case "sa":
      if (param !== null) frame.pap.sa = param;
      return;
    case "loch":
    case "hich":
    case "dbch":
      frame.pap.charType = keyword;
      return;
    default:
      if (UNDERLINE_KEYWORDS.has(keyword)) {
        frame.chp.ul = param === 0 ? "ulnone" : keyword;
      }
  }
}

function serializeChpPrefix(chp: ChpState): string {
  const parts: string[] = [];
  if (chp.f !== undefined) parts.push(`\\f${chp.f}`);
  if (chp.fs !== undefined) parts.push(`\\fs${chp.fs}`);
  if (chp.b) parts.push("\\b");
  if (chp.i) parts.push("\\i");
  if (chp.ul && chp.ul !== "ulnone") parts.push(`\\${chp.ul}`);
  if (chp.strike) parts.push("\\strike");
  if (chp.striked) parts.push("\\striked");
  if (chp.cf !== undefined) parts.push(`\\cf${chp.cf}`);
  if (chp.highlight !== undefined) parts.push(`\\highlight${chp.highlight}`);
  if (chp.superSub === "super") parts.push("\\super");
  else if (chp.superSub === "sub") parts.push("\\sub");
  return parts.length > 0 ? `${parts.join("")} ` : "";
}

function serializePapPrefix(pap: PapState): string {
  const parts: string[] = [];
  if (pap.align) parts.push(`\\${pap.align}`);
  if (pap.sb !== undefined) parts.push(`\\sb${pap.sb}`);
  if (pap.sa !== undefined) parts.push(`\\sa${pap.sa}`);
  if (pap.charType) parts.push(`\\${pap.charType}`);
  return parts.length > 0 ? `${parts.join("")} ` : "";
}

function serializeStatePrefix(frame: GroupFrame): string {
  const parts: string[] = [];
  if (frame.ucn !== 1) parts.push(`\\uc${frame.ucn}`);
  const papStr = serializePapPrefix(frame.pap).trimEnd();
  const chpStr = serializeChpPrefix(frame.chp).trimEnd();
  if (papStr) parts.push(papStr);
  if (chpStr) parts.push(chpStr);
  return parts.length > 0 ? `${parts.join("")} ` : "";
}

function isTablePropertyKeyword(keyword: string): boolean {
  if (TABLE_PROP_EXACT.has(keyword)) return true;
  if (
    keyword.startsWith("trpadd") ||
    keyword.startsWith("trsp") ||
    keyword.startsWith("trfts") ||
    keyword.startsWith("trw") ||
    keyword.startsWith("trbrdr") ||
    keyword.startsWith("clbrdr") ||
    keyword.startsWith("clpad") ||
    keyword.startsWith("clfts") ||
    keyword.startsWith("clw") ||
    keyword.startsWith("clshd") ||
    keyword.startsWith("clcbpat") ||
    keyword.startsWith("clcfpat") ||
    keyword.startsWith("tblind") ||
    keyword.startsWith("tbllk") ||
    keyword.startsWith("irow") ||
    keyword.startsWith("tsbrdr") ||
    keyword.startsWith("tscell")
  ) {
    return true;
  }
  return false;
}

function peekGroupDestination(
  bytes: Uint8Array,
  openBracePos: number
): { keyword: string | null; ignorable: boolean } {
  let i = openBracePos + 1;
  let ignorable = false;
  while (i < bytes.byteLength && (bytes[i] === 0x0d || bytes[i] === 0x0a)) {
    i += 1;
  }
  if (i + 1 < bytes.byteLength && bytes[i] === 0x5c && bytes[i + 1] === 0x2a) {
    ignorable = true;
    i += 2;
    while (i < bytes.byteLength && (bytes[i] === 0x0d || bytes[i] === 0x0a)) {
      i += 1;
    }
  }
  if (i + 1 >= bytes.byteLength || bytes[i] !== 0x5c) {
    return { keyword: null, ignorable };
  }
  i += 1;
  if (!isAsciiAlpha(bytes[i]!)) {
    return { keyword: null, ignorable };
  }
  const kwStart = i;
  while (i < bytes.byteLength && isAsciiAlpha(bytes[i]!)) {
    i += 1;
  }
  return { keyword: asciiSlice(bytes, kwStart, i), ignorable };
}

function scanBalancedGroupEnd(bytes: Uint8Array, openBracePos: number): number {
  let i = openBracePos + 1;
  let depth = 1;
  while (i < bytes.byteLength && depth > 0) {
    const b = bytes[i]!;
    if (b === 0x7b) {
      depth += 1;
      i += 1;
    } else if (b === 0x7d) {
      depth -= 1;
      i += 1;
    } else if (b === 0x5c) {
      i += 1;
      if (i >= bytes.byteLength) break;
      const next = bytes[i]!;
      if (next === 0x27) {
        i = Math.min(bytes.byteLength, i + 3);
      } else if (!isAsciiAlpha(next)) {
        i += 1;
      } else {
        const kwStart = i;
        while (i < bytes.byteLength && isAsciiAlpha(bytes[i]!)) {
          i += 1;
        }
        const keyword = asciiSlice(bytes, kwStart, i);
        let param: number | null = null;
        const numStart = i;
        if (i < bytes.byteLength && bytes[i] === 0x2d) {
          i += 1;
        }
        const digitsStart = i;
        while (i < bytes.byteLength && isAsciiDigit(bytes[i]!)) {
          i += 1;
        }
        if (i > digitsStart) {
          param = Number.parseInt(asciiSlice(bytes, numStart, i), 10);
        } else {
          i = numStart;
        }
        if (i < bytes.byteLength && bytes[i] === 0x20) {
          i += 1;
        }
        if (keyword === "bin" && param !== null && param > 0) {
          i = Math.min(bytes.byteLength, i + param);
        }
      }
    } else {
      i += 1;
    }
  }
  return i;
}

function appendAscii(out: number[], text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    out.push(text.charCodeAt(i) & 0xff);
  }
}

function appendSlice(
  out: number[],
  src: Uint8Array,
  start: number,
  end: number
): void {
  for (let i = start; i < end; i += 1) {
    out.push(src[i]!);
  }
}

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function isAsciiAlpha(byte: number): boolean {
  return (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a);
}

function isAsciiDigit(byte: number): boolean {
  return byte >= 0x30 && byte <= 0x39;
}

function isAsciiSpace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0d || byte === 0x0a;
}
