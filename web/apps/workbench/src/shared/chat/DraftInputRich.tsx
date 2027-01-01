import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { Extension } from "@tiptap/core";
import { EditorContent, useEditor, type Editor, type JSONContent } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, PluginKey, Selection, type Transaction } from "@tiptap/pm/state";
import { Placeholder, UndoRedo } from "@tiptap/extensions";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import HardBreak from "@tiptap/extension-hard-break";
import {
  RichTextMentionContentContext,
  createRichTextTriggerExtensions,
} from "@dokod/ui-rich-text/editor";
import { createRichTextMentionHref } from "@dokod/ui-rich-text/core";
import type {
  RichTextMentionIdentity,
  RichTextMentionRenderActions,
} from "@dokod/ui-rich-text/types";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../i18n";
import { signalTelemetry } from "../telemetry/signals";
import { DictationQueue } from "../voiceInput/dictation";
import {
  beginDraftDictation,
  DraftDictationExtension,
  endDraftDictation,
  returnBeforeDictation,
  writeDraftDictation,
} from "./draftDictation";
import { DraftPreviewExtension, withDraftPreview } from "./draftPreview";
import { mentionDefinition } from "./mentions";
import { isLongPaste } from "./pastedText";
import { convertPastedThreadLinks } from "./pastedThreadLinks";
import {
  createDraftRichExtensions,
  handleDraftRichEnter,
  shouldDraftRichInterceptBareEnter,
} from "./draftRichExtensions";
import { DraftSkillReferenceView } from "./DraftSkillReferenceNodeView";
import {
  SKILL_REFERENCE_NODE_NAME,
  hasDraftBlockMarkdownSyntax,
  hasDraftRichSyntax,
  parseDraftMarkdownToDocument,
  serializeDraftFragmentToMarkdown,
  serializeDraftProseMirrorDocToMarkdown,
} from "./draftRichMarkdown";
import { promptSlashTrigger } from "./promptSlashCommands";
import {
  createSkillChipResolver,
  getSkillChipCatalogVersion,
  hasKnownSkillToken,
  isSkillSlugChar,
  isSkillTokenFollowingTextAllowed,
  isSkillTokenPrecedingChar,
  matchKnownSkillTokenAt,
  normalizeSkillRawText,
  subscribeSkillChipCatalog,
  type SkillChipResolver,
} from "./skillChipCatalog";
import type { DraftInputHandle, DraftInputProps, DraftShellSelection } from "./DraftInput";

const options = { preserveEmptyParagraphs: true } as const;
const EMPTY_DRAFT_DOC: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };
const readDraft = (editor: Editor) =>
  serializeDraftProseMirrorDocToMarkdown(editor.state.doc, options);

function computeKnownSkillsSignature(commands: DraftInputProps["knownSkills"]): string {
  if (!commands || commands.length === 0) return "";
  let sig = "";
  for (let i = 0; i < commands.length; i += 1) {
    const command = commands[i]!;
    if (
      command.kind !== "builtin-skill" &&
      command.kind !== "skill" &&
      command.kind !== "workflow"
    ) {
      continue;
    }
    sig += `${command.kind}\0${command.name}\0${command.label ?? ""}\0${command.icon ?? ""}\n`;
  }
  return sig;
}

function isInlineMentionNode(node: JSONContent | undefined): boolean {
  return (
    node?.type === "mentionReference" ||
    node?.type === "workspaceReference" ||
    node?.type === SKILL_REFERENCE_NODE_NAME
  );
}

interface SkillTokenReplacement {
  readonly from: number;
  readonly to: number;
  readonly attrs: {
    readonly slug: string;
    readonly prefix: "/" | "$";
    readonly label: string;
    readonly icon: string | null;
    readonly kind: "builtin-skill" | "skill";
    readonly rawText: string;
  };
}

interface SkillChipDowngrade {
  readonly from: number;
  readonly to: number;
  readonly rawText: string;
}

interface SkillDocRange {
  readonly from: number;
  readonly to: number;
}

interface ProtectedSelection {
  readonly from: number;
  readonly to: number;
  readonly empty: boolean;
  readonly activeSlashRange: SkillDocRange | null;
}

interface SkillTokenScanResult {
  readonly replacements: SkillTokenReplacement[];
  readonly deferred: SkillDocRange[];
}

const MAX_LOCAL_SKILL_LOOKBACK = 96;
const EMPTY_SKILL_SCAN_RESULT: SkillTokenScanResult = { replacements: [], deferred: [] };

function isSkillRangeProtected(
  tokenFrom: number,
  tokenTo: number,
  protectedSelection: ProtectedSelection | null,
): boolean {
  if (!protectedSelection) return false;
  const { from, to, empty, activeSlashRange } = protectedSelection;
  if (
    activeSlashRange &&
    tokenFrom < activeSlashRange.to &&
    tokenTo > activeSlashRange.from
  ) {
    return true;
  }
  if (empty) {
    // Protect when caret is inside the token or at its trailing edge (still editing it).
    // Caret immediately before `/` (`from === tokenFrom`) is not protected so inserting
    // a leading space in `foo/skill` upgrades `/skill` immediately.
    return from > tokenFrom && from <= tokenTo;
  }
  // Protect whenever a non-empty selection overlaps any part of `[tokenFrom, tokenTo)`.
  return from < tokenTo && to > tokenFrom;
}

function dedupeSkillDocRanges(ranges: readonly SkillDocRange[]): SkillDocRange[] {
  if (ranges.length <= 1) return [...ranges];
  const out: SkillDocRange[] = [];
  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i]!;
    if (!out.some((existing) => existing.from === r.from && existing.to === r.to)) {
      out.push(r);
    }
  }
  return out;
}

function mapSkillDocRanges(
  ranges: readonly SkillDocRange[],
  mapping: Transaction["mapping"],
  docSize: number,
): SkillDocRange[] {
  if (ranges.length === 0) return [];
  const next: SkillDocRange[] = [];
  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i]!;
    const from = Math.max(0, Math.min(mapping.map(r.from, 1), docSize));
    const to = Math.max(from, Math.min(mapping.map(r.to, 1), docSize));
    if (!next.some((existing) => existing.from === from && existing.to === to)) {
      next.push({ from, to });
    }
  }
  return next;
}

function startsWithSkillPrefix(node: Editor["state"]["doc"]["firstChild"]): boolean {
  if (!node?.isText) return false;
  const text = node.text ?? "";
  return text.length > 0 && (text[0] === "/" || text[0] === "$");
}

function collectSkillTokenReplacementsInTextblock(
  block: Editor["state"]["doc"]["firstChild"],
  blockContentStart: number,
  resolver: SkillChipResolver,
  protectedSelection: ProtectedSelection | null,
  searchWindow?: { readonly fromOffset: number; readonly toOffset: number },
): SkillTokenScanResult {
  if (!block || !block.isTextblock || block.type.spec.code || block.childCount === 0) {
    return EMPTY_SKILL_SCAN_RESULT;
  }
  const replacements: SkillTokenReplacement[] = [];
  const deferred: SkillDocRange[] = [];
  let childOffset = 0;

  for (let i = 0; i < block.childCount; i += 1) {
    const child = block.child(i);
    const childSize = child.nodeSize;
    const childStartOffset = childOffset;
    const childEndOffset = childOffset + childSize;
    childOffset = childEndOffset;

    if (!child.isText) continue;
    if (child.marks.some((mark) => mark.type.name === "code")) continue;
    const text = child.text ?? "";
    if (!text || (!text.includes("/") && !text.includes("$"))) continue;
    if (
      searchWindow &&
      (childEndOffset < searchWindow.fromOffset || childStartOffset > searchWindow.toOffset)
    ) {
      continue;
    }

    let allowStartBoundary = true;
    if (i > 0) {
      const prevChild = block.child(i - 1);
      if (prevChild.isText) {
        const prevText = prevChild.text ?? "";
        allowStartBoundary =
          prevText.length === 0 || isSkillTokenPrecedingChar(prevText[prevText.length - 1]!);
      }
    }

    const nextChild = i + 1 < block.childCount ? block.child(i + 1) : null;
    const nextText = nextChild?.isText ? (nextChild.text ?? "") : "";

    const scanStart = searchWindow
      ? Math.max(0, searchWindow.fromOffset - childStartOffset)
      : 0;
    const scanEnd = searchWindow
      ? Math.min(text.length, searchWindow.toOffset - childStartOffset)
      : text.length;

    let pos = scanStart;
    while (pos < scanEnd) {
      const ch = text[pos];
      if (ch === "/" || ch === "$") {
        const hit = matchKnownSkillTokenAt(text, pos, resolver, { allowStartBoundary });
        if (hit) {
          const blockedByNextSibling =
            hit.end === text.length &&
            nextText.length > 0 &&
            !isSkillTokenFollowingTextAllowed(nextText);
          if (!blockedByNextSibling) {
            const from = blockContentStart + childStartOffset + hit.index;
            const to = blockContentStart + childStartOffset + hit.end;
            if (isSkillRangeProtected(from, to, protectedSelection)) {
              deferred.push({ from, to });
            } else {
              replacements.push({
                from,
                to,
                attrs: {
                  slug: hit.slug,
                  prefix: hit.prefix,
                  label: hit.skill.label,
                  icon: hit.skill.icon ?? null,
                  kind: hit.skill.kind,
                  rawText: text.slice(hit.index, hit.end),
                },
              });
            }
            pos = hit.end;
            continue;
          }
        }
      }
      pos += 1;
    }
  }

  return replacements.length === 0 && deferred.length === 0
    ? EMPTY_SKILL_SCAN_RESULT
    : { replacements, deferred };
}

