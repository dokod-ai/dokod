---
site: "expedia.com"
name: "Expedia"
summary: "Hotel/flight search URLs, Member Price vs public rate checks, fee totals, and bot-wall handoff"
match:
  - "expedia.com"
verified_at: "2026-12-25"
---

# Expedia

## Canonical URLs

- Hotel search with destination, dates, and rooms:
  `https://www.expedia.com/Hotel-Search?destination=<encoded_city>&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&adults=2&rooms=1`
- Flight search:
  - One way: `https://www.expedia.com/Flights-Search?trip=oneway&leg1=from:<ORIG>,to:<DEST>,departure:YYYY-MM-DDTANYT&passengers=adults:1&mode=search`
  - Round trip: `https://www.expedia.com/Flights-Search?trip=roundtrip&leg1=from:<ORIG>,to:<DEST>,departure:YYYY-MM-DDTANYT&leg2=from:<DEST>,to:<ORIG>,departure:YYYY-MM-DDTANYT&passengers=adults:1&mode=search`
- Vacation packages / cars / activities entry points:
  `https://www.expedia.com/Vacation-Packages`, `https://www.expedia.com/Cars`, `https://www.expedia.com/Activities`

## Snapshot & DOM Strategy

- Expedia search pages load results asynchronously behind skeleton shimmer cards. Wait until the results count header (e.g., `"248 properties"`) and real price numbers render before capturing a snapshot.
- Scope snapshots to the central results list (`[data-stid="property-listing-results"]` for hotels or `[data-test-id="listings"]` for flights) to skip the heavy top search widget, left filter tree, and right-side ad slots.
- On hotel cards, read both the **nightly rate** and the **total including taxes & fees** line right underneath it, plus refundability (`Fully refundable`) and `Reserve now, pay later` tags.
- Clicking a hotel card typically opens the property page in a **new tab**—check active tabs after clicking so you read the newly opened property page rather than the old search list.
- On a hotel detail page, scroll directly to the `Choose your room` section to compare room categories, bed types, cancellation deadlines, and resort/destination fees paid at the property.

## Working Style & Gotchas

- **Strict anti-bot & rate limiting (HTTP 429 / verification challenges)**: Expedia aggressively rate-limits automated or datacenter traffic and frequently shows a human verification interstitial ("Please verify you are a human"). If blocked or challenged, stop immediately and hand off to the user; never attempt to solve or circumvent verification.
- **Member Price vs public rate**: Cards labeled `Member Price available` require a signed-in One Key account. Report clearly whether quoted totals are public rates or signed-in member prices.
- **Resort / property fees collected at check-in**: Even when Expedia displays `"total includes taxes & fees"`, check the room's `Price details` breakdown for `"Collected at property"` resort/city fees so the user sees the true out-of-pocket total.
- **Fare class upsells on flights**: Clicking a flight opens a right-hand drawer comparing Basic Economy, Main Cabin, and Refundable tiers with carry-on and seat-selection differences—inspect that drawer rather than assuming the headline fare includes bags.
- **No checkout mutations**: Never enter traveler details or payment information unless explicitly instructed and confirmed by the user.

## Useful Filters & Shortcuts

- Sort dropdown above hotel results: `Recommended`, `Price: low to high`, `Price: high to low`, `Guest rating + our picks`, `Distance from downtown`.
- High-value hotel URL/sidebar filters:
  - `Fully refundable property`
  - `Breakfast included`
  - `Guest rating` (`8+ Very good`, `9+ Wonderful`)
  - `Neighborhood` and `Property type` (`Hotel`, `Aparthotel`, `Resort`)
  - `Total price` / nightly budget slider
- On flight results, filter by `Nonstop` / `1 stop`, `Airlines`, and `Departure/Arrival time` buckets in the left rail before expanding flight details.
