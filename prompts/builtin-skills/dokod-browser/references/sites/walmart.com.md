---
site: "walmart.com"
name: "Walmart"
summary: "Search & /ip/ item URLs, store-ZIP availability, 1P vs 3P seller checks, and bot-wall handoff"
match:
  - "walmart.com"
verified_at: "2026-12-25"
---

# Walmart

## Canonical URLs

- Product search: `https://www.walmart.com/search?q=<encoded_query>`
- Paginated & sorted search:
  - Price low to high: `https://www.walmart.com/search?q=<encoded_query>&sort=price_low`
  - Price high to low: `https://www.walmart.com/search?q=<encoded_query>&sort=price_high`
  - Best seller: `https://www.walmart.com/search?q=<encoded_query>&sort=best_seller`
  - Top rated: `https://www.walmart.com/search?q=<encoded_query>&sort=rating_high`
  - Next page: `&page=2`
- Direct product page: `https://www.walmart.com/ip/<item_id>` (or `https://www.walmart.com/ip/<slug>/<item_id>`)
- Department / browse hub: `https://www.walmart.com/cp/<category_id>`

## Snapshot & DOM Strategy

- On `/search`, scope snapshots to the main product grid (`section` inside `main` containing `[data-item-id]` product tiles) to exclude top category ribbons, rollback promo banners, and left filter accordions.
- Each product tile shows title, price (watch for `Now $X` vs struck-through `Was $Y` and unit price like `¢/oz`), rating + review count, fulfillment badges (`Pickup today`, `Delivery today`, `Shipping, arrives...`), and `Sponsored` tags.
- Skip cards labeled `Sponsored` when compiling organic results.
- On `/ip/<item_id>`, inspect:
  1. Main header & buy box: title, active variant selector (size/color/pack count), current price, `Sold and shipped by` line, and fulfillment tabs (`Shipping`, `Pickup`, `Delivery`).
  2. `About this item` (click `View full item details` or `Specifications` tab to expand collapsed tables).
  3. `Customer reviews` summary & recent reviews (filter by star rating or keyword without loading every page).

## Working Style & Gotchas

- **PerimeterX / "Robot or human?" (`/blocked`) challenge**: Walmart enforces one of the strictest bot-detection walls on retail web traffic, frequently redirecting automated or datacenter sessions to `/blocked?...` ("Press & Hold"). Stop immediately when `/blocked` or any human-verification prompt appears and hand off to the user; never attempt to solve or circumvent the challenge.
- **Store / ZIP code drives stock & pricing**: In-store pickup, same-day delivery, and grocery prices vary dramatically by the selected store in the top-left bar (`How do you want your items?`). Note the active ZIP/store when quoting availability, or ask the user for their ZIP code if local pickup matters.
- **Walmart 1P vs Marketplace 3P sellers**: Walmart mixes first-party Walmart inventory with third-party Marketplace sellers (often with separate shipping fees and different return windows). Always check `"Sold and shipped by Walmart.com"` vs a third-party seller name, and check the `"Pro Seller"` / return policy note.
- **Walmart+ & shipping minimums**: Free shipping on non-Walmart+ accounts typically requires an order minimum (commonly $35) on Walmart-shipped items; include shipping fees when comparing total cost.
- **No cart/checkout mutations**: Never click `Add to cart` or proceed to checkout without explicit user confirmation.

## Useful Filters & Shortcuts

- Common query params on `/search`:
  - Price range: `&min_price=20&max_price=100`
  - Fulfillment speed (`facet=` via UI filter chips): `Pickup today`, `Delivery today`, `Shipping`, `In-store`
  - Retailer filter: apply `Retailer -> Walmart` in the left sidebar to hide third-party Marketplace listings when looking for direct Walmart pricing and easy store returns.
- Check the `Compare similar items` table near the middle of `/ip/<item_id>` pages for quick side-by-side specs across Walmart's closest alternatives.
- On grocery or household items, compare the **unit price** (`$/oz`, `$/count`) shown in smaller grey text beneath the headline price rather than pack price alone.
