---
site: "booking.com"
name: "Booking.com"
summary: "Date/guest search URLs, property card extraction, tax/currency verification, and popup dismissal"
match:
  - "booking.com"
verified_at: "2026-12-25"
---

# Booking.com

## Canonical URLs

Build parameterized hotel search URLs directly to avoid wrestling with date-picker popovers:

- Destination search with dates and guests:
  `https://www.booking.com/searchresults.html?ss=<encoded_destination>&checkin=YYYY-MM-DD&checkout=YYYY-MM-DD&group_adults=2&no_rooms=1&group_children=0&selected_currency=USD`
- Explicit language override: add `&lang=en-us` (or `zh-cn`, `ja`)
- Sort parameter (`order=`):
  - Price lowest first: `&order=price`
  - Review score & price: `&order=review_score_and_price`
  - Highest review score: `&order=bayesian_review_score`
  - Distance from city center: `&order=distance_from_search`
- Direct property page (can append `?checkin=YYYY-MM-DD&checkout=YYYY-MM-DD&group_adults=2&no_rooms=1&selected_currency=USD` to load live room prices):
  `https://www.booking.com/hotel/<country_code>/<property-slug>.html`

## Snapshot & DOM Strategy

- Scope snapshots on search pages to the main property list (`[data-testid="property-card"]` containers inside the right results column) rather than capturing the full page, which contains dozens of nested checkbox filter groups in the left sidebar.
- Each `[data-testid="property-card"]` contains property title, star/review score, distance from center, room/bed snippet, cancellation badge (`Free cancellation`), and displayed stay total plus the tax/charges sub-line right beneath the price.
- Results paginate via a `"Load more results"` button at the bottom of the list—click it intentionally rather than scrolling endlessly.
- On a property detail page, jump directly to the room availability table (`#hprt-table` or `Availability` tab) to compare exact room types, occupancy, breakfast inclusion, cancellation deadlines, and total price per option.

## Working Style & Gotchas

- **Genius sign-in & cookie overlays**: Almost every unauthenticated session triggers a `"Sign in, save money"` modal and cookie consent banner. Dismiss the Genius modal via its close (`×`) button when browsing; if an AWS WAF / human verification screen appears, stop and hand off to the user—never attempt to solve or circumvent verification.
- **Taxes & mandatory property fees**: Booking.com displays prices **excluding taxes and charges** in many jurisdictions (especially US/Canada), showing a grey sub-line like `"+$84 taxes and charges"` directly underneath the headline price. Always read both lines and report the full stay total (and clarify whether it is for the full stay or per night).
- **Currency & Genius discount mismatch**: Prices change if the user is logged into a Genius Tier 1–3 account or switches currency (`selected_currency=`). State the active currency and whether prices reflect logged-out public rates.
- **Urgency copy**: Ignore marketing scarcity badges (`"Only 1 room left"`, `"Booked 12 times today"`) when evaluating options; focus on cancellation terms, review count, and total cost.
- **No accidental reservations**: Stop before entering guest personal data or payment details unless explicitly instructed and confirmed by the user.

## Useful Filters & Shortcuts

- High-signal checkboxes in the left filter sidebar (apply after dates and guest count are locked):
  - `Free cancellation` / `No prepayment`
  - `Property rating` (`4 stars`, `5 stars`) and `Review score` (`8+ Very Good`, `9+ Superb`)
  - `Breakfast included`
  - `Neighborhood` / `Distance from center`
  - `Property type` (`Hotels`, `Apartments`, `Hostels`)
- On property pages, use the `Guest reviews` drawer to filter reviews by traveler type (`Solo`, `Couples`, `Families`) and sort by `Newest first` to catch recent renovation or cleanliness issues.
