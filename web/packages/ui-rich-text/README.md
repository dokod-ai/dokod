# @dokod/ui-rich-text

Host-agnostic rich text foundations for dokod frontend packages.

This package owns:

- generic markdown-link helpers and mention-link serialization
- the Tiptap mention and workspace-reference nodes
- the mention palette shell

This package should not own workspace-domain semantics such as `/workspace/...`
path policy, workspace-file markdown meaning, host file lookup, or product
workflow-specific reference rules. Those stay with the owning workspace-domain
package or host adapter.

Public subpaths: `at-panel`, `core`, `editor`, and `types`. There is no package
root export.

Known transitional seam:

- the workspace-reference node still embeds workspace-reference semantics
  such as `/workspace/...` link handling and workspace reference presentation
- treat that behavior as transitional implementation, not as the intended
  public contract of `@dokod/ui-rich-text`
- before adding another host-specific inline reference contract here, stop and
  re-evaluate the generic rich-text reference seam across real consumers

## Mention Contract

The stable `@` mention storage contract is provider-agnostic:

```md
[@Label](mention://provider-id/entity-id?scopeId=dokod)
```

Stable stored attrs:

```ts
interface RichTextMentionAttrs {
  trigger: "@";
  providerId: string;
  entityId: string;
  label: string;
  scope?: Readonly<Record<string, string>>;
  presentation?: RichTextMentionPresentation;
}
```

Why this shape:

- `providerId` identifies which host capability owns the token
- `entityId` is the durable identity and must not depend on visible copy
- `label` is the last rendered fallback text so readonly and indexing can still
  work without a roundtrip
- `scope` holds short identity fields needed to locate the entity
- `presentation` is editor-only display data and is not serialized to Markdown

The host owns the editor: it creates the Tiptap editor, registers the nodes
returned by `createRichTextTriggerExtensions`, and decides what can be
mentioned, how candidates are queried, and what gets inserted.
`RichTextMentionContentContext` and `RichTextMentionIconContext` let the host
render the content and icon of a mention pill.

Markdown serialization includes only `providerId`, `entityId`, `label`, and
short `scope` fields. It does not serialize `presentation`, `href`, `kind`,
`version`, or arbitrary metadata.

## Mention Palette

`MentionPalette` from `@dokod/ui-rich-text/at-panel` is the shared candidate
panel shell. It renders the state it is given: build that state with
`buildMentionPaletteModel` and `mentionPaletteGroup`, and render each row
through the `renderItem` slot. The host imports `mentionPalette.css` next to
it. Item data, i18n strings, icons, keyboard shortcut policy, and insertion
side effects stay in the host.
