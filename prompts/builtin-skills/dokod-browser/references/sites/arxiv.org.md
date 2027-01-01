---
site: "arxiv.org"
name: "arXiv"
summary: "Paper abstract/HTML/PDF URLs, category recent listings, and clean metadata or full-text reading"
match:
  - "arxiv.org"
verified_at: "2026-12-25"
---

# arXiv

## Canonical URLs

Prefer direct paper and search URLs using the canonical arXiv identifier (`YYMM.NNNNN` or `YYMM.NNNNNvN`):

- Abstract & metadata page: `https://arxiv.org/abs/<id>` (e.g., `https://arxiv.org/abs/1706.03762`)
- Official HTML full text (best for browser reading when available): `https://arxiv.org/html/<id>`
- Direct PDF file: `https://arxiv.org/pdf/<id>`
- Simple search across all fields: `https://arxiv.org/search/?query=<encoded_query>&searchtype=all&source=header`
- Title-only or author-only search: replace `searchtype=all` with `searchtype=title` or `searchtype=author`
- Category daily/recent feeds:
  - New submissions: `https://arxiv.org/list/<category>/new` (e.g., `cs.AI`, `cs.LG`, `cs.CL`, `cs.CV`, `stat.ML`)
  - Recent 5 days: `https://arxiv.org/list/<category>/recent`
  - Monthly archive: `https://arxiv.org/list/<category>/2026-12`

## Snapshot & DOM Strategy

- On `/abs/<id>`, focus on `#abs` to capture title (`.title`), authors (`.authors`), abstract (`blockquote.abstract`), submission dates (`.dateline`), primary/cross-listed subjects (`.tablecell.subjects`), and version history (`.submission-history`) without sidebars or Labs widgets.
- For reading full paper sections, check whether the `/abs/<id>` page offers an "HTML (experimental)" link to `/html/<id>`. HTML versions expose clean semantic headings, equations, and tables directly in the DOM—much faster and more legible than scrolling an embedded PDF viewer.
- On `/search/` pages, scope snapshots to `ol.breathe-horizontal` (`li.arxiv-result` items). Each item shows the arXiv ID, PDF/HTML links, title, authors, abstract snippet (with a `More` toggle), and submission date.
- On `/list/<cat>/recent`, entries alternate between `<dt>` (ID and format links) and `<dd>` (title, authors, subjects). By default only 25–50 entries show; append `?show=100` or `?skip=50&show=50` to paginate cleanly.

## Working Style & Gotchas

- **Version pinning**: `/abs/2401.12345` always resolves to the latest revision. When citing specific tables or claims, check `.submission-history` and note the exact version (`v1`, `v2`, etc.) and submission date.
- **Not all papers have `/html/`**: Older papers or papers with custom LaTeX macros may return 404 on `/html/<id>` or show conversion warnings. Fall back to `/abs/<id>` plus `/pdf/<id>` if the HTML rendition is missing or garbled.
- **Rate limits**: arXiv enforces strict request-rate limits and temporarily blocks bursts of rapid automated scraping. Pace requests, prefer listing/search pages over opening dozens of PDFs simultaneously, and if a rate-limit or verification notice appears, pause or hand off to the user.
- **Abstract truncation on search results**: Search result cards truncate long abstracts until `More` is clicked; open `/abs/<id>` directly for the complete abstract and BibTeX citation.
- **Peer-review status**: arXiv hosts preprints; check the `Comments:` or `Journal ref:` fields on `/abs/<id>` before reporting a paper as published at a specific venue.

## Useful Filters & Shortcuts

- Sort order parameter on `/search/`:
  - Newest announced first: `&order=-announced_date_first`
  - Oldest first: `&order=announced_date_first`
  - Relevance (default): `&order=`
- Result page size: `&size=50` (supports `25`, `50`, `100`, `200`).
- Hide abstracts on search pages for fast title scanning: `&abstracts=hide` (or `&abstracts=show`).
- Advanced date/classification filtering: `https://arxiv.org/search/advanced` supports combining multiple field clauses (`title`, `author`, `abstract`, `comments`) and restricting to `computer_science` or `mathematics` with custom date ranges.
- On `/abs/<id>`, the right-hand "References & Citations" box links to Semantic Scholar, Google Scholar, and the `Export BibTeX Citation` button.
