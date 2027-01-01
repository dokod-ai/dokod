---
site: "amazon.com"
name: "Amazon"
summary: "Regional /s & /dp/ASIN URLs, Buy Box seller/coupon checks, review filtering, and bot-wall handoff"
match:
  - "amazon.com"
  - "amazon.co.jp"
  - "amazon.co.uk"
  - "amazon.de"
verified_at: "2026-12-25"
---

# Amazon

## Canonical URLs

Use the matching regional host (`amazon.com`, `amazon.co.jp`, `amazon.co.uk`, `amazon.de`) for local inventory, voltage/plug specs, and currency:

- Keyword search: `https://www.amazon.com/s?k=<encoded_query>`
- Paginated search: `https://www.amazon.com/s?k=<encoded_query>&page=2`
- Sort search results (`s=`):
  - Price low to high: `&s=price-asc-rank`
  - Price high to low: `&s=price-desc-rank`
  - Average customer review: `&s=review-rank`
  - Newest arrivals: `&s=date-desc-rank`
- Direct product page by ASIN (strip long referral/tracking paths): `https://www.amazon.com/dp/<ASIN>`
- Product reviews page (requires sign-in in many sessions): `https://www.amazon.com/product-reviews/<ASIN>/ref=cm_cr_arp_d_viewopt_srt?sortBy=recent`
- Regional language override (helpful on `amazon.co.jp` or `amazon.de`): append `&language=en_US`

## Snapshot & DOM Strategy

- On `/s?k=...`, scope snapshots to `[data-component-type="s-search-results"]` (`.s-main-slot`) to skip the massive mega-menu navigation and left-rail promotional banners.
- Within `.s-main-slot`, product cards have `data-component-type="s-search-result"` and carry a `data-asin` attribute. Explicitly identify and skip cards displaying the `Sponsored` label when compiling organic rankings.
- On `/dp/<ASIN>`, inspect four distinct regions instead of snapshotting the entire multi-carousel page:
  1. `#centerCol` (`#productTitle`, `#acrPopover` rating, `#corePrice_feature_div` price, clippable coupon checkbox, and `#feature-bullets`).
  2. `#desktop_buybox` / `#buybox` (exact price, shipping cost, delivery window, `Ships from`, and `Sold by`).
  3. `#productDetails_techSpec_section_1` / `#detailBullets_feature_div` (model number, dimensions, weight, ASIN, release date).
  4. `#cm-cr-dp-review-list` (top reviews visible on the product page without hitting the login-gated full reviews route).
- Skip `"Products related to this item"` and `"Sponsored products"` carousels—they dominate DOM size and repeat unrelated SKUs.

## Working Style & Gotchas

- **Verification / "Type the characters you see" CAPTCHA**: Automated sessions or rapid product fetches can trigger Amazon's robot-check page. Stop immediately and hand off to the user; never attempt to solve or circumvent verification.
- **Delivery location affects stock & price**: Check `#glow-ingress-line2` ("Deliver to ...") in the top-left header. Datacenter IPs default to unexpected countries or ZIP codes, hiding Prime items or adding international import deposits.
- **Variant (`twister`) price drift**: A single `/dp/<ASIN>` family can hold multiple colors/sizes with wildly different prices, sellers, and specs. Always verify which variant pill is actively selected before quoting a price or spec.
- **Third-party sellers, Subscribe & Save, and coupons**: Distinguish `"One-time purchase"` from `"Subscribe & Save"` (which defaults to discounted recurring prices on consumables), check `"Ships from / Sold by"` in the Buy Box, and note whether an unchecked coupon box is required to reach the quoted price.
- **Cart & checkout safety**: Never click `Add to Cart`, `Buy Now`, or `1-Click` unless explicitly instructed and confirmed by the user.

## Useful Filters & Shortcuts

- Left sidebar filters on `/s`: `Prime` eligibility, `Customer Reviews` (`4 Stars & Up`), `Brand`, `Condition` (`New` vs `Renewed`/`Used`), and `Price` range (`&low-price=50&high-price=150`).
- Read the `Customers say` AI review summary on `/dp/<ASIN>` together with `1-star` / `3-star` reviews to surface recurring defects (sizing, durability, compatibility).
- Prefer the clean canonical `https://www.amazon.<tld>/dp/<ASIN>` link when returning product citations.
