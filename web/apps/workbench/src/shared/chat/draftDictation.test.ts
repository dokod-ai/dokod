import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { beginDictation, dictatedText } from "../voiceInput/dictation.ts";

const dir = mkdtempSync(fileURLToPath(new URL("./.dictation-", import.meta.url)));
await build({
  entryPoints: [fileURLToPath(new URL("./draftDictation.ts", import.meta.url))],
  outfile: join(dir, "draftDictation.mjs"),
  bundle: true,
  format: "esm",
  external: ["@tiptap/*"],
  logLevel: "error",
});
const dictation = (await import(join(dir, "draftDictation.mjs"))) as typeof import("./draftDictation.ts");
rmSync(dir, { recursive: true, force: true });

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    divider: { group: "block" },
    text: { group: "inline" },
    hardBreak: { group: "inline", inline: true, leafText: () => "\n" },
    mention: { group: "inline", inline: true, atom: true },
  },
});
const [plugin] = (
  dictation.DraftDictationExtension.config.addProseMirrorPlugins as unknown as () => import("@tiptap/pm/state").Plugin[]
)();

function doc(text: string) {
  return schema.node("doc", null, [schema.node("paragraph", null, text ? [schema.text(text)] : [])]);
}

function draft(initial = "", node = doc(initial)) {
  let state = EditorState.create({ doc: node, plugins: [plugin, history()] });
  state = state.apply(state.tr.setSelection(TextSelection.atEnd(state.doc)));
  const run = (tr: Transaction | null) => {
    if (tr) state = state.apply(tr);
  };
  run(dictation.beginDraftDictation(state));
  return {
    text: () => state.doc.textBetween(0, state.doc.content.size, "\n", (leaf) => (leaf.type.name === "hardBreak" ? "\n" : "@")),
    caret: () => [state.selection.anchor, state.selection.head],
    select: (from: number, to = from) => run(state.tr.setSelection(TextSelection.create(state.doc, from, to))),
    /** Types over the selection, as the editor does. */
    type: (text: string) => run(state.tr.replaceSelectionWith(schema.text(text), false)),
    insert: (node: "hardBreak" | "mention") => run(state.tr.replaceSelectionWith(schema.node(node), false)),
    erase: (from: number, to: number) => run(state.tr.delete(from, to)),
    say: (heard: string) => run(dictation.writeDraftDictation(state, heard)),
    replaceAll: (text: string) => run(state.tr.replaceWith(0, state.doc.content.size, doc(text).content)),
    undo: () => undo(state, run),
    redo: () => redo(state, run),
    /** What follows is undone on its own, as after a pause. */
    pause: () => run(closeHistory(state.tr)),
    /** The owner replaces the whole draft. */
    set: (text: string) => run(state.tr.replaceWith(0, state.doc.content.size, doc(text).content).setMeta("preventUpdate", true)),
    end() {
      state = dictation.endDraftDictation(state);
    },
    /** A message that failed to send comes back in front. */
    giveBack: (text: string) => run(dictation.returnBeforeDictation(state, doc(text))),
    send() {
      this.end();
      this.set("");
      this.pause();
    },
    begin() {
      run(dictation.beginDraftDictation(state));
    },
  };
}

test("the utterance is rewritten in place and cancelling takes back only it", () => {
  const d = draft("abc");
  d.say("hi");
  d.say("hi there");
  assert.equal(d.text(), "abchi there");
  assert.deepEqual(d.caret(), [12, 12]);
  d.say("");
  assert.equal(d.text(), "abc");
});

test("what the user types while speaking stays whole, after, before and inside the words", () => {
  const d = draft();
  d.say("今天");
  d.type("m");
  d.say("今天下午");
  d.type("ine");
  d.say("今天下午三点");
  assert.equal(d.text(), "今天下午三点mine");
  d.select(1);
  d.type("X");
  d.say("今天下午三点开会");
  assert.equal(d.text(), "X今天下午三点开会mine");
  d.select(4);
  d.type("Y");
  d.say("今天下午三点开会讨论");
  assert.equal(d.text(), "X今天Y下午三点开会讨论mine");
  d.say("");
  assert.equal(d.text(), "XYmine");
});

