# @dokod/office-preview

OOXML preview facade for DOCX, PPTX, and XLSX files.

```ts
import { createOoxmlPreviewService } from "@dokod/office-preview";
```

Renderers and their styles come from `@dokod/office-render`.

The preview service needs the pinned OOXML runtime assets to be served by the host application:

- `fflate.js`
- `dokod_ooxml_import.js`
- `dokod_ooxml_import.wasm`

The two `dokod_ooxml_import` files come from the npm package `@dokod/ooxml-wasm`; the dokod
Web build copies them and the local `fflate.js` loader into its static directory. Pass that directory URL as
`assetBaseUrl`.

```ts
const service = createOoxmlPreviewService({
  assetBaseUrl: "/_static/detail-v2/ooxml-convert/"
});
```
