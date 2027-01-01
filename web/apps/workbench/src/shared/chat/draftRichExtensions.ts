import {
  Extension,
  InputRule,
  Mark,
  Node,
  commands as tiptapCommands,
  findParentNode,
  markInputRule,
  mergeAttributes,
  resolveFocusPosition,
  textblockTypeInputRule,
  wrappingInputRule,
  type Editor,
  type Extensions,
} from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { canJoin } from "@tiptap/pm/transform";
import { normalizeSkillRawText } from "./skillChipCatalog";

const CODE_FENCE_ENTER_RE = /^ {0,3}(?:`{3,}|~{3,})([a-zA-Z0-9_+#.-]*)[ \t]*$/;
const HR_ENTER_RE = /^ {0,3}(?:---|___|\*\*\*)[ \t]*$/;

/** Wraps an InputRule so it never fires inside code blocks (e.g. Python `# comment` or JS `*`). */
function guardInputRule(
  rule: InputRule,
  predicate: (parent: { type: { name: string; spec: { code?: boolean } } }) => boolean,
): InputRule {
  return new InputRule({
    find: rule.find,
    undoable: rule.undoable,
    handler: (props) => {
      const parent = props.state.selection.$from.parent;
      if (!predicate(parent)) return null;
      return rule.handler(props);
    },
  });
}

function paragraphOnlyRule(rule: InputRule): InputRule {
  return guardInputRule(rule, (parent) => parent.type.name === "paragraph");
}

function nonCodeRule(rule: InputRule): InputRule {
  return guardInputRule(rule, (parent) => !parent.type.spec.code);
}

export const DraftBold = Mark.create({
  name: "bold",

  parseHTML() {
    return [
      { tag: "strong" },
      {
        tag: "b",
        getAttrs: (node) =>
          node instanceof HTMLElement && node.style.fontWeight !== "normal" && null,
      },
      {
        style: "font-weight=400",
        clearMark: (mark) => mark.type.name === this.name,
      },
      {
        style: "font-weight",
        getAttrs: (value) =>
          typeof value === "string" && /^(bold(er)?|[5-9]\d{2,})$/.test(value) && null,
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["strong", mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      "Mod-b": () => this.editor.commands.toggleMark(this.name),
      "Mod-B": () => this.editor.commands.toggleMark(this.name),
    };
  },

  addInputRules() {
    return [
      nonCodeRule(
        markInputRule({
          find: /(?<!\*)\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/,
          type: this.type,
        }),
      ),
      nonCodeRule(
        markInputRule({
          find: /(?:^|\s)__([^\s_](?:[^_]*[^\s_])?)__$/,
          type: this.type,
        }),
      ),
    ];
  },
});

export const DraftItalic = Mark.create({
  name: "italic",

  parseHTML() {
    return [
      { tag: "em" },
      {
        tag: "i",
        getAttrs: (node) =>
          node instanceof HTMLElement && node.style.fontStyle !== "normal" && null,
      },
      {
        style: "font-style=normal",
        clearMark: (mark) => mark.type.name === this.name,
      },
      { style: "font-style=italic" },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["em", mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      "Mod-i": () => this.editor.commands.toggleMark(this.name),
      "Mod-I": () => this.editor.commands.toggleMark(this.name),
    };
  },

  addInputRules() {
    return [
      nonCodeRule(
        markInputRule({
          find: /(?<!\*)\*([^\s*](?:[^*]*[^\s*])?)\*$/,
          type: this.type,
        }),
      ),
      nonCodeRule(
        markInputRule({
          find: /(?:^|\s)_([^\s_](?:[^_]*[^\s_])?)_$/,
          type: this.type,
        }),
      ),
    ];
  },
});

export const DraftCode = Mark.create({
  name: "code",
  excludes: "_",
  code: true,
  exitable: true,

  parseHTML() {
    return [
      {
        tag: "code",
        getAttrs: (node) =>
          node instanceof HTMLElement && !node.closest("pre") ? null : false,
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["code", mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      "Mod-e": () => this.editor.commands.toggleMark(this.name),
      "Mod-E": () => this.editor.commands.toggleMark(this.name),
    };
  },

  addInputRules() {
    return [
      nonCodeRule(
        markInputRule({
          find: /(?<!`)`([^`\s](?:[^`]*[^`\s])?|[^`\s])`$/,
          type: this.type,
        }),
      ),
    ];
  },
});

export const DraftStrike = Mark.create({
  name: "strike",

  parseHTML() {
    return [
      { tag: "s" },
      { tag: "del" },
      { tag: "strike" },
      {
        style: "text-decoration",
        consuming: false,
        getAttrs: (value) =>
          typeof value === "string" && value.includes("line-through") ? null : false,
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["s", mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-x": () => this.editor.commands.toggleMark(this.name),
      "Mod-Shift-X": () => this.editor.commands.toggleMark(this.name),
    };
  },

  addInputRules() {
    return [
      nonCodeRule(
        markInputRule({
          find: /(?<!~)~~([^\s~](?:[^~]*[^\s~])?)~~$/,
          type: this.type,
        }),
      ),
    ];
  },
});

export const DraftHeading = Node.create({
  name: "heading",
  content: "inline*",
  group: "block",
  defining: true,

  addAttributes() {
    return {
      level: {
        default: 1,
        rendered: false,
      },
    };
  },

  parseHTML() {
    return [1, 2, 3, 4, 5, 6].map((level) => ({
      tag: `h${level}`,
      attrs: { level },
    }));
  },

  renderHTML({ node, HTMLAttributes }) {
    const rawLevel = typeof node.attrs.level === "number" ? node.attrs.level : 1;
    const level = Math.min(6, Math.max(1, rawLevel));
    return [`h${level}`, mergeAttributes(HTMLAttributes), 0];
  },

  addInputRules() {
    return [
      paragraphOnlyRule(
        textblockTypeInputRule({
          find: /^(#{1,6})\s$/,
          type: this.type,
          getAttributes: (match) => ({
            level: Math.min(6, Math.max(1, match[1]?.length ?? 1)),
          }),
        }),
      ),
    ];
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (!empty || $from.parent.type.name !== this.name || $from.parentOffset !== 0) {
          return false;
        }
        return this.editor.commands.setNode("paragraph");
      },
    };
  },
});

export const DraftBulletList = Node.create({
  name: "bulletList",
  group: "block list",
  content: "listItem+",

  parseHTML() {
    return [{ tag: "ul" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["ul", mergeAttributes(HTMLAttributes), 0];
  },

  addInputRules() {
    return [
      paragraphOnlyRule(
        wrappingInputRule({
          find: /^\s*([-+*])\s$/,
          type: this.type,
        }),
      ),
    ];
  },
});

export const DraftOrderedList = Node.create({
  name: "orderedList",
  group: "block list",
  content: "listItem+",

  addAttributes() {
    return {
      start: {
        default: 1,
        parseHTML: (element) => {
          const raw = element.getAttribute("start");
          if (!raw) return 1;
          const parsed = Number.parseInt(raw, 10);
          return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
        },
        renderHTML: (attrs) =>
          typeof attrs.start === "number" && attrs.start !== 1
            ? { start: attrs.start }
            : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "ol" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["ol", mergeAttributes(HTMLAttributes), 0];
  },

  addInputRules() {
    return [
      paragraphOnlyRule(
        wrappingInputRule({
          find: /^(\d{1,9})\.\s$/,
          type: this.type,
          getAttributes: (match) => ({
            start: Math.max(1, Number.parseInt(match[1] ?? "1", 10) || 1),
          }),
          joinPredicate: (match, node) =>
            node.childCount + (Number(node.attrs.start) || 1) ===
            (Number.parseInt(match[1] ?? "1", 10) || 1),
        }),
      ),
    ];
  },
});

export const DraftListItem = Node.create({
  name: "listItem",
  content: "paragraph block*",
  defining: true,

  parseHTML() {
    return [{ tag: "li" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["li", mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => this.editor.commands.sinkListItem(this.name),
      "Shift-Tab": () => this.editor.commands.liftListItem(this.name),
      Backspace: () => {
        if (isEditorComposing(this.editor)) return false;
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (!empty || $from.parentOffset !== 0) return false;
        const listItem = findParentNode((node) => node.type.name === this.name)(selection);
        if (!listItem) return false;
        const isFirstChild = $from.pos === listItem.pos + 2;
        if (!isFirstChild) return false;
        const listDepth = listItem.depth - 1;
        const list = $from.node(listDepth);
        const itemIndex = $from.index(listDepth);
        const previous = list.maybeChild(itemIndex - 1);
        const isTrailingEmptyItem =
          $from.parent.content.size === 0 &&
          listItem.node.childCount === 1 &&
          itemIndex === list.childCount - 1;
        if (!previous || isTrailingEmptyItem) {
          return this.editor.commands.liftListItem(this.name);
        }
        const chain = this.editor.chain();
        if (previous.lastChild?.type.name !== "paragraph") {
          // joinItemBackward needs adjacent paragraphs. Keep trailing sublists after the joined text.
          let textEnd = 0;
          previous.forEach((child, offset) => {
            if (child.type.name === "paragraph") textEnd = offset + child.nodeSize;
          });
          const trailing = previous.content.cut(textEnd);
          const end = listItem.pos - 1;
          chain.command(({ tr }) => {
            tr.insert($from.after(), trailing).delete(end - trailing.size, end);
            return true;
          });
        }
        return chain.joinItemBackward().run();
      },
      Delete: () => {
        if (isEditorComposing(this.editor)) return false;
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (!empty || $from.parentOffset !== $from.parent.content.size) return false;
        if ($from.parent.type.name !== "paragraph") return false;
        const listItem = findParentNode((node) => node.type.name === this.name)(selection);
        if (!listItem || $from.depth !== listItem.depth + 1) return false;
        if ($from.index(listItem.depth) !== listItem.node.childCount - 1) return false;
        const listDepth = listItem.depth - 1;
        const list = $from.node(listDepth);
        if (!list.maybeChild($from.index(listDepth) + 1)) return false;
        return this.editor.commands.joinItemForward();
      },
    };
  },
});

export const DraftBlockquote = Node.create({
  name: "blockquote",
  content: "block+",
  group: "block",
  defining: true,

  parseHTML() {
    return [{ tag: "blockquote" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["blockquote", mergeAttributes(HTMLAttributes), 0];
  },

  addInputRules() {
    return [
      paragraphOnlyRule(
        wrappingInputRule({
          find: /^\s*>\s$/,
          type: this.type,
        }),
      ),
    ];
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (!empty || $from.parentOffset !== 0) return false;
        const quote = findParentNode((node) => node.type.name === this.name)(selection);
        if (!quote) return false;
        const isAtStartOfQuote = $from.pos === quote.pos + 2;
        if (!isAtStartOfQuote) return false;
        return this.editor.commands.lift(this.name);
      },
    };
  },
});

export const DraftCodeBlock = Node.create({
  name: "codeBlock",
  content: "text*",
  marks: "",
  group: "block",
  code: true,
  defining: true,

  addAttributes() {
    return {
      language: {
        default: null,
        parseHTML: (element) => {
          const explicit = element.getAttribute("data-language")?.trim();
          if (explicit) return explicit;
          const codeEl = element.querySelector("code");
          const cls = codeEl?.getAttribute("class") ?? "";
          const match = /(?:^|\s)language-([a-zA-Z0-9_+#.-]+)/.exec(cls);
          return match ? match[1]! : null;
        },
        rendered: false,
      },
    };
  },

  parseHTML() {
    return [{ tag: "pre", preserveWhitespace: "full" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const language =
      typeof node.attrs.language === "string" && node.attrs.language.trim()
        ? node.attrs.language.trim()
        : "";
    return [
      "pre",
      mergeAttributes(
        HTMLAttributes,
        language ? { "data-language": language } : {},
      ),
      [
        "code",
        language ? { class: `language-${language}` } : {},
        0,
      ],
    ];
  },

  addInputRules() {
    return [
      paragraphOnlyRule(
        textblockTypeInputRule({
          find: /^```([a-zA-Z0-9_+#.-]*)\s$/,
          type: this.type,
          getAttributes: (match) => ({
            language: match[1]?.trim() || null,
          }),
        }),
      ),
    ];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        if (!this.editor.isActive(this.name)) return false;
        return this.editor
          .chain()
          .command(({ tr }) => {
            tr.insertText("  ");
            return true;
          })
          .run();
      },
      Backspace: () => {
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (!empty || $from.parent.type.name !== this.name) return false;
        if ($from.parentOffset === 0 && $from.parent.textContent.length === 0) {
          return this.editor.commands.setNode("paragraph");
        }
        return false;
      },
      ArrowDown: () => {
        const { state } = this.editor;
        const { selection, doc } = state;
        const { $from, empty } = selection;
        if (!empty || $from.parent.type.name !== this.name) return false;
        const isLastTopBlock = $from.depth === 1 && $from.index(0) === doc.childCount - 1;
        if (!isLastTopBlock) return false;
        const textAfter = $from.parent.textBetween($from.parentOffset, $from.parent.content.size);
        if (textAfter.includes("\n")) return false;
        return this.editor.commands.exitCode();
      },
    };
  },
});

export const DraftHorizontalRule = Node.create({
  name: "horizontalRule",
  group: "block",
  atom: true,

  parseHTML() {
    return [{ tag: "hr" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["hr", mergeAttributes(HTMLAttributes)];
  },

  addInputRules() {
    return [
      paragraphOnlyRule(
        new InputRule({
          find: /^(?:---|___|\*\*\*)\s$/,
          handler: ({ state, chain }) => {
            const { $from } = state.selection;
            chain()
              .insertContentAt(
                { from: $from.before(), to: $from.after() },
                [{ type: "horizontalRule" }, { type: "paragraph" }],
              )
              .run();
          },
        }),
      ),
    ];
  },
});

function isEmptyDraftDocument(doc: Editor["state"]["doc"]): boolean {
  return (
    doc.childCount === 1 &&
    doc.firstChild?.type.name === "paragraph" &&
    doc.firstChild.content.size === 0
  );
}

function isEditorComposing(editor: Editor): boolean {
  if (editor.isDestroyed) return false;
  try {
    return editor.view.composing;
  } catch {
    return false;
  }
}

/**
 * Prevents `Mod-a` / `selectAll` (and any non-collapsed selection) on a
 * canonical empty draft document (`<p></p>`) from creating an `AllSelection(0, 2)`
 * over ProseMirror's trailing `<br>` break, which browsers paint as a vertical
 * blue selection bar over the placeholder's leading edge.
 */
export const DraftEmptySelectAllGuard = Extension.create({
  name: "draftEmptySelectAllGuard",

  addKeyboardShortcuts() {
    return {
      "Mod-a": () => {
        if (isEditorComposing(this.editor)) return false;
        const { doc, selection } = this.editor.state;
        if (!isEmptyDraftDocument(doc)) return false;
        if (!selection.empty || selection.from !== 1) {
          this.editor.commands.setTextSelection(1);
        }
        return true;
      },
    };
  },

  addCommands() {
    return {
      selectAll:
        () =>
        (props) => {
          if (isEmptyDraftDocument(props.tr.doc)) {
            if (isEditorComposing(props.editor)) return false;
            if (props.dispatch) {
              const { selection } = props.tr;
              if (!selection.empty || selection.from !== 1) {
                return tiptapCommands.setTextSelection(1)(props);
              }
            }
            return true;
          }
          return tiptapCommands.selectAll()(props);
        },
    };
  },

  dispatchTransaction({ transaction, next }) {
    if (
      !isEditorComposing(this.editor) &&
      !transaction.getMeta("composition") &&
      isEmptyDraftDocument(transaction.doc) &&
      !transaction.selection.empty
    ) {
      const collapsed = resolveFocusPosition(transaction.doc, "start");
      if (collapsed) {
        transaction.setSelection(collapsed);
      }
    }
    next(transaction);
  },
});

export const SKILL_REFERENCE_NODE_NAME = "skillReference";

export const DraftSkillReference = Node.create({
  name: SKILL_REFERENCE_NODE_NAME,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      slug: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-skill-slug")?.trim() ?? "",
        renderHTML: (attrs) =>
          typeof attrs.slug === "string" && attrs.slug.trim()
            ? { "data-skill-slug": attrs.slug.trim() }
            : {},
      },
      prefix: {
        default: "/",
        parseHTML: (element) =>
          element.getAttribute("data-skill-prefix") === "$" ? "$" : "/",
        renderHTML: (attrs) => ({
          "data-skill-prefix": attrs.prefix === "$" ? "$" : "/",
        }),
      },
      label: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-skill-label")?.trim() ?? "",
        renderHTML: (attrs) =>
          typeof attrs.label === "string" && attrs.label.trim()
            ? { "data-skill-label": attrs.label.trim() }
            : {},
      },
      icon: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-skill-icon")?.trim() || null,
        renderHTML: (attrs) =>
          typeof attrs.icon === "string" && attrs.icon.trim()
            ? { "data-skill-icon": attrs.icon.trim() }
            : {},
      },
      kind: {
        default: "builtin-skill",
        parseHTML: (element) =>
          element.getAttribute("data-skill-kind") === "skill" ? "skill" : "builtin-skill",
        renderHTML: (attrs) => ({
          "data-skill-kind": attrs.kind === "skill" ? "skill" : "builtin-skill",
        }),
      },
      rawText: {
        default: null,
        parseHTML: (element) =>
          normalizeSkillRawText(
            element.getAttribute("data-skill-raw-text"),
            element.getAttribute("data-skill-prefix") === "$" ? "$" : "/",
            element.getAttribute("data-skill-slug")?.trim() ?? "",
          ),
        renderHTML: (attrs) => {
          const validRawText = normalizeSkillRawText(
            attrs.rawText,
            attrs.prefix,
            attrs.slug,
          );
          return validRawText ? { "data-skill-raw-text": validRawText } : {};
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-rich-text-skill-reference]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const slug = typeof node.attrs.slug === "string" ? node.attrs.slug.trim() : "";
    const prefix = node.attrs.prefix === "$" ? "$" : "/";
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-rich-text-skill-reference": "true",
      }),
      slug ? `${prefix}${slug}` : "",
    ];
  },

  renderText({ node }) {
    const validRawText = normalizeSkillRawText(
      node.attrs.rawText,
      node.attrs.prefix,
      node.attrs.slug,
    );
    if (validRawText) {
      return validRawText;
    }
    const slug = typeof node.attrs.slug === "string" ? node.attrs.slug.trim() : "";
    if (!slug) return "";
    const prefix = node.attrs.prefix === "$" ? "$" : "/";
    return `${prefix}${slug}`;
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        if (isEditorComposing(this.editor)) return false;
        const { selection } = this.editor.state;
        if (!selection.empty) return false;
        const { $from } = selection;
        const nodeBefore = $from.nodeBefore;
        if (!nodeBefore || nodeBefore.type.name !== this.name) return false;
        return this.editor
          .chain()
          .deleteRange({ from: $from.pos - nodeBefore.nodeSize, to: $from.pos })
          .run();
      },
      Delete: () => {
        if (isEditorComposing(this.editor)) return false;
        const { selection } = this.editor.state;
        if (!selection.empty) return false;
        const { $from } = selection;
        const nodeAfter = $from.nodeAfter;
        if (!nodeAfter || nodeAfter.type.name !== this.name) return false;
        return this.editor
          .chain()
          .deleteRange({ from: $from.pos, to: $from.pos + nodeAfter.nodeSize })
          .run();
      },
    };
  },
});

const CONTAINER_BLOCK_NAMES = new Set(["orderedList", "bulletList", "blockquote"]);

/**
 * Intercepts Backspace at offset 0 of a paragraph immediately following a list or
 * blockquote so ProseMirror's `deleteBarrier` does not re-wrap the paragraph back
 * into a new list item or empty quote line (which creates a lift/wrap loop on lists).
 */
const DraftContainerJoinBackward = Extension.create({
  name: "draftContainerJoinBackward",

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        if (isEditorComposing(this.editor)) return false;
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (!empty || $from.parentOffset !== 0 || $from.parent.type.name !== "paragraph") {
          return false;
        }
        const parentDepth = $from.depth - 1;
        const indexInParent = $from.index(parentDepth);
        if (indexInParent === 0) return false;

        const prevBlock = $from.node(parentDepth).child(indexInParent - 1);
        if (!CONTAINER_BLOCK_NAMES.has(prevBlock.type.name)) {
          return false;
        }

        const paraStart = $from.before();
        const paraEnd = $from.after();
        const currentPara = $from.parent;

        let targetNode = prevBlock;
        let targetEndPos = paraStart;
        while (!targetNode.isTextblock) {
          if (targetNode.type.spec.isolating || targetNode.childCount === 0) {
            return false;
          }
          targetNode = targetNode.lastChild!;
          targetEndPos -= 1;
        }
        const targetContentEnd = targetEndPos - 1;

        if (
          currentPara.content.size > 0 &&
          !targetNode.canReplace(targetNode.childCount, targetNode.childCount, currentPara.content)
        ) {
          return false;
        }

        return this.editor.commands.command(({ tr, dispatch }) => {
          if (dispatch) {
            tr.delete(paraStart, paraEnd);
            if (currentPara.content.size > 0) {
              tr.insert(targetContentEnd, currentPara.content);
            }
            if (prevBlock.type.name === "orderedList" || prevBlock.type.name === "bulletList") {
              const joinPos = tr.mapping.map(paraStart);
              const $join = tr.doc.resolve(joinPos);
              if ($join.nodeAfter?.type === prevBlock.type && canJoin(tr.doc, joinPos)) {
                tr.join(joinPos);
              }
            }
            tr.setSelection(TextSelection.create(tr.doc, targetContentEnd));
            dispatch(tr.scrollIntoView());
          }
          return true;
        });
      },
    };
  },
});