function collectSkillTokenReplacementsInDoc(
  doc: Editor["state"]["doc"],
  resolver: SkillChipResolver,
  protectedSelection: ProtectedSelection | null,
): SkillTokenScanResult {
  const replacements: SkillTokenReplacement[] = [];
  const deferred: SkillDocRange[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code) return false;
    if (!node.isTextblock) return true;
    const blockResult = collectSkillTokenReplacementsInTextblock(
      node,
      pos + 1,
      resolver,
      protectedSelection,
    );
    if (blockResult.replacements.length > 0) {
      replacements.push(...blockResult.replacements);
    }
    if (blockResult.deferred.length > 0) {
      deferred.push(...blockResult.deferred);
    }
    return false;
  });
  return replacements.length === 0 && deferred.length === 0
    ? EMPTY_SKILL_SCAN_RESULT
    : { replacements, deferred };
}

function collectLocalBoundarySkillReplacements(
  editor: Editor,
  resolver: SkillChipResolver,
  protectedSelection: ProtectedSelection | null,
): SkillTokenScanResult {
  const { selection, doc } = editor.state;
  if (!selection.empty) return EMPTY_SKILL_SCAN_RESULT;
  const { $from } = selection;

  // Case 1: User typed a token-terminating or token-preceding boundary char (space,
  // punctuation, etc.) in a text node. Inspect both the token ending immediately to the
  // left and any `/skill` / `$skill` token starting immediately to the right.
  if (
    $from.nodeBefore?.isText &&
    $from.parent.isTextblock &&
    !$from.parent.type.spec.code
  ) {
    const beforeText = $from.nodeBefore.text ?? "";
    const lastChar = beforeText[beforeText.length - 1];
    if (!lastChar || isSkillSlugChar(lastChar) || lastChar === "/" || lastChar === "\\") {
      return EMPTY_SKILL_SCAN_RESULT;
    }

    let leftFromOffset: number | null = null;
    let idx = beforeText.length - 2;
    while (idx >= 0 && isSkillSlugChar(beforeText[idx]!)) {
      idx -= 1;
    }
    const prefixChar = idx >= 0 ? beforeText[idx] : undefined;
    if (prefixChar === "/" || prefixChar === "$") {
      leftFromOffset = Math.max(0, $from.parentOffset - (beforeText.length - idx));
    } else if (idx < 0 && beforeText.length <= MAX_LOCAL_SKILL_LOOKBACK) {
      // Boundary char at offset 0 of a new text node (e.g. space typed after a marked `/skill` node).
      leftFromOffset = Math.max(0, $from.parentOffset - MAX_LOCAL_SKILL_LOOKBACK);
    }

    const hasRightCandidate =
      isSkillTokenPrecedingChar(lastChar) && startsWithSkillPrefix($from.nodeAfter);

    if (leftFromOffset === null && !hasRightCandidate) {
      return EMPTY_SKILL_SCAN_RESULT;
    }

    const fromOffset = leftFromOffset ?? $from.parentOffset;
    const toOffset = hasRightCandidate
      ? Math.min($from.parent.content.size, $from.parentOffset + MAX_LOCAL_SKILL_LOOKBACK)
      : $from.parentOffset;
    return collectSkillTokenReplacementsInTextblock(
      $from.parent,
      $from.start(),
      resolver,
      protectedSelection,
      { fromOffset, toOffset },
    );
  }

  // Case 2: Shift+Enter inserted a hardBreak immediately after or before `/skill`.
  if (
    $from.nodeBefore?.type.name === "hardBreak" &&
    $from.parent.isTextblock &&
    !$from.parent.type.spec.code
  ) {
    const endOffset = Math.max(0, $from.parentOffset - $from.nodeBefore.nodeSize);
    const fromOffset = Math.max(0, endOffset - MAX_LOCAL_SKILL_LOOKBACK);
    const toOffset = startsWithSkillPrefix($from.nodeAfter)
      ? Math.min($from.parent.content.size, $from.parentOffset + MAX_LOCAL_SKILL_LOOKBACK)
      : endOffset;
    return collectSkillTokenReplacementsInTextblock(
      $from.parent,
      $from.start(),
      resolver,
      protectedSelection,
      { fromOffset, toOffset },
    );
  }

  // Case 3: Start of a textblock (Enter split a paragraph after/before `/skill`, or
  // Backspace removed a blocking prefix before `/skill` at line start).
  if ($from.parentOffset === 0) {
    const replacements: SkillTokenReplacement[] = [];
    const deferred: SkillDocRange[] = [];

    if ($from.depth >= 1 && $from.index(0) > 0) {
      const prevBlock = doc.child($from.index(0) - 1);
      if (prevBlock.isTextblock && !prevBlock.type.spec.code && prevBlock.content.size > 0) {
        const prevBlockContentStart = $from.before(1) - prevBlock.nodeSize + 1;
        const fromOffset = Math.max(0, prevBlock.content.size - MAX_LOCAL_SKILL_LOOKBACK);
        const prevResult = collectSkillTokenReplacementsInTextblock(
          prevBlock,
          prevBlockContentStart,
          resolver,
          protectedSelection,
          { fromOffset, toOffset: prevBlock.content.size },
        );
        replacements.push(...prevResult.replacements);
        deferred.push(...prevResult.deferred);
      }
    }

    if (
      $from.parent.isTextblock &&
      !$from.parent.type.spec.code &&
      startsWithSkillPrefix($from.nodeAfter)
    ) {
      const rightResult = collectSkillTokenReplacementsInTextblock(
        $from.parent,
        $from.start(),
        resolver,
        protectedSelection,
        {
          fromOffset: 0,
          toOffset: Math.min($from.parent.content.size, MAX_LOCAL_SKILL_LOOKBACK),
        },
      );
      replacements.push(...rightResult.replacements);
      deferred.push(...rightResult.deferred);
    }

    return replacements.length === 0 && deferred.length === 0
      ? EMPTY_SKILL_SCAN_RESULT
      : { replacements, deferred };
  }

  return EMPTY_SKILL_SCAN_RESULT;
}

function collectSkillReplacementsInBlockAtPos(
  doc: Editor["state"]["doc"],
  docPos: number,
  resolver: SkillChipResolver,
  protectedSelection: ProtectedSelection | null,
): { readonly blockStart: number; readonly result: SkillTokenScanResult } | null {
  const safePos = Math.max(0, Math.min(docPos, doc.content.size));
  const $pos = doc.resolve(safePos);
  if (!$pos.parent.isTextblock || $pos.parent.type.spec.code) return null;
  const blockStart = $pos.start();
  return {
    blockStart,
    result: collectSkillTokenReplacementsInTextblock(
      $pos.parent,
      blockStart,
      resolver,
      protectedSelection,
    ),
  };
}

