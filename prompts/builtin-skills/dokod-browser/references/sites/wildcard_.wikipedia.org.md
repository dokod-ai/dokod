---
site: "*.wikipedia.org"
name: "Wikipedia"
summary: "Direct /wiki/ URLs across language editions, TOC anchors, infoboxes, and structured extraction"
match:
  - "*.wikipedia.org"
verified_at: "2026-12-25"
---

# Wikipedia

## Canonical URLs

Replace `<lang>` with the ISO 639-1 edition code (`en`, `zh`, `ja`, `de`, `fr`, etc.):

- Direct article URL (spaces become underscores): `https://<lang>.wikipedia.org/wiki/<Article_Title>`
- Direct section jump via fragment: `https://<lang>.wikipedia.org/wiki/<Article_Title>#<Section_Heading>`
- Search or exact-title redirect: `https://<lang>.wikipedia.org/w/index.php?search=<encoded_query>`
- Full-text search (skips automatic title redirect): `https://<lang>.wikipedia.org/w/index.php?search=<encoded_query>&fulltext=1`
- Printable / low-chrome view for clean text reading: `https://<lang>.wikipedia.org/w/index.php?title=<Article_Title>&printable=yes`
- Revision history (for checking recency or edit disputes): `https://<lang>.wikipedia.org/w/index.php?title=<Article_Title>&action=history`
- Chinese variant normalization on `zh.wikipedia.org`: use `/zh-cn/<Title>` or `/zh-tw/<Title>` when a specific script variant is needed.

## Snapshot & DOM Strategy

- Scope snapshots and text extraction to `#mw-content-text` (specifically `.mw-parser-output`) so left navigation, language switchers, and footer category trees do not bloat context.
- For quick fact lookup, read the right-hand summary box (`.infobox`) and the lead paragraphs before the first `<h2>` heading first; most key dates, founders, locations, and metrics live there.
- On long articles, inspect the table of contents (`#vector-toc` or `#toc`) to find the exact section anchor, then jump via URL fragment (`#Section_Name`) instead of scrolling through dozens of screens.
- Wide comparison tables (`.wikitable`) often collapse or wrap awkwardly at narrow viewports; read table rows systematically and check for `colspan` / `rowspan` headers before summarizing.
- Expand collapsed navboxes (`.mw-collapsible`) only when needed—they contain hundreds of dense links.

## Working Style & Gotchas

- **Disambiguation pages**: Ambiguous titles (e.g., `/wiki/Mercury` or `/wiki/Go`) land on a disambiguation list rather than the intended article. Check the lead sentence ("may refer to:") and follow the exact parenthesized title link such as `/wiki/Go_(programming_language)`.
- **Fundraising and notice banners**: Dismiss `#centralNotice` banners only if they obscure viewport controls; they do not block reading `#mw-content-text`.
- **Citation verification**: Inline `[1]`, `[2]` superscripts point to `#cite_note-N` inside `.references`. When primary-source accuracy is required, inspect the reference entry and open the original external source rather than treating Wikipedia prose as a primary citation.
- **Language edition divergence**: Coverage depth and recency vary widely across `en`, `zh`, and `ja` editions. Cross-check the English edition for global topics and the local-language edition for regional entities.
- **Mobile redirect**: Avoid `en.m.wikipedia.org` for long articles because sections start collapsed by default; switch to the desktop `en.wikipedia.org` host so all sections are expanded in the DOM.

## Useful Filters & Shortcuts

- Search operators supported in `/w/index.php?search=`:
  - `intitle:<word>` — match only article titles
  - `incategory:"<Category Name>"` — restrict to a Wikipedia category
  - `prefix:<Title_Prefix>` — list subpages or articles sharing a prefix
  - `insource:"<exact phrase>"` — search raw wikitext
- Keyboard shortcut `/` focuses the search input on desktop Vector skin.
- Append `#References` or `#External_links` to jump straight to source lists and official websites.