export function createDraftRichExtensions(options?: {
  readonly includeSkillReference?: boolean;
}): Extensions {
  return [
    DraftBold,
    DraftItalic,
    DraftCode,
    DraftStrike,
    DraftHeading,
    DraftBulletList,
    DraftOrderedList,
    DraftListItem,
    DraftBlockquote,
    DraftCodeBlock,
    DraftHorizontalRule,
    ...(options?.includeSkillReference === false ? [] : [DraftSkillReference]),
    DraftContainerJoinBackward,
    DraftEmptySelectAllGuard,
  ];
}

function isInParentNode(editor: Editor, nodeName: string): boolean {
  return Boolean(findParentNode((node) => node.type.name === nodeName)(editor.state.selection));
}

function matchParagraphFenceOpener(editor: Editor): string | null {
  const { $from, empty } = editor.state.selection;
  if (!empty || $from.parent.type.name !== "paragraph") return null;
  if ($from.parentOffset !== $from.parent.content.size) return null;
  const text = $from.parent.textContent;
  const match = CODE_FENCE_ENTER_RE.exec(text);
  return match ? (match[1]?.trim() ?? "") : null;
}

function matchParagraphHorizontalRule(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection;
  if (!empty || $from.parent.type.name !== "paragraph") return false;
  if ($from.parentOffset !== $from.parent.content.size) return false;
  return HR_ENTER_RE.test($from.parent.textContent);
}

