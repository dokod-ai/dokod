---
site: "ikea.com"
name: "IKEA"
summary: "Locale-prefixed search & /p/ URLs, dimensions/materials drawers, and store stock checks"
match:
  - "ikea.com"
verified_at: "2026-12-25"
---

# IKEA

## Canonical URLs

IKEA URLs are **country and language prefixed** (`/<country>/<lang>/`, e.g., `/us/en/`, `/gb/en/`, `/de/de/`, `/jp/ja/`, `/cn/zh/`). Always pick the locale matching the user's region because catalog SKUs, dimensions (imperial vs metric), and prices differ by country:

- Product search: `https://www.ikea.com/<country>/<lang>/search/?q=<encoded_query>` (e.g., `https://www.ikea.com/us/en/search/?q=alex+desk`)
- Direct product page (article number is the 8-digit code at the end, often with `s` prefix for combinations):
  `https://www.ikea.com/<country>/<lang>/p/<product-slug>-<article_id>/`
- Category browse: `https://www.ikea.com/<country>/<lang>/cat/<category-slug>-<cat_id>/`

## Snapshot & DOM Strategy

- On `/search/?q=...`, scope snapshots to the central product grid (`#search-results` / `.plp-product-list__products`) to skip the sticky global header, inspiration carousels, and cookie banners.
- Each product card shows the IKEA family name (e.g., `ALEX`, `KALLAX`, `BILLY`), short descriptor + primary dimensions, price, star rating, and color/finish swatch thumbnails. Results paginate via a `"Show more"` button at the bottom of the grid.
- On `/p/<slug>-<article_id>/`, IKEA hides technical specifications inside **slide-over drawers** rather than inline text:
  - Click **`Product details`** to open the materials, care instructions, designer, and `"Good to know"` assembly/wall-anchoring notes.
  - Click **`Measurements`** to open exact width, depth, height, max load, and **`Packaging`** box count/dimensions/weight (critical for transport and elevator fit).
  - Click **`Reviews`** to view rating breakdown (Ease of assembly, Value for money, Product quality, Appearance).
  Capture a snapshot of the active drawer (`[role="dialog"]`), then close it before opening the next drawer.

## Working Style & Gotchas

- **Anti-bot / Akamai blocks (HTTP 403)**: IKEA serves strict bot protection on automated requests; if an access-denied or human verification page appears, stop immediately and hand off to the user—never attempt to solve or circumvent verification.
- **Country / currency mismatch**: Navigating to bare `https://www.ikea.com/` redirects based on IP or shows a country selector. Explicitly navigate to the user's `/<country>/<lang>/` path so prices, tax inclusion (US prices exclude sales tax; EU/UK/JP include VAT/tax), and stock match reality.
- **Combination (`s`-prefixed) vs single-article SKUs**: Many desks, sofas, and shelving units are multi-box combinations (e.g., tabletop + legs + drawer unit). Check the `Included products` list inside `Product details` so the user knows which individual parts and article numbers make up the price.
- **Store stock & delivery availability**: Stock varies sharply by local store. Check the `"How to get it"` section on the product page (`Delivery` vs `In store`), and note which store is selected in the top-left store picker before reporting `"In stock"`.
- **IKEA Family member pricing**: Blue `"IKEA Family price"` tags require free IKEA Family membership; always report both the regular price and any member-only discount clearly.

## Useful Filters & Shortcuts

- On `/search/` and `/cat/`, use the horizontal filter pill bar directly above the grid:
  - `Sort`: `Best match`, `Price: low to high`, `Price: high to low`, `Customer rating`, `Newest`
  - `Size` (width/depth/height ranges — huge time-saver for furniture fit)
  - `Color`, `Price`, `Material`, `Category`, and `Available for delivery` / `In stock at <store>`
- Search directly by an **8-digit IKEA article number** (with or without dots, e.g., `00473546`) in `/search/?q=` to jump straight to an exact finish/variant.
