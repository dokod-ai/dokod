---
site: "ebay.com"
name: "eBay"
summary: "Search & Sold/Completed price-comp URLs, auction vs Buy It Now checks, and total landed cost"
match:
  - "ebay.com"
verified_at: "2026-12-25"
---

# eBay

## Canonical URLs

Construct filtered eBay search URLs directly to avoid clicking through multi-step filter menus:

- Standard search: `https://www.ebay.com/sch/i.html?_nkw=<encoded_query>`
- Sold & Completed listings (essential for real market price research):
  `https://www.ebay.com/sch/i.html?_nkw=<encoded_query>&LH_Sold=1&LH_Complete=1`
- Buy It Now only (excludes auctions): `https://www.ebay.com/sch/i.html?_nkw=<encoded_query>&LH_BIN=1`
- Auction only: `https://www.ebay.com/sch/i.html?_nkw=<encoded_query>&LH_Auction=1`
- Sort order (`_sop=`):
  - Best Match: `&_sop=12`
  - Price + Shipping: lowest first: `&_sop=15`
  - Price + Shipping: highest first: `&_sop=16`
  - Newly listed: `&_sop=10`
  - Ending soonest: `&_sop=1`
- Direct listing page: `https://www.ebay.com/itm/<item_id>`
- Pagination: `&_pgn=2`, `&_pgn=3`

## Snapshot & DOM Strategy

- On `/sch/i.html`, scope snapshots to `#srp-river-results` (specifically `ul.srp-results > li.s-item`) to omit the category header bar, left facet tree, and bottom ad carousels.
- Skip the first hidden/placeholder `"Shop on eBay"` item and any card tagged `Sponsored`.
- On each `li.s-item` card, read title, condition (`Brand New`, `Open box`, `Pre-Owned`, `For parts or not working`), price, shipping cost line (`+$14.99 shipping` or `Free shipping`), buying format (`Buy It Now` vs `N bids · 2h left`), and item location.
- On `/itm/<item_id>`, check three areas:
  1. Top summary block: exact price, shipping, estimated delivery, returns policy, condition, and seller feedback score + percentage.
  2. `Item specifics` (`#viTabs_0_is` or `.ux-layout-section-evo__item--table-view`): model number, MPN, serial/compatibility fields.
  3. Seller's full `Item description`: eBay renders custom seller HTML inside an **`<iframe>`** (`#desc_ifr`). Inspect that iframe (or its `src` link) whenever condition flaws, missing accessories, or bundle contents matter.

## Working Style & Gotchas

- **Multi-variation price bait (`$1.99 to $89.99`)**: Many listings bundle a $1.99 accessory alongside an $89.99 main product so they float to the top of lowest-price sorts. Open the listing or inspect the range—never quote the lower bound as the main item's price.
- **Total landed cost**: Always combine item price + shipping cost (and note import duties for international sellers); use `&_sop=15` (`Price + Shipping: lowest first`) when comparing deals.
- **Sold listings vs asking prices**: Active listings show what sellers *hope* to get; check `LH_Sold=1&LH_Complete=1` for actual realized transaction prices (note that green strikethrough prices mean `"Best Offer accepted"` for an undisclosed lower amount).
- **Bot / verification walls (HTTP 403 / "Checking your browser")**: Rapid search parameter cycling or datacenter IPs can trigger eBay's verification challenge. Stop immediately and hand off to the user; never attempt to solve or circumvent verification.
- **No bids or purchases**: Never click `Place bid`, `Make offer`, `Add to cart`, or `Buy It Now` without explicit user instruction and confirmation.

## Useful Filters & Shortcuts

- Condition filter (`LH_ItemCondition=`):
  - `1000` = New, `1500` = Open box, `2000`/`2500` = Refurbished, `3000` = Used, `7000` = For parts or not working
- Price range bounds: `&_udlo=50&_udhi=200`
- Free shipping only: `&LH_FS=1`
- Location filter: `&LH_PrefLoc=1` (US Only / domestic)
- Exclude accessories or broken items right in `_nkw=` using minus syntax: `thinkpad x1 -charger -case -parts -broken`
