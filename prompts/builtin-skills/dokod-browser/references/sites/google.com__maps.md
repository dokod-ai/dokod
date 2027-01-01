---
site: "google.com/maps"
name: "Google Maps"
summary: "Place/directions URLs, side-panel Overview/Reviews/Hours tabs, and scrollable feed extraction"
match:
  - "google.com/maps"
  - "maps.google.com"
verified_at: "2026-12-25"
---

# Google Maps

## Canonical URLs

Prefer clean URL entry points over dragging the canvas map:

- Search places by query + city/neighborhood: `https://www.google.com/maps/search/<encoded_query>` (e.g., `https://www.google.com/maps/search/specialty+coffee+Shibuya+Tokyo`)
- Search anchored to exact coordinates & zoom: `https://www.google.com/maps/search/<encoded_query>/@<lat>,<lng>,<zoom>z`
- Center map on coordinates: `https://www.google.com/maps/@<lat>,<lng>,<zoom>z`
- Point-to-point directions: `https://www.google.com/maps/dir/<encoded_origin>/<encoded_destination>`
- Append `&hl=en` (or `&hl=zh-CN`, `&hl=ja`) when you want consistent UI labels and address script.

## Snapshot & DOM Strategy

- The map canvas itself (`<canvas>`) is opaque to DOM snapshots. Always scope snapshots to the **left side panel** (`[role="main"]` for a single place, or `[role="feed"]` for a multi-place search results list).
- **Scrolling search results**: Window-level scrolling does nothing on Google Maps. Scroll the `[role="feed"]` container inside the left panel repeatedly until `"You've reached the end of the list."` appears or enough candidates are collected.
- **Place detail tabs**: Clicking a listing opens a place pane with horizontal tabs (`Overview`, `Menu`, `Reviews`, `About`).
  - Under `Overview`, click the hours dropdown row to expand the full 7-day opening hours table; the collapsed line only shows today's status.
  - Under `Reviews`, wait for the review list container to populate, optionally click `Sort` (`Most relevant`, `Newest`, `Highest rating`, `Lowest rating`), and click `More` on truncated long reviews before quoting.
  - Under `About`, read accessibility, payment methods, dining options, and amenities.
- **Directions pane**: After opening `/maps/dir/...`, switch travel mode tabs (`Driving`, `Transit`, `Walking`, `Cycling`) at the top of the left panel and read duration, distance, and departure/arrival times from the route cards.

## Working Style & Gotchas

- **EU consent redirect**: First visits from certain regions redirect to `consent.google.com`; click "Reject all" or "Accept all" to return to the map.
- **Sponsored listings**: Top 1–2 items in `[role="feed"]` may be labeled `Sponsored`; skip them unless explicitly relevant.
- **Zoom & viewport bias**: Search results shift drastically with the current map viewport. Always include the city, district, or `@lat,lng,14z` in the URL rather than searching bare `"ramen"` from a default IP location.
- **Opening hours & holidays**: Check for "Hours might differ" holiday banners and `"Temporarily closed"` / `"Permanently closed"` red badges near the title before recommending a venue.
- **Unusual traffic / verification**: If Google prompts a CAPTCHA or sign-in gate, stop and hand off to the user; never attempt to solve or circumvent verification.

## Useful Filters & Shortcuts

- Filter chips appear directly below the search bar in the left panel:
  - `Rating` (e.g., `4.0+`, `4.5+`)
  - `Hours` (`Open now`, `Open 24 hours`, or custom day/time)
  - `Price` (`$`, `$$`, `$$$`, `$$$$`)
  - `All filters` for cuisine, dine-in/takeout, or EV charging connectors
- Inside `Reviews`, use the **keyword pill chips** (e.g., `"parking"`, `"wait time"`, `"wifi"`) or the in-reviews search box to surface specific feedback fast instead of reading dozens of generic reviews.
- Check the `Share` button on a place card to grab a short canonical place URL when citing exact venues.
