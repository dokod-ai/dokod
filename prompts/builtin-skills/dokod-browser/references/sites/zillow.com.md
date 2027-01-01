---
site: "zillow.com"
name: "Zillow"
summary: "Buy/rent/sold URLs, listing facts & price-history reading, HOA/tax checks, and bot-wall handoff"
match:
  - "zillow.com"
verified_at: "2026-12-25"
---

# Zillow

## Canonical URLs

- Homes for sale by city/neighborhood/ZIP:
  `https://www.zillow.com/homes/<City,-ST>_rb/` (e.g., `https://www.zillow.com/homes/San-Francisco,-CA_rb/`) or `https://www.zillow.com/<city-st>/`
- Rentals: `https://www.zillow.com/<city-st>/rentals/`
- Recently sold comps: `https://www.zillow.com/<city-st>/sold/`
- Direct property detail page (`zpid` = Zillow Property ID):
  `https://www.zillow.com/homedetails/<address-slug>/<zpid>_zpid/`
- Pagination on listing grids: append `<page>_p/` (e.g., `/san-francisco-ca/2_p/`)

## Snapshot & DOM Strategy

- On map+list search pages, the left half is an interactive map canvas and the right half (`#grid-search-results` / `ul.photo-cards`) is the scrollable listing grid. Always scope snapshots to `#grid-search-results` rather than the full viewport.
- **Scroll the listing pane**: Listings in `#grid-search-results` lazy-render cards as you scroll the right-hand container (40 listings per page across numbered pagination controls at the bottom).
- Clicking a property card opens a **full-page modal overlay** over the map—capture the modal dialog container (`[role="dialog"]` or `#ds-container`), or navigate directly to the listing's `/homedetails/.../<zpid>_zpid/` URL for a cleaner standalone DOM.
- On a property detail page, read key sections in order:
  1. Top summary: price, beds, baths, sqft, listing status (`For sale`, `Pending`, `Contingent`, `Off market`), and `Days on Zillow`.
  2. `Facts & features`: HOA fee, property type, year built, heating/cooling, parking, lot size, and price per sqft.
  3. `Price and tax history`: previous sales, price cuts, and annual property tax assessments.
  4. `Monthly cost` breakdown (click to expand): principal & interest, property taxes, homeowners insurance, and HOA fees.

## Working Style & Gotchas

- **PerimeterX / "Press & Hold" verification (HTTP 403)**: Zillow enforces strict anti-bot verification on datacenter IPs and automated browsers. Stop immediately whenever a verification or access-denied page appears and hand off to the user; never attempt to solve or circumvent the challenge.
- **Listing status traps**: Search results sometimes include `Pending`, `Under Contract`, `Auction`, `Foreclosure`, or `New Construction` (base price before lot/upgrade premiums). Always report the exact status badge alongside the asking price.
- **HOA fees & monthly carrying cost**: Condos and townhomes frequently carry high monthly HOA dues ($400–$1,500+/mo) that materially change affordability; always inspect `Facts & features` or `Monthly cost` and report HOA fees alongside list price.
- **Zestimate vs market value**: `Zestimate` and `Rent Zestimate` are automated estimates, not appraisals. Distinguish clearly between official MLS asking/sold prices and Zestimates.
- **No lead-form submissions**: Never click `Request a tour` or `Contact agent` forms—doing so shares user contact details with third-party premier agents.

## Useful Filters & Shortcuts

Use the top filter bar directly above the map/list (avoid hand-encoding Zillow's large `searchQueryState=` JSON parameter):

- Listing mode: `For Sale`, `For Rent`, `Sold`
- `Price` min/max, `Beds & Baths`, `Home Type` (`Houses`, `Townhomes`, `Multi-family`, `Condos/Co-ops`, `Lots/Land`)
- Inside `More`: `Max HOA`, `Square Feet`, `Lot Size`, `Year Built`, `Days on Zillow`, `Keywords` (e.g., `"garage"`, `"ADU"`, `"in-unit laundry"`), and `Hide pending & contingent`
- Sort dropdown at top-right of the listing pane: `Homes for You`, `Price (High to Low)`, `Price (Low to High)`, `Newest`, `Bedrooms`, `Bathrooms`, `Square Feet`, `Lot Size`.