/**
 * Returns true when bare Enter should be handled by the rich text editor
 * instead of submitting the composer message.
 */
export function shouldDraftRichInterceptBareEnter(
  editor: Editor,
  submitOnEnter: boolean,
): boolean {
  if (!submitOnEnter) return true;
  if (matchParagraphFenceOpener(editor) !== null) return true;
  if (matchParagraphHorizontalRule(editor)) return true;
  const { $from } = editor.state.selection;
  const parentName = $from.parent.type.name;
  if (parentName === "codeBlock" || parentName === "heading") {
    return $from.parent.content.size === 0;
  }
  if (isInParentNode(editor, "blockquote") || isInParentNode(editor, "listItem")) {
    return $from.parent.content.size === 0;
  }
  return false;
}

/**
 * Unified Enter / Shift+Enter handler for rich text blocks.
 * Returns true when the key event was handled and default browser action was prevented.
 */
export function handleDraftRichEnter(
  editor: Editor,
  event: KeyboardEvent,
  submitOnEnter: boolean,
): boolean {
  if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey) {
    return false;
  }

  const isShift = event.shiftKey;

  // 1. Opening a fenced code block (` ```lang ` + Enter or Shift+Enter)
  const fenceLang = matchParagraphFenceOpener(editor);
  if (fenceLang !== null) {
    const { $from } = editor.state.selection;
    const blockStart = $from.start();
    const blockEnd = $from.end();
    event.preventDefault();
    editor
      .chain()
      .deleteRange({ from: blockStart, to: blockEnd })
      .setNode("codeBlock", { language: fenceLang || null })
      .run();
    return true;
  }

  // 2. Opening a horizontal rule (`---` + Enter or Shift+Enter)
  if (matchParagraphHorizontalRule(editor)) {
    const { $from } = editor.state.selection;
    const from = $from.before();
    const to = $from.after();
    event.preventDefault();
    editor
      .chain()
      .insertContentAt({ from, to }, [{ type: "horizontalRule" }, { type: "paragraph" }])
      .run();
    return true;
  }

  const { $from, empty } = editor.state.selection;
  const parentName = $from.parent.type.name;

  // 3. Inside codeBlock
  if (parentName === "codeBlock") {
    event.preventDefault();
    const text = $from.parent.textContent;
    const atEnd = empty && $from.parentOffset === $from.parent.content.size;
    if (submitOnEnter) {
      // With Enter-to-send, bare Enter on a non-empty code block submits; bare Enter on an
      // empty code block exits back to a paragraph. Shift+Enter adds newlines inside the block,
      // and Shift+Enter on an empty trailing line (`...\n`) exits the code block.
      if (!isShift && empty && text.length === 0) {
        editor.commands.setNode("paragraph");
        return true;
      }
      if (isShift && atEnd && text.endsWith("\n")) {
        const trimFrom = $from.pos - 1;
        editor
          .chain()
          .deleteRange({ from: trimFrom, to: $from.pos })
          .exitCode()
          .run();
        return true;
      }
      editor.commands.newlineInCode();
      return true;
    }
    // Without Enter-to-send: Shift+Enter at end, or Enter on an empty trailing line exits.
    if ((isShift && atEnd) || (!isShift && atEnd && text.endsWith("\n"))) {
      if (!isShift && text.endsWith("\n")) {
        const trimFrom = $from.pos - 1;
        editor
          .chain()
          .deleteRange({ from: trimFrom, to: $from.pos })
          .exitCode()
          .run();
      } else {
        editor.commands.exitCode();
      }
      return true;
    }
    editor.commands.newlineInCode();
    return true;
  }

  // 4. Inside listItem
  if (isInParentNode(editor, "listItem")) {
    event.preventDefault();
    const isEmptyItem = empty && $from.parent.content.size === 0;
    if (isEmptyItem) {
      editor.commands.liftListItem("listItem");
      return true;
    }
    if (!submitOnEnter && isShift) {
      editor.commands.setHardBreak();
      return true;
    }
    if (!editor.commands.splitListItem("listItem")) {
      editor.commands.splitBlock();
    }
    return true;
  }

  // 5. Inside blockquote
  if (isInParentNode(editor, "blockquote")) {
    event.preventDefault();
    const isEmptyLine = empty && $from.parent.content.size === 0;
    if (isEmptyLine) {
      editor.commands.lift("blockquote");
      return true;
    }
    editor.commands.splitBlock();
    return true;
  }

  // 6. Inside heading
  if (parentName === "heading") {
    event.preventDefault();
    if (empty && $from.parent.content.size === 0) {
      editor.commands.setNode("paragraph");
      return true;
    }
    const atEnd = empty && $from.parentOffset === $from.parent.content.size;
    if (atEnd) {
      editor.chain().splitBlock().setNode("paragraph").run();
    } else {
      editor.commands.splitBlock();
    }
    return true;
  }

  // 7. Normal paragraph: Shift+Enter splits into a new paragraph so Markdown block input rules
  // (`# `, `- `, `1. `, `> `, ```` ``` ````) work immediately on the next line and ChatMarkdown
  // preserves the visual line break.
  if (isShift && submitOnEnter) {
    event.preventDefault();
    editor.commands.splitBlock();
    return true;
  }

  return false;
}