test("the user's caret and selection stay where they are", () => {
  const d = draft("keep");
  d.say("hi");
  d.select(1, 3);
  d.say("hi there");
  assert.deepEqual(d.caret(), [1, 3]);
  d.select(6);
  d.say("hi there you");
  assert.deepEqual(d.caret(), [6, 6]);
});

test("typing as the first words arrive is not split by them", () => {
  const d = draft();
  d.type("he");
  d.say("你好");
  d.type("llo");
  d.say("你好吗");
  assert.equal(d.text(), "hello你好吗");
});

test("deleting recognized words does not bring them back", () => {
  const d = draft();
  d.say("one two");
  d.erase(5, 8);
  d.say("one two three");
  assert.equal(d.text(), "one  three");
  d.say("");
  assert.equal(d.text(), "");
});

test("typing the same word over a recognized one makes it the user's", () => {
  const d = draft();
  d.say("one two");
  d.select(1, 4);
  d.type("one");
  d.say("");
  assert.equal(d.text(), "one");
});

test("after sending, a late update cannot write into the next draft", () => {
  const d = draft("note: ");
  d.say("hello");
  d.send();
  d.say("hello world");
  assert.equal(d.text(), "");
  d.begin();
  d.say("hello");
  assert.equal(d.text(), "hello");
});

test("a message given back after it failed to send is neither lost nor repeated", () => {
  const d = draft();
  d.say("aa");
  d.send();
  d.begin();
  d.say("b");
  d.set("b\naa");
  d.say("bc");
  assert.equal(d.text(), "bc\naa");
  d.say("");
  assert.equal(d.text(), "\naa");

  const front = draft();
  front.say("今天");
  front.send();
  front.begin();
  front.say("下午");
  front.giveBack("今天");
  front.say("下午三点");
  assert.equal(front.text(), "今天\n下午三点");
  front.say("");
  assert.equal(front.text(), "今天\n");

  const early = draft();
  early.say("aa");
  early.send();
  early.begin();
  early.set("aa");
  early.say("bc");
  assert.equal(early.text(), "aabc");
  early.say("");
  assert.equal(early.text(), "aa");
});

test("words go after a mention and on a line of their own after a divider", () => {
  const mention = draft("", schema.node("doc", null, [schema.node("paragraph", null, [schema.node("mention")])]));
  mention.say("hi");
  assert.equal(mention.text(), "@hi");
  const divider = draft("", schema.node("doc", null, [schema.node("paragraph"), schema.node("divider")]));
  divider.say("hi");
  divider.say("hi there");
  assert.match(divider.text(), /hi there$/);
  divider.say("");
  assert.doesNotMatch(divider.text(), /hi/);
});

test("a message given back in front of words that begin like it leaves it whole", () => {
  const d = draft("今天去");
  d.send();
  d.begin();
  d.say("今天");
  d.giveBack("今天去");
  d.say("今天开会");
  assert.equal(d.text(), "今天去\n今天开会");
  d.say("");
  assert.equal(d.text(), "今天去\n");
});

test("undo while speaking is the user's alone, and afterwards takes the dictation back at once", () => {
  const d = draft("note ");
  d.say("今天");
  d.type("mine");
  d.pause();
  d.say("今天下午");
  d.undo();
  assert.equal(d.text(), "note 今天下午");
  d.redo();
  d.say("今天下午三点");
  assert.equal(d.text(), "note 今天下午三点mine");
  d.select(3);
  d.end();
  assert.equal(d.text(), "note 今天下午三点mine");
  assert.deepEqual(d.caret(), [3, 3]);
  d.type("X");
  d.undo();
  assert.equal(d.text(), "note 今天下午三点mine");
  d.undo();
  assert.equal(d.text(), "note mine");
  d.redo();
  assert.equal(d.text(), "note 今天下午三点mine");
});

test("undo after sending does not bring the sent text back with what follows", () => {
  const d = draft();
  d.say("今天");
  d.send();
  d.begin();
  d.say("下午");
  d.type("X");
  d.undo();
  assert.equal(d.text(), "下午");
});