const AUTO_SKILL_DOWNGRADE_PLUGIN_KEY = new PluginKey("draftAutoSkillDowngrade");
const AUTO_SKILL_DOWNGRADE_META = "draftAutoSkillDowngrade";

function collectInvalidAutoSkillDowngrades(
  doc: Editor["state"]["doc"],
  transactions: readonly Transaction[],
): SkillChipDowngrade[] {
  const blockStarts = new Set<number>();
  const addPos = (rawPos: number) => {
    const safePos = Math.max(0, Math.min(rawPos, doc.content.size));
    const $pos = doc.resolve(safePos);
    if ($pos.parent.isTextblock && !$pos.parent.type.spec.code) {
      blockStarts.add($pos.start());
    }
  };

  for (let txIdx = 0; txIdx < transactions.length; txIdx += 1) {
    const transaction = transactions[txIdx]!;
    if (!transaction.docChanged) continue;
    const mapToFinal = (pos: number, assoc: number) => {
      let mapped = pos;
      for (let j = txIdx + 1; j < transactions.length; j += 1) {
        mapped = transactions[j]!.mapping.map(mapped, assoc);
      }
      return mapped;
    };

    addPos(mapToFinal(transaction.selection.from, 1));
    if (transaction.selection.to !== transaction.selection.from) {
      addPos(mapToFinal(transaction.selection.to, -1));
    }
    const maps = transaction.mapping.maps;
    for (let i = 0; i < maps.length; i += 1) {
      const map = maps[i]!;
      const tailMapping = transaction.mapping.slice(i + 1);
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        addPos(mapToFinal(tailMapping.map(newStart, 1), 1));
        if (newEnd !== newStart) {
          addPos(mapToFinal(tailMapping.map(newEnd, -1), -1));
        }
      });
    }
  }

  const downgrades: SkillChipDowngrade[] = [];
  for (const blockStart of blockStarts) {
    const $block = doc.resolve(blockStart);
    const block = $block.parent;
    let childOffset = 0;
    for (let i = 0; i < block.childCount; i += 1) {
      const child = block.child(i);
      const childStart = blockStart + childOffset;
      const childEnd = childStart + child.nodeSize;
      childOffset += child.nodeSize;

      if (child.type.name !== SKILL_REFERENCE_NODE_NAME) continue;
      const rawText = normalizeSkillRawText(
        child.attrs.rawText,
        child.attrs.prefix,
        child.attrs.slug,
      );
      if (!rawText) continue;

      let invalid = false;
      if (i > 0) {
        const prevChild = block.child(i - 1);
        if (prevChild.isText) {
          const prevText = prevChild.text ?? "";
          if (
            prevText.length > 0 &&
            !isSkillTokenPrecedingChar(prevText[prevText.length - 1]!)
          ) {
            invalid = true;
          }
        }
      }
      if (!invalid && i + 1 < block.childCount) {
        const nextChild = block.child(i + 1);
        if (nextChild.isText) {
          const nextText = nextChild.text ?? "";
          if (nextText.length > 0 && !isSkillTokenFollowingTextAllowed(nextText)) {
            invalid = true;
          }
        }
      }

      if (invalid) {
        downgrades.push({ from: childStart, to: childEnd, rawText });
      }
    }
  }

  return downgrades;
}

const DraftAutoSkillDowngradeExtension = Extension.create({
  name: "draftAutoSkillDowngrade",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: AUTO_SKILL_DOWNGRADE_PLUGIN_KEY,
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tx) => tx.docChanged)) {
            return null;
          }
          if (
            transactions.some(
              (tx) =>
                Boolean(tx.getMeta("history$")) ||
                Boolean(tx.getMeta(AUTO_SKILL_DOWNGRADE_META)),
            )
          ) {
            return null;
          }
          const downgrades = collectInvalidAutoSkillDowngrades(
            newState.doc,
            transactions,
          );
          if (downgrades.length === 0) {
            return null;
          }
          const ordered =
            downgrades.length > 1
              ? [...downgrades].sort((a, b) => a.from - b.from)
              : downgrades;
          const prevSel = newState.selection;
          const caretRightBeforeChip =
            prevSel.empty && ordered.some((item) => item.from === prevSel.from);

          const tr = newState.tr;
          for (let i = ordered.length - 1; i >= 0; i -= 1) {
            const item = ordered[i]!;
            tr.replaceWith(item.from, item.to, newState.schema.text(item.rawText));
          }
          if (caretRightBeforeChip) {
            const mappedPos = Math.max(
              0,
              Math.min(tr.mapping.map(prevSel.from, -1), tr.doc.content.size),
            );
            tr.setSelection(Selection.near(tr.doc.resolve(mappedPos), -1));
          }
          const shouldAddToHistory = transactions.some(
            (tx) => tx.docChanged && tx.getMeta("addToHistory") !== false,
          );
          if (!shouldAddToHistory) {
            tr.setMeta("addToHistory", false);
          }
          tr.setMeta(AUTO_SKILL_DOWNGRADE_META, true);
          return tr;
        },
      }),
    ];
  },
});

function buildInlineInsertNodes(
  editor: Editor,
  rawNodes: readonly JSONContent[],
  insertFrom: number,
  insertTo: number,
): JSONContent[] {
  if (rawNodes.length === 0) return [];
  const nodes = [...rawNodes];
  if (isInlineMentionNode(nodes[0])) {
    const nodeBefore = editor.state.doc.resolve(insertFrom).nodeBefore;
    const needsLeadingSpace = nodeBefore
      ? nodeBefore.isText
        ? !/\s$/u.test(nodeBefore.text ?? "")
        : nodeBefore.isAtom && nodeBefore.type.name !== "hardBreak"
      : false;
    if (needsLeadingSpace) nodes.unshift({ type: "text", text: " " });
  }
  if (isInlineMentionNode(nodes.at(-1))) {
    const nodeAfter = editor.state.doc.resolve(insertTo).nodeAfter;
    const hasTrailingSpace = Boolean(
      nodeAfter?.isText && /^\s/u.test(nodeAfter.text ?? ""),
    );
    if (!hasTrailingSpace) nodes.push({ type: "text", text: " " });
  }
  return nodes;
}

function insertDraftBlocks(
  editor: Editor,
  blocks: JSONContent[],
  replaceBefore = 0,
  {
    appendWhenBlurred = false,
    ensureTrailingParagraphAfterCodeBlock = false,
  }: {
    appendWhenBlurred?: boolean;
    ensureTrailingParagraphAfterCodeBlock?: boolean;
  } = {},
) {
  if (blocks.length === 0) return;
  const selection = editor.state.selection;
  // Unfocused, the user no longer sees what was selected, so insert after it instead of replacing it.
  const from = editor.isFocused || replaceBefore > 0 ? selection.from : selection.to;
  const { to } = selection;
  const $from = editor.state.doc.resolve(from);
  const endPos = Math.max(1, editor.state.doc.content.size - 1);
  const appendAtEnd =
    appendWhenBlurred && replaceBefore === 0 && !editor.isFocused && !editor.isEmpty;
  const minFrom = replaceBefore > 0 ? Math.max(1, $from.start()) : 1;
  const insertFrom = appendAtEnd ? endPos : Math.max(minFrom, from - replaceBefore);
  const insertTo = appendAtEnd ? endPos : to;

  const isSingleParagraph = blocks.length === 1 && blocks[0]?.type === "paragraph";
  if (isSingleParagraph) {
    const inlineContent = buildInlineInsertNodes(
      editor,
      blocks[0]?.content || [],
      insertFrom,
      insertTo,
    );
    editor
      .chain()
      .insertContentAt({ from: insertFrom, to: insertTo }, inlineContent)
      .focus()
      .run();
    editor.view.focus();
    return;
  }

  const nextBlocks = [...blocks];
  const atDocEnd = insertTo >= editor.state.doc.content.size - 1;
  if (
    ensureTrailingParagraphAfterCodeBlock &&
    atDocEnd &&
    nextBlocks.at(-1)?.type === "codeBlock"
  ) {
    nextBlocks.push({ type: "paragraph" });
  }

  // Replacing an empty top-level paragraph with block nodes avoids leaving a stray blank line above.
  const replacingEmptyParagraph =
    !appendAtEnd &&
    replaceBefore === 0 &&
    from === to &&
    $from.depth === 1 &&
    $from.parent.type.name === "paragraph" &&
    $from.parent.content.size === 0;

  const targetRange = replacingEmptyParagraph
    ? { from: $from.before(), to: $from.after() }
    : { from: insertFrom, to: insertTo };

  editor
    .chain()
    .insertContentAt(targetRange, nextBlocks)
    .focus()
    .run();
  editor.view.focus();
}

