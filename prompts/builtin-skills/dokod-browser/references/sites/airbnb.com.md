---
site: "airbnb.com"
name: "Airbnb"
summary: "Parameterized stay search URLs, listing detail breakdown, total-price toggle, and map/list sync"
match:
  - "airbnb.com"
verified_at: "2026-12-25"
---

# Airbnb

## Canonical URLs

Pass destination, dates, and guest counts directly in the URL path and query string:

- Homes search:
  `https://www.airbnb.com/s/<encoded_location>/homes?checkin=YYYY-MM-DD&checkout=YYYY-MM-DD&adults=2&children=0`
- Direct listing page (append dates & guests to calculate live total price):
  `https://www.airbnb.com/rooms/<listing_id>?check_in=YYYY-MM-DD&check_out=YYYY-MM-DD&adults=2`
- Experiences search: `https://www.airbnb.com/s/<encoded_location>/experiences`
- Currency & locale: Airbnb stores currency/language in session state; verify the active currency symbol in the footer or price cards before quoting.

## Snapshot & DOM Strategy

- On `/s/.../homes`, scope snapshots to the listing grid column (cards marked `[data-testid="card-container"]` or `[itemprop="itemListElement"]`) and skip the interactive map pane and top category icon ribbon unless map bounds filtering is specifically needed.
- Each listing card displays title/location, short subtitle, bed count, rating + review count, `Guest favorite` / `Superhost` badge, and nightly or total price.
- Airbnb paginates search results with numbered page controls at the bottom of the card grid (`1, 2, 3... Next`)—read visible cards per page rather than expecting infinite scroll.
- On `/rooms/<listing_id>`:
  - Focus on the main left column for sleeping arrangements, `Show all N amenities` modal, house rules, and cancellation policy.
  - Focus on the sticky right-hand booking widget (`Reserve` card) to verify the exact date range, guest count, and itemized price breakdown (nightly rate × nights, cleaning fee, Airbnb service fee, taxes, and total).
  - Click `Show more` on the host description and `Show all N reviews` when checking recent guest feedback on noise, Wi-Fi, or check-in issues.

## Working Style & Gotchas

- **All-in total price vs nightly base rate**: Cleaning fees, Airbnb service fees, and local occupancy taxes can add 20–40%+ to the headline nightly rate. Enable the **"Display total before taxes"** (or total price) toggle on search results and always verify the itemized breakdown in the listing's booking card before comparing options.
- **Exact address privacy**: Airbnb shows only an approximate neighborhood circle until a booking is confirmed. Do not invent an exact street address; cite the neighborhood description and transit notes provided by the host.
- **Translation & currency modals**: First visits may pop up an `"Translation on"` or cookie/privacy modal—dismiss via its close button. If a login wall or human verification challenge appears, stop and hand off to the user; never attempt to solve or circumvent verification.
- **Flexible date / Split stays**: If search dates are omitted or flexible, Airbnb may inject `"Split Stays"` (two separate homes for one trip). Verify each recommended listing covers the entire `checkin`–`checkout` span continuously.
- **Booking boundary**: Never click `Reserve` into checkout or submit payment/identity details without explicit user confirmation.

## Useful Filters & Shortcuts

- URL query filters supported on `/s/<location>/homes`:
  - Price bounds: `&price_min=100&price_max=300`
  - Room type: `&room_types[]=Entire%20home%2Fapt` (or `Private%20room`)
  - Minimum bedrooms / beds / bathrooms: `&min_bedrooms=2&min_beds=2&min_bathrooms=1`
  - Instant Book only: `&ib=true`
  - Superhost only: `&superhost=true`
- Inside the `Filters` modal on the page, filter for critical practical amenities (`Wifi`, `Dedicated workspace`, `Air conditioning`, `Washer`, `Kitchen`, `Self check-in`, `Free cancellation`).
- On `/rooms/<listing_id>`, use the search box inside the `Reviews` modal to search guest reviews directly for keywords like `"wifi"`, `"noise"`, `"subway"`, or `"stairs"`.
