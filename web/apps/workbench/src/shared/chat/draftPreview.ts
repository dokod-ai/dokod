import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, Selection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface DraftPreview {
  /** Drawn at the end of the draft, in its text flow. */
  readonly element: HTMLElement;
  /** Starts a new line below the draft instead of going on with its last one. */
  readonly newLine: boolean;
}

const PREVIEW_KEY = new PluginKey<DecorationSet>("draftPreview");

/** Draws what a click elsewhere would add to the draft. It is never part of the draft or its undo history. */
export const DraftPreviewExtension = Extension.create({
  name: "draftPreview",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: PREVIEW_KEY,
        state: {
          init: () => DecorationSet.empty,
          apply(transaction, shown) {
            const next = transaction.getMeta(PREVIEW_KEY) as DecorationSet | undefined;
            if (next) return next;
            return transaction.docChanged ? DecorationSet.empty : shown;
          },
        },
        props: {
          decorations: (state) => PREVIEW_KEY.getState(state),
        },
      }),
    ];
  },
});

export function withDraftPreview(state: EditorState, preview: DraftPreview | null): EditorState {
  const { doc } = state;
  const shown = preview
    ? DecorationSet.create(doc, [
        Decoration.widget(
          preview.newLine ? doc.content.size : Selection.atEnd(doc).to,
          preview.element,
          { side: 1, ignoreSelection: true },
        ),
      ])
    : DecorationSet.empty;
  return state.apply(state.tr.setMeta(PREVIEW_KEY, shown));
}
