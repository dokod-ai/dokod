import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import {
  beginDictation,
  caretFollows,
  commonPrefix,
  dictatedText,
  followEdit,
  type Dictation,
} from "../voiceInput/dictation";

const DICTATION_KEY = new PluginKey<Dictation | null>("draftDictation");

function follow(dictation: Dictation, transaction: Transaction): Dictation {
  // The owner replaced the whole draft, e.g. to give a message that failed to send back. What
  // both versions share was not edited.
  if (transaction.getMeta("preventUpdate") !== undefined) {
    const before = transaction.before.content;
    const from = before.findDiffStart(transaction.doc.content);
    const ends = before.findDiffEnd(transaction.doc.content);
    if (from === null || !ends) return dictation;
    // The shared end may reach back over the shared start, as in "aa" becoming "aaa".
    const overlap = Math.max(0, from - Math.min(ends.a, ends.b));
    return followEdit(dictation, from, ends.a + overlap, ends.b + overlap);
  }
  return followSteps(dictation, transaction);
}

function followSteps(dictation: Dictation, transaction: Transaction): Dictation {
  let next = dictation;
  for (const map of transaction.mapping.maps) {
    // Later ranges first: each is given in the positions from before this step.
    const edits: Array<readonly [number, number, number]> = [];
    map.forEach((oldStart, oldEnd, newStart, newEnd) => {
      edits.unshift([oldStart, oldEnd, oldStart + newEnd - newStart]);
    });
    for (const [from, to, newTo] of edits) next = followEdit(next, from, to, newTo);
  }
  return next;
}

/** Follows the words of the current utterance through every change of the draft. */
export const DraftDictationExtension = Extension.create({
  name: "draftDictation",
  addProseMirrorPlugins() {
    return [
      new Plugin<Dictation | null>({
        key: DICTATION_KEY,
        state: {
          init: () => null,
          apply(transaction, dictation) {
            const next = transaction.getMeta(DICTATION_KEY) as Dictation | null | undefined;
            if (next !== undefined) return next;
            return dictation && transaction.docChanged ? follow(dictation, transaction) : dictation;
          },
        },
      }),
    ];
  },
});

/** The words of the next utterance go to the end of the draft. */
export function beginDraftDictation(state: EditorState): Transaction {
  return state.tr.setMeta(DICTATION_KEY, beginDictation(Selection.atEnd(state.doc).to));
}

/**
 * Puts a message that failed to send in front of the draft under dictation, leaving the draft as
 * it is: replacing it whole would lose track of the recognized words.
 */
export function returnBeforeDictation(state: EditorState, message: Node): Transaction | null {
  const dictation = DICTATION_KEY.getState(state);
  if (!dictation) return null;
  const { paragraph, hardBreak } = state.schema.nodes;
  const tr = state.tr.setMeta("addToHistory", false);
  const last = message.lastChild!;
  const first = state.doc.firstChild!;
  if (last.type === paragraph && first.type === paragraph) {
    const empty = state.doc.childCount === 1 && first.content.size === 0;
    tr.insert(1, empty ? last.content : last.content.append(Fragment.from(hardBreak!.create())));
    tr.insert(0, message.content.cut(0, message.content.size - last.nodeSize));
  } else {
    tr.insert(0, message.content);
  }
  const { typing } = dictation;
  return tr.setMeta("preventUpdate", true).setMeta(DICTATION_KEY, { ...followSteps(dictation, tr), typing });
}

/**
 * The utterance is over. Its words were kept out of the undo history, which while speaking holds
 * only the user's own edits; now one undo takes all of them back. The draft itself stays the same.
 */
export function endDraftDictation(state: EditorState): EditorState {
  const dictation = DICTATION_KEY.getState(state);
  if (!dictation) return state;
  const parts = [...dictation.kept, dictation]
    .filter((part) => part.end > part.start)
    .sort((left, right) => left.start - right.start);
  const without = state.tr.setMeta(DICTATION_KEY, null).setMeta("addToHistory", false);
  for (const part of parts.toReversed()) without.delete(part.start, part.end);
  const bare = state.apply(without);
  if (parts.length === 0) return bare;
  const restored = closeHistory(bare.tr);
  for (const part of parts) restored.replace(part.start, part.start, state.doc.slice(part.start, part.end));
  if (!restored.doc.eq(state.doc)) return state.apply(state.tr.setMeta(DICTATION_KEY, null));
  restored.setSelection(Selection.fromJSON(restored.doc, state.selection.toJSON()));
  const ended = bare.apply(restored);
  return ended.apply(closeHistory(ended.tr));
}

/** Writes what has been heard of the utterance so far; empty takes back what it wrote. */
export function writeDraftDictation(state: EditorState, heard: string): Transaction | null {
  const dictation = DICTATION_KEY.getState(state);
  if (!dictation) return null;
  const tr = state.tr.setMeta("addToHistory", false);
  if (!heard) {
    const parts = [...dictation.kept, dictation].filter((part) => part.end > part.start);
    for (const part of parts.sort((left, right) => right.start - left.start)) tr.delete(part.start, part.end);
    return tr.setMeta(DICTATION_KEY, null);
  }
  let { start, end } = dictation;
  // After a divider or another block there is no line to write into yet.
  if (start === end && !tr.doc.resolve(start).parent.isTextblock) {
    tr.insert(start, state.schema.nodes.paragraph!.create());
    start = end = start + 1;
  }
  const written = tr.doc.textBetween(start, end);
  // Line breaks and mentions have no text of their own; either one ends the line for a mark.
  const following = tr.doc.textBetween(end, tr.doc.resolve(end).end(), "", "\n");
  const text = dictatedText(dictation, heard, start === 1, following);
  const same = commonPrefix(written, text);
  if (written !== text) {
    const caret = tr.selection;
    const follows = caret.empty && caret.head === end && caretFollows(dictation);
    const at = start + same;
    const step = tr.steps.length;
    if (at < end) tr.delete(at, end);
    if (same < text.length) tr.insert(at, state.schema.text(text.slice(same), tr.doc.resolve(at).marks()));
    if (caret instanceof TextSelection) {
      // Left to itself the selection would move along; a caret where the user types must not.
      const mapping = tr.mapping.slice(step);
      const place = (position: number) => mapping.map(position, follows ? 1 : -1);
      tr.setSelection(TextSelection.create(tr.doc, place(caret.anchor), place(caret.head)));
    }
    if (follows) tr.scrollIntoView();
  }
  return tr.setMeta(DICTATION_KEY, { ...dictation, start, end: start + text.length, heard });
}