function insertDraftText(
  editor: Editor,
  text: string,
  replaceBefore = 0,
  optionsArg?: {
    appendWhenBlurred?: boolean;
    ensureTrailingParagraphAfterCodeBlock?: boolean;
    resolveSkill?: SkillChipResolver;
  },
) {
  const blocks =
    parseDraftMarkdownToDocument(text, {
      ...options,
      resolveSkill: optionsArg?.resolveSkill,
    }).content || [];
  insertDraftBlocks(editor, blocks, replaceBefore, optionsArg);
}

function resolveProseMirrorPosFromTextOffset(
  editor: Editor,
  textOffset: number,
): number {
  const doc = editor.state.doc;
  const maxPos = Math.max(1, doc.content.size - 1);
  if (textOffset <= 0) return 1;
  let remaining = textOffset;
  let resolved = maxPos;
  let found = false;
  let blockIndex = 0;
  doc.forEach((block, blockOffset) => {
    if (found) return;
    if (blockIndex > 0) {
      if (remaining === 0) {
        resolved = blockOffset;
        found = true;
        return;
      }
      remaining -= 1;
    }
    blockIndex += 1;
    const contentStart = blockOffset + 1;
    if (!block.isTextblock) {
      if (remaining <= 1) {
        resolved = contentStart;
        found = true;
      } else {
        remaining -= 1;
      }
      return;
    }
    let innerPos = contentStart;
    block.forEach((child, childOffset) => {
      if (found) return;
      const childStart = contentStart + childOffset;
      if (child.isText) {
        const len = child.text?.length ?? 0;
        if (remaining <= len) {
          resolved = childStart + remaining;
          found = true;
          return;
        }
        remaining -= len;
        innerPos = childStart + len;
      } else if (child.type.name === "hardBreak") {
        if (remaining === 0) {
          resolved = childStart;
          found = true;
          return;
        }
        remaining -= 1;
        innerPos = childStart + child.nodeSize;
      } else {
        if (remaining <= 1) {
          resolved = childStart + child.nodeSize;
          found = true;
          return;
        }
        remaining -= 1;
        innerPos = childStart + child.nodeSize;
      }
    });
    if (!found && remaining === 0) {
      resolved = innerPos;
      found = true;
    }
  });
  return Math.max(1, Math.min(resolved, maxPos));
}

function hasRichHtmlStructure(html: string): boolean {
  if (!html) return false;
  return /<(?:strong|b|em|i|code|pre|s|del|strike|h[1-6]|ul|ol|li|blockquote|hr)\b/i.test(html);
}

function updatePlaceholderThreadMentionLabels(
  editor: Editor,
  threadId: string,
  resolvedTitle: string,
): void {
  if (editor.isDestroyed) return;
  const cleanTitle = resolvedTitle.replace(/\s+/g, " ").trim().replace(/^@+/, "").trim();
  if (!cleanTitle || cleanTitle === threadId) return;
  const tr = editor.state.tr;
  let updated = false;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "mentionReference") return;
    if (node.attrs.providerId !== "agent-session" || node.attrs.entityId !== threadId) return;
    const currentLabel = typeof node.attrs.label === "string" ? node.attrs.label.trim() : "";
    if (currentLabel && currentLabel !== threadId && currentLabel !== `@${threadId}`) return;
    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      label: cleanTitle,
    });
    updated = true;
  });
  if (!updated) return;
  tr.setMeta("addToHistory", false);
  editor.view.dispatch(tr);
}

function computeBeforeCursorAt(
  editor: Editor,
  $pos: Editor["state"]["selection"]["$from"],
  checkActiveCodeMark: boolean,
): { inCode: boolean; beforeCursor: string } {
  const hasCodeMark =
    $pos.parent.type.spec.code ||
    (checkActiveCodeMark && editor.isActive("code")) ||
    $pos.marks().some((mark) => mark.type.name === "code");
  if (hasCodeMark) {
    return { inCode: true, beforeCursor: "" };
  }
  const paragraphBefore = $pos.parent.textBetween(0, $pos.parentOffset, "\n", (node) =>
    node.type.name === "hardBreak" ? "\n" : "\ufffc",
  );
  // Inside headings, lists, or blockquotes, treat as non-start so `/` does not
  // trigger a top-level slash command while `@` mentions still trigger normally.
  let hasPriorNonWhitespace = $pos.depth > 1 || $pos.parent.type.name !== "paragraph";
  if (!hasPriorNonWhitespace) {
    const blockIndex = $pos.depth > 0 ? $pos.index(0) : 0;
    const doc = editor.state.doc;
    for (let i = 0; i < blockIndex; i += 1) {
      const child = doc.child(i);
      if (child.content.size === 0) continue;
      if (
        child.textContent.trim().length > 0 ||
        child.childCount > 1 ||
        (child.firstChild !== null && !child.firstChild.isText)
      ) {
        hasPriorNonWhitespace = true;
        break;
      }
    }
  }
  return {
    inCode: false,
    beforeCursor: hasPriorNonWhitespace ? `x\n${paragraphBefore}` : paragraphBefore,
  };
}

export interface DraftInputRichProps extends DraftInputProps {
  readonly ref: Ref<DraftInputHandle>;
  /** Restores focus on mount when upgrading seamlessly from the shell textarea. */
  readonly initialFocus?: boolean;
  /** Optional selection range & scroll offset captured from the shell textarea before swapping. */
  readonly takeInitialSelection?: () => DraftShellSelection | null;
  /** Optional queued insert requested while the rich editor chunk was loading. */
  readonly takeShellQueuedInsert?: () => { text: string; replaceBefore: number } | null;
  /** Optional unresolved thread IDs queued during a shell paste before upgrading. */
  readonly takeShellPendingThreadTitleIds?: () => readonly string[];
}

