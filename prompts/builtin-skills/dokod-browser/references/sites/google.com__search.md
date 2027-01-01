---
site: "google.com/search"
name: "Google Search"
summary: "Search operators, time/region query params, clean organic SERP extraction, and consent handling"
match:
  - "google.com/search"
verified_at: "2026-12-25"
---

# Google Search

## Canonical URLs

Navigate directly to parameterized result URLs instead of typing into the homepage search box:

- Standard web search: `https://www.google.com/search?q=<encoded_query>&hl=en&gl=us`
- Force classic web-only results (reduces AI Overview, shopping carousels, and knowledge cards): `https://www.google.com/search?q=<encoded_query>&udm=14`
- Time-bounded results via `tbs`:
  - Past 24 hours: `&tbs=qdr:d`
  - Past week: `&tbs=qdr:w`
  - Past month: `&tbs=qdr:m`
  - Past year: `&tbs=qdr:y`
  - Custom date range: `&tbs=cdr:1,cd_min:1/1/2026,cd_max:12/31/2026`
- Verbatim mode (disables synonym expansion and fuzzy matching): `&tbs=li:1`
- Vertical tabs via `udm` or `tbm`:
  - News: `&tbm=nws`
  - Images: `&udm=2`
  - Shopping: `&udm=28`
- Pagination offset (0-indexed, multiples of 10): `&start=10`, `&start=20`

## Snapshot & DOM Strategy

- Scope snapshots to the main results region (`#search` or `#rso`) rather than the full page to skip the navigation header, sponsored ads, and sidebar knowledge panels.
- Organic results are grouped inside `#rso`; each standard result pairs a visible `<h3>` title with its wrapping `<a>` link and a short snippet block below it.
- Ignore top blocks labeled `Sponsored` / `Ad` and collapsible `People also ask` accordions unless the user explicitly asks for related questions.
- When an `AI Overview` block appears at the top, verify claims by opening the cited source links rather than quoting the generated summary alone.
- For pagination, read the target page link (`Next` or `&start=N`) directly instead of relying on infinite scroll, which varies by locale and session.

## Working Style & Gotchas

- **Consent dialogs**: On first visit (especially from EU/EEA regions), Google may redirect to `consent.google.com` or show a full-screen "Before you continue" overlay. Dismiss it via "Reject all" or "Accept all" before reading results.
- **Unusual traffic / CAPTCHA walls**: Rapid automated queries or datacenter IPs frequently trigger `/sorry/index` verification pages. Stop immediately and hand off to the user to complete verification; never attempt to solve or circumvent the challenge.
- **Locale drift**: Results, currency, and language shift with IP geolocation unless `&hl=` (interface language) and `&gl=` (country code) are explicitly included in the URL.
- **Snippet truncation**: Search snippets omit surrounding context and may show outdated cache text. Always navigate to the underlying destination URL when exact numbers, dates, or quotes matter.
- **Redirect wrappers**: Avoid copying intermediate `/url?q=...` tracking links when extracting citations; resolve or read the clean canonical target URL from the link text or after navigation.

## Useful Filters & Shortcuts

Combine standard search operators directly inside `q=`:

- Domain scoping: `site:docs.python.org` or `-site:pinterest.com`
- Exact phrase: `"exact phrase"`
- File type: `filetype:pdf` (e.g., `site:sec.gov filetype:pdf "Form 10-K"`)
- Title / URL targeting: `intitle:"release notes"` or `inurl:changelog`
- Date bounds in query: `after:2025-01-01 before:2026-01-01`
- Boolean grouping: `(golang OR rust) "memory model" -tutorial`
