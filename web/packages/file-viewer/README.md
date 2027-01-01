# Workspace File Viewer

Private workspace file preview registry and React surface. The package composes
the built-in presets and Office adapters; hosts supply static asset paths.
Office adapters live in `src/adapters/office/` and load only when selected.

The package is read-only. File acquisition, authorization, caching and native
window lifecycle remain host responsibilities.

## Registration contract

The default catalog explicitly aggregates `presets/lite.ts` and
`presets/office.ts`. `catalog.extensions` is the machine-readable list used by
Files, Agent surfaces, and future capability reporting; consumers must not keep
a second file-type allowlist. The checked-in lightweight manifests are generated
from the installed presets and verified by the package `check` script, while preset
and renderer code loads only after the catalog selects that renderer.

Custom formats use the same build-time registry:

```ts
const registry = createWorkspaceFileViewerRegistry();
registerDefaultFileViewers(registry);
registry.register({
  id: "acme.diagram",
  extensions: ["acme"],
  mimeTypes: ["application/vnd.acme.diagram"],
  priority: 300,
  capabilities: { readonly: true, zoom: true },
  renderer: {
    kind: "custom",
    rendererId: "acme.diagram",
    load: () => import("./acmeDiagramRenderer.ts")
  }
});
const catalog = registry.seal();
```

Desktop has one explicit composition recipe used by both the session side panel
and independent file window. Product renderers are added to that recipe, never
registered through process-global mutation.

The registry rejects duplicate identities and ambiguous equal-priority owners. Editing can be
added later as a separate capability adapter; renderer registration and file
loading do not grant write authority.

## Host configuration

Both Platform and Detail call `createDefaultFileViewerCatalog` with `assetBaseUrl`
for preset assets and `officeAssets: { assetBaseUrl, calcAssetBaseUrl }` for their
Office deployment. Supplying Office assets registers the shared Word, Excel,
CSV, TSV and PPTX engines, including when optional third-party presets are disabled.
Without Office assets, the catalog contains only the baseline renderers.

The adapters consume existing private Office conversion/rendering packages.
They own workbook adaptation, formula calculation and preview resource disposal;
hosts own access policy, source URLs/bytes, download and sharing.

## Preview continuity

The Flyfish integration keeps renderer options stable across unrelated host
updates. Replacing a state callback or toolbar action does not reload the source
or discard the rendered document; state events use the latest committed callback.
Source and effective renderer configuration changes still update the viewer.

## Remote raster previews

A URL source with a supported raster MIME and the default lite renderer mounts
the shared native image viewport directly. It does not fetch an ArrayBuffer or
create a Blob before rendering. The visible image owns decode success/failure;
loading/fallback and metadata/state callbacks remain part of the FileViewer
contract. State callbacks reflect committed decode state, including an image
event that arrives before the initial passive effects. The viewport shows a zoom
control only when the host passes `zoomControl="slider"`. Custom renderer priority, SVG,
unknown MIME, and byte sources retain their previous renderer paths.

Detail resolves authorized metadata through its existing file access service.
Detail owns one authenticated URL
refresh on failure, cancellation, and terminal access reporting. FileViewer does
not know Workspace/exposure identity, sign links or renew credentials. Original file
downloads remain separate from preview acquisition.

## Surface colour

Every viewer surface (toolbar, slide rail, document and image canvas) reads the
CSS custom property `--file-viewer-surface` before its own default. A host that
embeds the viewer in a panel of its own colour sets it once on an ancestor, so
the viewer carries that one colour instead of its fronted/panel/canvas shades.
Floating controls and the documents themselves keep their own colours.

## Markdown documents

Platform's file panels and Detail share the Markdown renderer in
`@file-viewer/preset-lite` (`@file-viewer/renderer-text`). Its `marked` parser
supports ordinary Markdown and GFM tables, task lists, strikethrough and
autolinks. HTML is sanitized before display. The repository patch preserves
YAML frontmatter and configures Mermaid to produce native SVG labels: the
renderer parses the resulting SVG as XML, so HTML labels containing `<br>`
cannot be used. Document directives cannot override that setting. Invalid
Mermaid retains its source and error message without blocking later diagrams
or leaving Mermaid's error SVG outside the viewer.

Agent messages use their own React Markdown renderer for streaming, mentions
and response annotations; they do not consume the file renderer. Both surfaces
support Mermaid, but there is no single Markdown extension contract spanning
messages and files. Chat messages use their own GFM/HighlightedCode presentation;
Mermaid fences remain code there. Math/LaTeX rendering and syntax highlighting inside Markdown
fences are not provided by this file renderer; standalone source files use the
separate code renderer. Format parity should be added at the rendering owner,
with shared fixtures, rather than through panel-specific HTML transformations.
