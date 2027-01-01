import type { DocxRenderComment, DocxRenderNote } from "../model";
import { DocxBlockRenderer } from "./DocxBlockRenderer";
import type { DocxRenderContext } from "./render-context";
import { keyForBlock } from "./render-keys";

interface DocxReferenceAreaRendererProps {
  comments: DocxRenderComment[];
  context?: DocxRenderContext;
  notes: DocxRenderNote[];
}

function DocxNoteRenderer({
  context,
  note
}: {
  context?: DocxRenderContext;
  note: DocxRenderNote;
}) {
  return (
    <li className="tsh-docx-note-item">
      <span className="tsh-docx-note-label">{note.id}</span>
      <div className="tsh-docx-reference-body">
        {note.blocks.map((block) => (
          <DocxBlockRenderer
            block={block}
            context={context}
            key={keyForBlock(block)}
          />
        ))}
      </div>
    </li>
  );
}

function DocxCommentRenderer({
  comment,
  context
}: {
  comment: DocxRenderComment;
  context?: DocxRenderContext;
}) {
  return (
    <li className="tsh-docx-comment-item">
      <span className="tsh-docx-comment-label">[{comment.id}]</span>
      <div className="tsh-docx-reference-body">
        {comment.author ? (
          <div className="tsh-docx-comment-author">{comment.author}</div>
        ) : null}
        {comment.blocks.map((block) => (
          <DocxBlockRenderer
            block={block}
            context={context}
            key={keyForBlock(block)}
          />
        ))}
      </div>
    </li>
  );
}

export function DocxReferenceAreaRenderer({
  comments,
  context,
  notes
}: DocxReferenceAreaRendererProps) {
  if (notes.length === 0 && comments.length === 0) {
    return null;
  }

  return (
    <aside className="tsh-docx-reference-area">
      {notes.length > 0 ? (
        <ol className="tsh-docx-note-list">
          {notes.map((note) => (
            <DocxNoteRenderer
              context={context}
              key={`${note.noteType}-${note.id}`}
              note={note}
            />
          ))}
        </ol>
      ) : null}
      {comments.length > 0 ? (
        <ol className="tsh-docx-comment-list">
          {comments.map((comment) => (
            <DocxCommentRenderer
              comment={comment}
              context={context}
              key={comment.id}
            />
          ))}
        </ol>
      ) : null}
    </aside>
  );
}