test("undo keeps a message that came back into the empty draft and the words after it", () => {
  const d = draft();
  d.say("今天");
  d.send();
  d.begin();
  d.giveBack("今天");
  d.type("X");
  d.say("下午");
  assert.equal(d.text(), "今天X下午");
  d.undo();
  assert.equal(d.text(), "今天下午");
  d.say("下午去");
  assert.equal(d.text(), "今天下午去");
  d.say("");
  assert.equal(d.text(), "今天");
});

test("undoing a paste over the whole draft keeps the words said after it", () => {
  const d = draft();
  d.say("今天");
  d.pause();
  d.replaceAll("改写");
  d.say("今天下午");
  d.undo();
  d.say("今天下午开会");
  assert.match(d.text(), /^今天\s*下午开会$/);
});

test("a mark that appears inside words the user edited neither repeats nor drops a word", () => {
  const d = draft();
  d.say("今天天气很好");
  d.select(5);
  d.type("真");
  d.say("今天，天气很好，我们去公园");
  assert.equal(d.text(), "今天天气真很好我们去公园");
  d.say("今天天气，很好，我们去公园，你觉得呢？");
  assert.equal(d.text(), "今天天气真很好我们去公园，你觉得呢？");
});

test("marks that arrive late for settled words are not written with the words after them", () => {
  const written = (settled: string, letters: number, heard: string) =>
    dictatedText({ ...beginDictation(0), heard: settled, settled: letters }, heard, true);
  assert.equal(written("今天天气很好我们", 8, "今天天气很好，我们，下午去公园，你觉得呢？"), "下午去公园，你觉得呢？");
  assert.equal(written("你吃饭了吗", 5, "你吃饭了吗？"), "");
  assert.equal(written("你吃饭了吗", 5, "你吃饭了吗？我还没吃。"), "我还没吃。");
  assert.equal(written("你好，我们", 4, "你好我们走"), "走");
});

test("a guess that takes words back does not repeat the ones the user edited", () => {
  const d = draft();
  d.say("今天天气很好我们");
  d.select(3);
  d.type("X");
  d.say("今天天气很好");
  d.say("今天天气很好，我们去公园");
  assert.equal(d.text(), "今天X天气很好我们去公园");
});

test("a mark the user typed behind the words is not doubled by the closing one", () => {
  for (const mark of ["？", "?", "！", "。"]) {
    const d = draft();
    d.say("你吃饭了吗");
    d.type(mark);
    d.say("你吃饭了吗？");
    assert.equal(d.text(), `你吃饭了吗${mark}`);
    d.end();
    assert.equal(d.text(), `你吃饭了吗${mark}`);
  }
  for (const typed of [" ？", "  ?", "\u3000？ 然后呢"]) {
    const d = draft();
    d.say("你吃饭了吗");
    d.type(typed);
    d.say("你吃饭了吗？");
    assert.equal(d.text(), `你吃饭了吗${typed}`);
  }
  // A mark on the next line, or behind a mention, does not close these words.
  for (const [node, shown] of [["hardBreak", "\n"], ["mention", "@"]] as const) {
    const d = draft();
    d.say("你吃饭了吗");
    d.insert(node);
    d.type(" ？");
    d.say("你吃饭了吗？");
    assert.equal(d.text(), `你吃饭了吗？${shown} ？`);
  }
  const words = draft();
  words.say("你吃饭了吗");
  words.type("然后呢");
  words.say("你吃饭了吗？");
  assert.equal(words.text(), "你吃饭了吗？然后呢");
});

test("marks inside the words stay when the user closed the sentence, and the closing one returns with their mark gone", () => {
  const d = draft();
  d.say("你好，你吃饭了吗");
  d.type("？");
  d.say("你好，你吃饭了吗？");
  assert.equal(d.text(), "你好，你吃饭了吗？");
  d.erase(9, 10);
  d.say("你好，你吃饭了吗？");
  assert.equal(d.text(), "你好，你吃饭了吗？");
});