export function DraftInputRich(props: DraftInputRichProps) {
  const { t } = useDokodI18n();
  const skillCatalogVersion = useSyncExternalStore(
    subscribeSkillChipCatalog,
    getSkillChipCatalogVersion,
    getSkillChipCatalogVersion,
  );
  const stableKnownSkillsRef = useRef<{
    key: string;
    commands: DraftInputProps["knownSkills"];
  }>({ key: "", commands: undefined });
  const knownSkillsKey = computeKnownSkillsSignature(props.knownSkills);
  if (stableKnownSkillsRef.current.key !== knownSkillsKey) {
    stableKnownSkillsRef.current = {
      key: knownSkillsKey,
      commands: props.knownSkills,
    };
  }
  const stableKnownSkills = stableKnownSkillsRef.current.commands;
  const resolveDraftSkill = useMemo(
    () =>
      createSkillChipResolver({
        translate: t,
        commands: stableKnownSkills,
      }),
    [stableKnownSkills, skillCatalogVersion, t],
  );
  const resolveDraftSkillRef = useRef<SkillChipResolver>(resolveDraftSkill);
  resolveDraftSkillRef.current = resolveDraftSkill;
  const pendingCatalogUpgradeRef = useRef(false);
  const trackedSkillRangesRef = useRef<SkillDocRange[]>([]);
  const upgradingSkillTokensRef = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  const placeholderRef = useRef(props.placeholder);
  const promptSuggestionId = useId();
  const editorRef = useRef<Editor | null>(null);
  const programmaticInsertDepthRef = useRef(0);
  const runProgrammaticInsert = useCallback((fn: () => void) => {
    programmaticInsertDepthRef.current += 1;
    try {
      fn();
    } finally {
      programmaticInsertDepthRef.current = Math.max(
        0,
        programmaticInsertDepthRef.current - 1,
      );
    }
  }, []);
  const lastEmittedValueRef = useRef(props.value);
  const lastCursorTextRef = useRef<string | null>(null);
  const lastCursorStateRef = useRef<Editor["state"] | null>(null);
  const restoredFocusRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const resolveUnresolvedThreadTitles = useCallback((threadIds: readonly string[]) => {
    if (threadIds.length === 0) return;
    const resolveTitle = latest.current.resolveThreadTitle;
    for (const threadId of threadIds) {
      const peeked = latest.current.peekThreadTitle?.(threadId);
      if (peeked) {
        const current = editorRef.current;
        if (current && !current.isDestroyed) {
          updatePlaceholderThreadMentionLabels(current, threadId, peeked);
        }
        continue;
      }
      if (!resolveTitle) continue;
      void resolveTitle(threadId)
        .then((title) => {
          if (!mountedRef.current || !title) return;
          const current = editorRef.current;
          if (!current || current.isDestroyed) return;
          updatePlaceholderThreadMentionLabels(current, threadId, title);
        })
        .catch(() => {
          // Keep placeholder label silently if metadata lookup fails.
        });
    }
  }, []);

  const getActiveSlashTriggerRange = useCallback(
    (instance: Editor): SkillDocRange | null => {
      if (!instance.isFocused || !instance.state.selection.empty) return null;
      const { $from } = instance.state.selection;
      const { inCode, beforeCursor } = computeBeforeCursorAt(instance, $from, true);
      if (inCode) return null;
      const trigger = promptSlashTrigger(beforeCursor);
      if (!trigger) return null;
      const to = $from.pos;
      const from = Math.max($from.start(), to - trigger.length);
      return { from, to };
    },
    [],
  );

  const getProtectedSelection = useCallback(
    (instance: Editor, mode: "active" | "blur"): ProtectedSelection | null => {
      if (mode === "blur" || !instance.isFocused) return null;
      const { from, to, empty } = instance.state.selection;
      const activeSlashRange = empty ? getActiveSlashTriggerRange(instance) : null;
      return { from, to, empty, activeSlashRange };
    },
    [getActiveSlashTriggerRange],
  );

  const dispatchSkillTokenReplacements = useCallback(
    (
      instance: Editor,
      replacements: readonly SkillTokenReplacement[],
      addToHistory: boolean,
    ): boolean => {
      if (replacements.length === 0 || instance.isDestroyed) return false;
      const skillNodeType = instance.state.schema.nodes[SKILL_REFERENCE_NODE_NAME];
      if (!skillNodeType) return false;
      let view: Editor["view"];
      try {
        view = instance.view;
      } catch {
        return false;
      }
      const ordered =
        replacements.length > 1
          ? [...replacements].sort((a, b) => a.from - b.from)
          : replacements;
      const prevSel = instance.state.selection;
      const caretRightBeforeReplacedToken =
        prevSel.empty && ordered.some((rep) => rep.from === prevSel.from);

      const tr = instance.state.tr;
      for (let i = ordered.length - 1; i >= 0; i -= 1) {
        const rep = ordered[i]!;
        tr.replaceWith(rep.from, rep.to, skillNodeType.create(rep.attrs));
      }
      if (caretRightBeforeReplacedToken) {
        const mappedPos = Math.max(
          0,
          Math.min(tr.mapping.map(prevSel.from, -1), tr.doc.content.size),
        );
        tr.setSelection(Selection.near(tr.doc.resolve(mappedPos), -1));
      }
      if (!addToHistory) {
        tr.setMeta("addToHistory", false);
      }
      if (trackedSkillRangesRef.current.length > 0) {
        trackedSkillRangesRef.current = mapSkillDocRanges(
          trackedSkillRangesRef.current,
          tr.mapping,
          tr.doc.content.size,
        );
      }
      upgradingSkillTokensRef.current = true;
      try {
        view.dispatch(tr);
      } finally {
        upgradingSkillTokensRef.current = false;
      }
      return true;
    },
    [],
  );

  const cursor = useCallback((editor: Editor, docChanged = false) => {
    const editorState = editor.state;
    // Both `selectionUpdate` and `update` (plus `focus`) fire for the same
    // ProseMirror EditorState within a single transaction; scan at most once.
    if (lastCursorStateRef.current === editorState) return;
    lastCursorStateRef.current = editorState;

    const { beforeCursor: next } = computeBeforeCursorAt(
      editor,
      editorState.selection.$from,
      true,
    );
    if (next === lastCursorTextRef.current) return;
    lastCursorTextRef.current = next;
    latest.current.onCursor(next, {
      docChanged,
      programmatic: programmaticInsertDepthRef.current > 0,
    });
  }, []);

  const upgradeSkillTokensInDoc = useCallback(
    (instance: Editor | null, resolver: SkillChipResolver) => {
      if (!instance || instance.isDestroyed || upgradingSkillTokensRef.current) {
        return;
      }
      let view: Editor["view"];
      try {
        view = instance.view;
      } catch {
        return;
      }
      if (view.composing) {
        pendingCatalogUpgradeRef.current = true;
        return;
      }
      pendingCatalogUpgradeRef.current = false;
      const protectedSelection = getProtectedSelection(instance, "active");
      const { replacements, deferred } = collectSkillTokenReplacementsInDoc(
        instance.state.doc,
        resolver,
        protectedSelection,
      );
      const nextTracked: SkillDocRange[] = [...trackedSkillRangesRef.current, ...deferred];
      if (protectedSelection?.activeSlashRange) {
        nextTracked.push(protectedSelection.activeSlashRange);
      }
      trackedSkillRangesRef.current = dedupeSkillDocRanges(nextTracked);
      dispatchSkillTokenReplacements(instance, replacements, false);
    },
    [dispatchSkillTokenReplacements, getProtectedSelection],
  );

  const upgradeLocalSkillTokens = useCallback(
    (
      instance: Editor | null,
      resolver: SkillChipResolver,
      mode: "update" | "selection" | "blur",
    ) => {
      if (!instance || instance.isDestroyed || upgradingSkillTokensRef.current) {
        return;
      }
      let view: Editor["view"];
      try {
        view = instance.view;
      } catch {
        return;
      }
      if (view.composing) return;

      const protectedSelection = getProtectedSelection(
        instance,
        mode === "blur" ? "blur" : "active",
      );
      const nextSlashRange = protectedSelection?.activeSlashRange ?? null;
      const prevTracked = trackedSkillRangesRef.current;
      const nextTracked: SkillDocRange[] = [];
      if (nextSlashRange) {
        nextTracked.push(nextSlashRange);
      }

      const replacements: SkillTokenReplacement[] = [];
      const seenReplacementFrom = new Set<number>();
      const scannedBlockStarts = new Set<number>();

      const appendScanResult = (scan: SkillTokenScanResult) => {
        for (let i = 0; i < scan.replacements.length; i += 1) {
          const rep = scan.replacements[i]!;
          if (seenReplacementFrom.has(rep.from)) continue;
          seenReplacementFrom.add(rep.from);
          replacements.push(rep);
        }
        for (let i = 0; i < scan.deferred.length; i += 1) {
          nextTracked.push(scan.deferred[i]!);
        }
      };

      // Inspect only textblocks containing previously tracked active/deferred skill ranges
      // once the selection has changed away from them or on blur.
      for (let i = 0; i < prevTracked.length; i += 1) {
        const range = prevTracked[i]!;
        const stillEditingSameSlash =
          mode !== "blur" &&
          protectedSelection !== null &&
          protectedSelection.empty &&
          nextSlashRange !== null &&
          nextSlashRange.from === range.from &&
          Math.abs(nextSlashRange.to - range.to) <= 2;
        if (stillEditingSameSlash) {
          continue;
        }
        const safePos = Math.max(0, Math.min(range.from, instance.state.doc.content.size));
        const $pos = instance.state.doc.resolve(safePos);
        if (!$pos.parent.isTextblock || $pos.parent.type.spec.code) continue;
        const blockStart = $pos.start();
        if (scannedBlockStarts.has(blockStart)) continue;
        scannedBlockStarts.add(blockStart);
        const blockScan = collectSkillReplacementsInBlockAtPos(
          instance.state.doc,
          safePos,
          resolver,
          protectedSelection,
        );
        if (blockScan) {
          appendScanResult(blockScan.result);
        }
      }

      if (mode === "update") {
        appendScanResult(
          collectLocalBoundarySkillReplacements(instance, resolver, protectedSelection),
        );
      }

      trackedSkillRangesRef.current = dedupeSkillDocRanges(nextTracked);

      if (replacements.length > 0) {
        // Record update-triggered auto-upgrades in undo history so they coalesce with
        // the user's edit step and `Undo` cleanly restores the original plain text.
        dispatchSkillTokenReplacements(instance, replacements, mode === "update");
      }
    },
    [dispatchSkillTokenReplacements, getProtectedSelection],
  );

  const extensions = useMemo(
    () => [
      Document,
      Paragraph,
      Text,
      HardBreak,
      UndoRedo,
      ...createDraftRichExtensions({ includeSkillReference: false }),
      DraftSkillReferenceView,
      DraftAutoSkillDowngradeExtension,
      DraftDictationExtension,
      DraftPreviewExtension,
      Placeholder.configure({
        placeholder: () => latest.current.placeholder,
        showOnlyWhenEditable: false,
      }),
      ...createRichTextTriggerExtensions(),
    ],
    [],
  );

  const initialContentRef = useRef<JSONContent | null>(null);
  if (initialContentRef.current === null) {
    initialContentRef.current = parseDraftMarkdownToDocument(props.value, {
      ...options,
      resolveSkill: resolveDraftSkill,
    });
  }

  const [dictationQueue] = useState(
    () =>
      new DictationQueue(
        () => editorRef.current?.view.composing ?? false,
        (update) => {
          const current = editorRef.current;
          if (!current || current.isDestroyed) return;
          if (update === "begin") {
            current.view.dispatch(beginDraftDictation(current.state));
            return;
          }
          if (update === "end") {
            // The draft is the same, so nothing is to be told about it.
            current.view.updateState(endDraftDictation(current.state));
            return;
          }
          if (update.takeFocus && !current.isFocused) {
            current.commands.focus("end");
            current.view.focus();
          }
          if (!current.isEditable) return;
          const transaction = writeDraftDictation(current.state, update.heard);
          if (!transaction) return;
          // Taking words back is the user's edit: the stored draft must not keep them.
          if (update.heard) runProgrammaticInsert(() => current.view.dispatch(transaction));
          else current.view.dispatch(transaction);
        },
      ),
  );
  useEffect(() => () => dictationQueue.dispose(), [dictationQueue]);

  /** Code goes where the caret is, and thread or skill references only work as draft content. */
  const mustStayInDraft = useCallback((current: Editor, text: string): boolean => {
    if (current.state.selection.$from.parent.type.spec.code) return true;
    if (/(?:mention|workspace):\/\//i.test(text)) return true;
    if (hasKnownSkillToken(text, resolveDraftSkillRef.current)) return true;
    return convertPastedThreadLinks(text, {
      currentOrigin: typeof window !== "undefined" ? window.location.origin : "",
      resolveTitle: latest.current.peekThreadTitle,
    }).converted;
  }, []);

  /** Inserts pasted text that needs dokod's own parsing; false leaves it to the editor's default paste. */
  const pasteDraftText = useCallback(
    (current: Editor, text: string, html: string): boolean => {
      if (!text) return false;
      // Inside a code block, always paste plain text verbatim without Markdown/HTML parsing.
      if (current.state.selection.$from.parent.type.spec.code) {
        current.view.dispatch(current.state.tr.insertText(text));
        return true;
      }

      const pastedThreadResult = !current.isActive("code")
        ? convertPastedThreadLinks(text, {
            currentOrigin: typeof window !== "undefined" ? window.location.origin : "",
            resolveTitle: latest.current.peekThreadTitle,
          })
        : null;
      const effectiveText = pastedThreadResult?.converted
        ? pastedThreadResult.markdown
        : text;

      const activeSkillResolver = resolveDraftSkillRef.current;
      const hasMention =
        Boolean(pastedThreadResult?.converted) || /mention:\/\//i.test(effectiveText);
      const hasSkill = hasKnownSkillToken(effectiveText, activeSkillResolver);
      const preferMarkdownPaste =
        hasMention ||
        hasSkill ||
        hasDraftBlockMarkdownSyntax(effectiveText) ||
        (!hasRichHtmlStructure(html) &&
          hasDraftRichSyntax(effectiveText, { resolveSkill: activeSkillResolver }));

      if (!preferMarkdownPaste) {
        return false;
      }

      const blocks = parseDraftMarkdownToDocument(effectiveText, {
        preserveEmptyParagraphs: false,
        resolveSkill: activeSkillResolver,
      }).content || [];
      if (blocks.length === 0) return false;

      insertDraftBlocks(current, blocks, 0, {
        ensureTrailingParagraphAfterCodeBlock: true,
      });
      if (pastedThreadResult?.unresolvedThreadIds.length) {
        resolveUnresolvedThreadTitles(pastedThreadResult.unresolvedThreadIds);
      }
      return true;
    },
    [resolveUnresolvedThreadTitles],
  );

  const editorProps = useMemo<NonNullable<Parameters<typeof useEditor>[0]["editorProps"]>>(
    () => ({
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        class: "chat-draft",
      },
      clipboardTextSerializer: (slice) =>
        serializeDraftFragmentToMarkdown(slice.content),
      handleDOMEvents: {
        compositionstart: (view) => {
          view.dom.setAttribute("data-composing", "true");
          view.dom.closest(".chat-input-draft")?.setAttribute("data-composing", "true");
          return false;
        },
        compositionend: (view) => {
          view.dom.removeAttribute("data-composing");
          view.dom.closest(".chat-input-draft")?.removeAttribute("data-composing");
          latest.current.onCompositionEnd?.();
          dictationQueue.compositionEnded();
          queueMicrotask(() => {
            if (!mountedRef.current) return;
            const current = editorRef.current;
            if (!current || current.isDestroyed) return;
            if (pendingCatalogUpgradeRef.current) {
              upgradeSkillTokensInDoc(current, resolveDraftSkillRef.current);
            } else {
              upgradeLocalSkillTokens(current, resolveDraftSkillRef.current, "update");
            }
          });
          return false;
        },
      },
      handleKeyDown: (view, event) => {
        if (isImeKeyboardEvent(event) || view.composing) {
          return false;
        }
        const current = editorRef.current;
        const submitOnEnter = latest.current.submitOnEnter !== false;
        const isBareEnter =
          event.key === "Enter" &&
          !event.shiftKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey;
        const preventSubmitOnEnter =
          Boolean(current && isBareEnter && shouldDraftRichInterceptBareEnter(current, submitOnEnter));

        latest.current.onKeyDown(event, { preventSubmitOnEnter });
        if (event.defaultPrevented) {
          return true;
        }

        if (current && event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey) {
          if (handleDraftRichEnter(current, event, submitOnEnter)) {
            return true;
          }
        }
        return false;
      },
      handlePaste: (_, event) => {
        const files = Array.from(event.clipboardData?.files || []);
        if (files.length && latest.current.onFiles) {
          event.preventDefault();
          latest.current.onFiles(files);
          return true;
        }

        const current = editorRef.current;
        if (!current || current.isDestroyed || !current.isEditable) return false;

        const text = event.clipboardData?.getData("text/plain") || "";
        const html = event.clipboardData?.getData("text/html") || "";
        const onLongPaste = latest.current.onLongPaste;
        if (onLongPaste && isLongPaste(text) && !mustStayInDraft(current, text)) {
          event.preventDefault();
          onLongPaste(text);
          return true;
        }
        if (!pasteDraftText(current, text, html)) return false;
        event.preventDefault();
        return true;
      },
    }),
    [dictationQueue, mustStayInDraft, pasteDraftText, upgradeLocalSkillTokens, upgradeSkillTokensInDoc],
  );

  const handleEditorUpdate = useCallback(
    ({
      editor: instance,
      transaction,
      appendedTransactions,
    }: {
      editor: Editor;
      transaction: Transaction;
      appendedTransactions: Transaction[];
    }) => {
      if (upgradingSkillTokensRef.current) {
        // Pure display-only skill upgrade must never overwrite the controlled draft
        // (e.g. preserving literal `C:\*.txt`) or emit a duplicate `onChange`.
        cursor(instance);
        return;
      }
      if (trackedSkillRangesRef.current.length > 0) {
        let mapped = mapSkillDocRanges(
          trackedSkillRangesRef.current,
          transaction.mapping,
          transaction.doc.content.size,
        );
        for (let i = 0; i < appendedTransactions.length; i += 1) {
          const appended = appendedTransactions[i]!;
          if (appended.docChanged) {
            mapped = mapSkillDocRanges(
              mapped,
              appended.mapping,
              appended.doc.content.size,
            );
          }
        }
        trackedSkillRangesRef.current = mapped;
      }
      const nextValue = readDraft(instance);
      lastEmittedValueRef.current = nextValue;
      latest.current.onChange(
        nextValue,
        programmaticInsertDepthRef.current > 0
          ? { programmatic: true }
          : undefined,
      );
      cursor(instance, true);
      const isHistoryTx = Boolean(transaction.getMeta("history$"));
      const downgraded = appendedTransactions.some((tx) =>
        Boolean(tx.getMeta(AUTO_SKILL_DOWNGRADE_META)),
      );
      if (!isHistoryTx && !downgraded) {
        upgradeLocalSkillTokens(instance, resolveDraftSkillRef.current, "update");
      }
    },
    [cursor, upgradeLocalSkillTokens],
  );
  const hasUserSelectionRef = useRef(false);
  const handleEditorFocus = useCallback(
    ({ editor: instance }: { editor: Editor }) => {
      hasUserSelectionRef.current = true;
      latest.current.onFocusChange(true);
      cursor(instance);
      const activeRange = getActiveSlashTriggerRange(instance);
      if (activeRange) {
        trackedSkillRangesRef.current = dedupeSkillDocRanges([
          ...trackedSkillRangesRef.current,
          activeRange,
        ]);
      }
    },
    [cursor, getActiveSlashTriggerRange],
  );
  const handleEditorBlur = useCallback(
    ({ event }: { event: FocusEvent }) => {
      latest.current.onFocusChange(false, event.relatedTarget);
      upgradeLocalSkillTokens(editorRef.current, resolveDraftSkillRef.current, "blur");
    },
    [upgradeLocalSkillTokens],
  );
  const handleEditorSelectionUpdate = useCallback(
    ({ editor: instance, transaction }: { editor: Editor; transaction: Transaction }) => {
      if (instance.isFocused) {
        hasUserSelectionRef.current = true;
      }
      cursor(instance, transaction.docChanged);
      // When a transaction also changes the document, `onUpdate` runs immediately next
      // in the same dispatch cycle — defer local upgrade to `onUpdate` to avoid nested
      // dispatches and duplicate `onChange` emissions.
      if (upgradingSkillTokensRef.current || transaction.docChanged) {
        return;
      }
      upgradeLocalSkillTokens(instance, resolveDraftSkillRef.current, "selection");
    },
    [cursor, upgradeLocalSkillTokens],
  );

  const editor = useEditor({
    extensions,
    editable: !props.disabled,
    content: initialContentRef.current,
    editorProps,
    onUpdate: handleEditorUpdate,
    onFocus: handleEditorFocus,
    onBlur: handleEditorBlur,
    onSelectionUpdate: handleEditorSelectionUpdate,
  });
  editorRef.current = editor;
  const typable = Boolean(editor) && !props.disabled;
  useEffect(() => {
    if (typable) signalTelemetry("input_ms");
  }, [typable]);

  const mountedView = (instance: Editor | null) => {
    if (!instance || instance.isDestroyed) return null;
    try {
      return instance.view;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    const view = mountedView(editor);
    if (!editor || !view) return;
    if (props.initialFocus && !restoredFocusRef.current && !props.disabled) {
      restoredFocusRef.current = true;
      const sel = props.takeInitialSelection?.();
      if (sel) {
        const from = resolveProseMirrorPosFromTextOffset(editor, sel.start);
        const to =
          sel.end !== sel.start
            ? resolveProseMirrorPosFromTextOffset(editor, sel.end)
            : from;
        editor.commands.focus();
        editor.commands.setTextSelection({ from, to });
        if (sel.scrollTop > 0) {
          view.dom.scrollTop = sel.scrollTop;
        }
      } else {
        editor.commands.focus("end");
      }
      view.focus();
    }
    const queued = props.takeShellQueuedInsert?.();
    if (queued && !props.disabled) {
      runProgrammaticInsert(() => {
        insertDraftText(editor, queued.text, queued.replaceBefore, {
          resolveSkill: resolveDraftSkillRef.current,
        });
      });
    }
    const pendingThreadTitleIds = props.takeShellPendingThreadTitleIds?.();
    if (pendingThreadTitleIds && pendingThreadTitleIds.length > 0 && !props.disabled) {
      resolveUnresolvedThreadTitles(pendingThreadTitleIds);
    }
  }, [
    editor,
    props.disabled,
    props.initialFocus,
    props.takeInitialSelection,
    props.takeShellPendingThreadTitleIds,
    props.takeShellQueuedInsert,
    resolveUnresolvedThreadTitles,
  ]);

  // Sync controlled value before paint so clearing on Enter lands on the same
  // frame as the optimistic user bubble (no 1-frame ghost text in the composer).
  useLayoutEffect(() => {
    if (props.value === lastEmittedValueRef.current) return;
    const view = mountedView(editor);
    if (!editor || !view) return;
    const needsSync =
      props.value === ""
        ? !editor.isEmpty || editor.state.doc.childCount > 1
        : readDraft(editor) !== props.value;
    const drafted = lastEmittedValueRef.current;
    lastEmittedValueRef.current = props.value;
    const parse = (value: string) =>
      parseDraftMarkdownToDocument(value, { ...options, resolveSkill: resolveDraftSkillRef.current });
    if (needsSync && props.value && (!drafted || props.value.endsWith(`\n${drafted}`))) {
      const returnedValue = drafted ? props.value.slice(0, -drafted.length - 1) : props.value;
      const message = editor.schema.nodeFromJSON(parse(returnedValue));
      const returned = returnBeforeDictation(editor.state, message);
      if (returned) {
        view.dispatch(returned);
        cursor(editor);
        return;
      }
    }
    if (needsSync) {
      const wasFocused = editor.isFocused;
      // One undo of what is typed around it must not take the owner's text away.
      view.dispatch(closeHistory(editor.state.tr));
      editor.commands.setContent(
        props.value === ""
          ? EMPTY_DRAFT_DOC
          : parse(props.value),
        { emitUpdate: false },
      );
      view.dispatch(closeHistory(editor.state.tr));
      if (wasFocused && (props.value !== "" || !editor.isFocused)) {
        editor.commands.focus("end");
      }
      const nextActive = getActiveSlashTriggerRange(editor);
      trackedSkillRangesRef.current = nextActive ? [nextActive] : [];
      cursor(editor);
    }
  }, [editor, props.value]);

  useLayoutEffect(() => {
    const view = mountedView(editor);
    if (!editor || !view) return;
    if (editor.isEditable === props.disabled)
      editor.setEditable(!props.disabled, false);
    if (view.dom.getAttribute("aria-label") !== props.label) {
      view.dom.setAttribute("aria-label", props.label);
    }
    // The ghost text is hidden from browsing; the input reads it, with its Tab key, as a description.
    if (props.promptSuggestion) {
      view.dom.setAttribute("aria-describedby", promptSuggestionId);
    } else {
      view.dom.removeAttribute("aria-describedby");
    }
    if (placeholderRef.current !== props.placeholder) {
      placeholderRef.current = props.placeholder;
      view.dispatch(
        editor.state.tr
          .setMeta("placeholder", props.placeholder)
          .setMeta("addToHistory", false),
      );
    }
  }, [editor, props.disabled, props.label, props.placeholder, props.promptSuggestion, promptSuggestionId]);

  // When account custom skills finish loading after a draft was already hydrated,
  // locally replace matching `/<skill-slug>` text ranges with skill chip nodes via
  // a ProseMirror transaction (preserving surrounding plain text, marks, and selection).
  // Do not depend on `props.value` so ordinary typing never re-parses the draft.
  useEffect(() => {
    upgradeSkillTokensInDoc(editor, resolveDraftSkill);
  }, [editor, resolveDraftSkill, upgradeSkillTokensInDoc]);

  useEffect(() => {
    if (!editor || !mountedView(editor) || props.disabled) return;
    const text = props.takePendingInsert?.();
    if (text) {
      runProgrammaticInsert(() => {
        insertDraftText(editor, text, 0, {
          appendWhenBlurred: !hasUserSelectionRef.current,
          resolveSkill: resolveDraftSkillRef.current,
        });
      });
    }
  }, [editor, props.disabled, props.takePendingInsert, runProgrammaticInsert]);

  useImperativeHandle(
    props.ref,
    () => ({
      focus() {
        const view = mountedView(editor);
        if (!editor || !view) return;
        editor.commands.focus("end");
        view.focus();
      },
      blur() {
        const view = mountedView(editor);
        if (!editor || !view) return;
        editor.commands.blur();
        view.dom.blur();
      },
      insert(text, replaceBefore) {
        if (!editor || !mountedView(editor)) return;
        runProgrammaticInsert(() => {
          insertDraftText(editor, text, replaceBefore, {
            resolveSkill: resolveDraftSkillRef.current,
          });
        });
      },
      insertPlainText(text) {
        const view = mountedView(editor);
        if (!editor || !view || !editor.isEditable || !text) return;
        runProgrammaticInsert(() => {
          const { from, to } = editor.state.selection;
          const tr = editor.state.tr.insertText(text, from, to);
          view.dispatch(tr);
          editor.commands.focus("end");
          view.focus();
        });
      },
      readTriggerContext() {
        const view = mountedView(editor);
        if (!editor || !view) {
          return { focused: false, composing: false, inCode: false, beforeCursor: "" };
        }
        const focused = editor.isFocused;
        const composing = Boolean(view.composing);
        const { selection } = editor.state;
        // Select-all ends outside any paragraph; read from the last place a caret can be.
        const $pos = !focused
          ? Selection.atEnd(editor.state.doc).$to
          : selection.empty
            ? selection.$to
            : Selection.near(selection.$to, -1).$to;
        const { inCode, beforeCursor } = computeBeforeCursorAt(editor, $pos, focused);
        return { focused, composing, inCode, beforeCursor };
      },
      applyTriggerEdit({ text, replaceBefore = 0, atEndIfBlurred = true, focus = true, expectedBefore }) {
        const view = mountedView(editor);
        if (!editor || !view || !editor.isEditable || view.composing) return;
        const wasFocused = editor.isFocused;
        const useEnd = atEndIfBlurred && !wasFocused;
        const $pos = useEnd ? Selection.atEnd(editor.state.doc).$to : editor.state.selection.$to;
        const pos = $pos.pos;
        const minFrom = replaceBefore > 0 ? Math.max(1, $pos.start()) : 1;
        const insertFrom = Math.max(minFrom, pos - replaceBefore);
        if (
          expectedBefore !== undefined &&
          editor.state.doc.textBetween(insertFrom, pos, "\ufffc", "\ufffc") !== expectedBefore
        ) {
          if (focus) {
            if (useEnd) {
              editor.commands.focus("end");
            } else {
              editor.commands.focus();
            }
            view.focus();
          }
          return;
        }
        if (text.length > 0 || insertFrom < pos) {
          const tr = editor.state.tr;
          if (text.length > 0) {
            tr.insertText(text, insertFrom, pos);
          } else {
            tr.delete(insertFrom, pos);
          }
          // Inserting after a block atom can wrap text in a new paragraph.
          // Map the edit boundary, not the old caret or a character count.
          const caret = text.length ? tr.mapping.map(pos, 1) : tr.mapping.map(insertFrom, -1);
          tr.setSelection(Selection.near(tr.doc.resolve(caret), -1));
          view.dispatch(tr);
          if (focus) {
            editor.commands.focus();
            view.focus();
          }
          return;
        }
        if (focus) {
          if (useEnd) {
            editor.commands.focus("end");
          } else if (editor.state.selection.empty) {
            editor.commands.focus();
          } else {
            // Keep selected text: what is picked next goes after it, not over it.
            editor.commands.focus(pos);
          }
          view.focus();
        }
      },
      showPreview(preview) {
        const view = mountedView(editor);
        // The draft is the same, so nothing is to be told about it.
        if (editor && view) view.updateState(withDraftPreview(editor.state, preview));
      },
      beginDictation() {
        if (mountedView(editor)) dictationQueue.push("begin");
      },
      dictate(heard, takeFocus) {
        if (mountedView(editor)) dictationQueue.push({ heard, takeFocus });
      },
      endDictation() {
        if (mountedView(editor)) dictationQueue.push("end");
      },
      whenDictated(action) {
        dictationQueue.push(action);
      },
      pasteText(text) {
        const view = mountedView(editor);
        if (!editor || !view || !editor.isEditable) return false;
        view.focus();
        return pasteDraftText(editor, text, "") || view.pasteText(text);
      },
      getValue() {
        return lastEmittedValueRef.current;
      },
      clear() {
        lastEmittedValueRef.current = "";
        trackedSkillRangesRef.current = [];
        hasUserSelectionRef.current = false;
        const view = mountedView(editor);
        if (!editor || !view) return;
        const needsClear = !editor.isEmpty || editor.state.doc.childCount > 1;
        if (needsClear) {
          const wasFocused = editor.isFocused;
          editor.commands.setContent(EMPTY_DRAFT_DOC, { emitUpdate: false });
          if (wasFocused && !editor.isFocused) {
            editor.commands.focus("end");
          }
          cursor(editor);
        }
        // Undoing what is typed next must not bring the sent text back along with it.
        view.dispatch(closeHistory(editor.state.tr));
      },
    }),
    [dictationQueue, editor, runProgrammaticInsert],
  );

  const renderMentionContent = useCallback(
    (mention: RichTextMentionIdentity, actions: RichTextMentionRenderActions): ReactNode => {
      const def = mentionDefinition(mention.providerId);
      if (!def?.renderChip) return undefined;
      const href = createRichTextMentionHref(mention);
      const presentation = def.present(
        { entityId: mention.entityId, label: mention.label, scope: mention.scope },
        href,
      );
      if (!presentation) return undefined;
      return def.renderChip({
        href,
        name: presentation.name,
        summary: presentation.summary,
        isEditable: actions.editable,
        onLinkClick: latest.current.onMentionClick,
        removeButtonProps: {
          onMouseDown: (event) => {
            event.preventDefault();
            event.stopPropagation();
          },
          onClick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            actions.remove();
          },
        },
      });
    },
    [],
  );

  return (
    <RichTextMentionContentContext.Provider value={renderMentionContent}>
      <div className="chat-input-draft">
        <div className="chat-input-draft__stage">
          <EditorContent editor={editor} />
          {props.promptSuggestion ? (
            <div
              id={promptSuggestionId}
              className="chat-prompt-suggestion"
              aria-hidden="true"
              data-testid="composer-prompt-suggestion"
            >
              <span className="chat-prompt-suggestion__text">{props.promptSuggestion}</span>
              <span className="chat-prompt-suggestion__kbd">
                <kbd>Tab</kbd>
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </RichTextMentionContentContext.Provider>
  );
}
