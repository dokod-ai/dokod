---
site: "yelp.com"
name: "Yelp"
summary: "Business search URLs, sponsored-slot skipping, review sorting/search, and WAF handoff"
match:
  - "yelp.com"
verified_at: "2026-12-25"
---

# Yelp

## Canonical URLs

- Business search by keyword and location:
  `https://www.yelp.com/search?find_desc=<encoded_query>&find_loc=<encoded_city_or_zip>`
- Search sorted explicitly (`sortby=`):
  - Recommended (default): `&sortby=recommended`
  - Highest Rated: `&sortby=rating`
  - Most Reviewed: `&sortby=review_count`
- Direct business page: `https://www.yelp.com/biz/<business-slug>` (e.g., `https://www.yelp.com/biz/tartine-bakery-san-francisco`)
- Business photo gallery / menu:
  `https://www.yelp.com/biz_photos/<business-slug>` and `https://www.yelp.com/menu/<business-slug>`

## Snapshot & DOM Strategy

- On `/search`, scope snapshots to `main` (specifically the central organic results column) to exclude the interactive right-hand map, filter sidebar, and footer links.
- Yelp places **`Sponsored Results`** at the top (and sometimes bottom) of every search page; skip cards marked `Sponsored` and start reading under **`All Results`** (numbered `1.`, `2.`, `3.`).
- Search pagination uses explicit `&start=10`, `&start=20` offsets (10 organic results per page).
- On `/biz/<slug>`, read the page in three targeted zones:
  1. **Header & right sticky card**: business name, star rating, review count, price tier (`$`–`$$$$`), claimed badge, address, phone, and official website link.
  2. **Location & Hours + Amenities (`Amenities and More`)**: full 7-day hours, takeout/delivery, reservations, parking, and outdoor seating (click `N More Attributes` if truncated).
  3. **Recommended Reviews**: sort dropdown (`Yelp Sort`, `Newest First`, `Highest Rated`, `Lowest Rated`) and review text blocks.

## Working Style & Gotchas

- **DataDome / anti-bot verification (HTTP 403)**: Yelp aggressively blocks datacenter/cloud IPs with a CAPTCHA or `"You have been blocked"` screen. Stop immediately if a verification or block page appears and hand off to the user; never attempt to solve or circumvent the challenge.
- **Not currently recommended reviews**: Yelp hides a subset of reviews at the bottom under `"other reviews that are not currently recommended"`; report the official displayed rating and review count without manually recalculating averages.
- **Unclaimed or outdated hours**: Check whether the business shows `"Hours updated N weeks/months ago"` or `"Yelpers report this location has closed"` banners, and cross-check the business's official website when exact holiday or late-night hours matter.
- **Sponsored "Request a Quote" modals**: For home services (plumbers, movers, contractors), Yelp pushes quote-request popups and partner lead forms; dismiss them when only researching ratings and contact info, and never submit contact forms without explicit user instruction.
- **Regional coverage**: Yelp is strongest in the US and Canada; for Europe or Asia venues, verify against Google Maps or local platforms rather than relying on sparse Yelp entries.

## Useful Filters & Shortcuts

- Common query params on `/search`:
  - Price tiers (`attrs=RestaurantsPriceRange2.1` through `.4`, or click `$` / `$$` / `$$$` / `$$$$` filter buttons)
  - Open now (`open_now=<unix_minute>` via the `Open Now` filter chip)
  - Neighborhood, `Offers Delivery`, `Offers Takeout`, `Good for Groups`, `Accepts Reservations`
- On `/biz/<slug>`, use the **"Search within reviews"** input directly above the review list to check dishes, wait times, parking, or dietary options (`"gluten free"`, `"omakase"`, `"patio"`) instead of paginating through hundreds of reviews.
- Sort reviews by **`Newest First`** to spot recent quality drops, menu price hikes, or management changes that overall historical star averages mask.
