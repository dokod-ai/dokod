---
site: "google.com/travel/flights"
name: "Google Flights"
summary: "Natural-language flight URLs, date-grid/price-graph reading, and baggage/stops filter accuracy"
match:
  - "google.com/travel/flights"
  - "flights.google.com"
verified_at: "2026-12-25"
---

# Google Flights

## Canonical URLs

- Flights home: `https://www.google.com/travel/flights?hl=en&curr=USD` (set `curr=` to `USD`, `EUR`, `JPY`, `CNY`, etc. for consistent pricing)
- Natural-language route & date search (most reliable direct entry without constructing opaque protobuf `tfs=` tokens):
  - Round trip: `https://www.google.com/travel/flights?q=Flights+to+NRT+from+SFO+on+2027-01-10+through+2027-01-18&curr=USD&hl=en`
  - One way: `https://www.google.com/travel/flights?q=Flights+to+LHR+from+JFK+on+2027-02-15+one+way&curr=USD&hl=en`
  - Nonstop hint: append `+nonstop` inside `q=`
- Flexible destination discovery: `https://www.google.com/travel/explore?hl=en&curr=USD`

## Snapshot & DOM Strategy

- Scope snapshots to `main` (`[role="main"]`) to exclude the left Google Travel navigation rail and footer disclaimers.
- Results split into two sections: **`Best departing flights`** (ranked by price + convenience) and **`Other departing flights`** (often collapsed behind `"View more flights"`). Read both headings and check if cheaper itineraries sit in `Other departing flights`.
- Each flight row summarizes departure/arrival times, total duration, airline(s), stops, layover airport, emissions, and total price. Click the row's expand chevron (`Expand` button) to inspect exact flight numbers, aircraft type, overnight layover warnings, airport change alerts, and legroom/baggage notes.
- For round trips, Google Flights shows **outbound** legs first; clicking an outbound row transitions the view to **Returning flights** while keeping the displayed price as the combined round-trip total.
- To compare prices across adjacent days, open `Date grid` or `Price graph` above the result list and inspect the grid cells before changing dates manually.

## Working Style & Gotchas

- **Never hand-craft `tfs=` parameters**: The encoded `tfs=` query string is an internal binary-encoded state blob that breaks if edited manually. Use `?q=...` or interact with the origin, destination, date picker, trip-type, cabin, and passenger controls on the page.
- **Autocomplete confirmation**: When typing airport codes or city names into `Where from?` / `Where to?`, always select an option from the dropdown list—raw typed text is discarded if the input blurs without picking a suggestion.
- **Basic Economy & carry-on traps**: The lowest displayed fare is often Basic Economy excluding a carry-on bag or seat selection. Set the **`Bags`** filter (e.g., `1 carry-on bag`) in the filter bar so prices reflect comparable fares, and verify baggage rules on the final booking summary step.
- **Separate tickets & overnight/airport changes**: Watch for red or amber warning badges (`Self-transfer`, `Different airport`, `Overnight layover`, `+1` arrival day) inside the flight row before recommending an itinerary.
- **Currency & taxes**: Prices include taxes and mandatory fees for the selected currency (`curr=`), but booking redirects to airlines/OTAs where live fares can change. Never proceed to checkout without user confirmation.
- **Consent / verification**: Dismiss `consent.google.com` if shown; hand off any CAPTCHA to the user.

## Useful Filters & Shortcuts

Filter pills sit in a horizontal bar directly above the flight list:

- `Stops`: `Nonstop only`, `1 stop or fewer`, `2 stops or fewer`
- `Airlines`: toggle specific carriers or alliances (`Star Alliance`, `Oneworld`, `SkyTeam`)
- `Bags`: add carry-on bags to price-compare Basic Economy accurately
- `Price`, `Times` (outbound/return departure & arrival sliders), `Connecting airports`, and `Duration`
- Sort dropdown (top-right of results): `Best`, `Price`, `Departure time`, `Arrival time`, `Duration`, `Emissions`.
- Toggle `Track prices` only if the user explicitly asks to enable email alerts on their signed-in account.
