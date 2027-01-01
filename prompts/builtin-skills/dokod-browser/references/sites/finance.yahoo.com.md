---
site: "finance.yahoo.com"
name: "Yahoo Finance"
summary: "Ticker quote/history/lookup URLs, quote-header price checks, tab navigation, and timestamp accuracy"
match:
  - "finance.yahoo.com"
verified_at: "2026-12-25"
---

# Yahoo Finance

## Canonical URLs

Use canonical ticker symbols (US stocks: `AAPL`, `MSFT`; indices: `^GSPC`, `^IXIC`, `^DJI`; ETFs: `SPY`, `QQQ`; crypto: `BTC-USD`; non-US exchanges carry suffixes such as `0700.HK`, `7203.T`, `ASML.AS`):

- Quote summary (main hub for a ticker): `https://finance.yahoo.com/quote/<TICKER>/`
- Historical daily/weekly/monthly prices: `https://finance.yahoo.com/quote/<TICKER>/history/`
- Ticker lookup / symbol disambiguation: `https://finance.yahoo.com/lookup/?s=<encoded_query>`
- Market overview (indices, gainers, losers, trending): `https://finance.yahoo.com/markets/`
- Sector & stock screeners: `https://finance.yahoo.com/research-hub/screener/`

## Snapshot & DOM Strategy

- Yahoo Finance pages include heavy live-updating tickers, ad rails, and video players. Scope snapshots to `main` (specifically the quote header and active tab body) to skip the top scrolling market ribbon and right-hand news/watchlist widgets.
- On `/quote/<TICKER>/`, read the **quote header** first:
  - Regular market price, absolute/percentage change, and timestamp (`At close: ...` or `As of ...`).
  - Secondary **Pre-Market** or **After-Hours** price line immediately next to or below the regular price when extended trading is active.
  - Currency label (`Currency in USD`, `Currency in HKD`, `Currency in JPY`) right above the price—critical for ADRs and non-US equities.
- Below the chart, the summary table lists `Previous Close`, `Open`, `Day's Range`, `52 Week Range`, `Volume`, `Market Cap`, `PE Ratio (TTM)`, `EPS (TTM)`, `Earnings Date`, and `Forward Dividend & Yield`.
- Use the left-hand ticker navigation rail (`Summary`, `News`, `Chart`, `Statistics`, `Historical Data`, `Profile`, `Financials`, `Analysis`, `Options`, `Holders`) to switch sub-views reliably rather than guessing deep sub-URLs that occasionally change across frontend releases.

## Working Style & Gotchas

- **EU/UK privacy consent wall**: Visits from Europe often redirect to `consent.yahoo.com` ("Before you continue to Yahoo"); scroll/click `Accept all` or `Reject all` to proceed.
- **Sub-route URL drift**: Some deep ticker sub-paths (e.g., `/financials/` vs clicking `Financials` from `/quote/<TICKER>/`) can return 404 or redirect depending on locale/rollout. Start at `/quote/<TICKER>/` and navigate via the left ticker menu tabs when needed.
- **Delayed quotes & market session state**: Non-US exchanges and certain indices can be delayed 15–20 minutes. Always note the exact timestamp and whether the quoted figure is Regular Market Close, Intraday, Pre-Market, or After-Hours.
- **Yahoo Finance Plus paywall**: Features marked with a purple lock/badge (`Gold`/`Silver` research reports, advanced fair-value bands, some historical downloads) require a paid subscription; read only publicly visible data and never attempt to circumvent paywalls.
- **Verification / rate limits**: If a verification screen or HTTP 429 appears, stop and hand off to the user.

## Useful Filters & Shortcuts

- On `/quote/<TICKER>/history/`:
  - Adjust the **Time Period** dropdown (`1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`, `5Y`, `Max`, or custom start/end dates).
  - Switch `Show` between `Historical Prices`, `Dividends Only`, `Stock Splits`, and `Capital Gains`.
  - Switch `Frequency` between `Daily`, `Weekly`, and `Monthly`.
- On `/lookup/?s=<query>`, switch vertical tabs (`All`, `Stocks`, `Mutual Funds`, `ETFs`, `Indices`, `Futures`, `Currencies`, `Cryptocurrencies`) to verify the exact ticker symbol and exchange before opening `/quote/<TICKER>/`.
- On the `Financials` tab, toggle `Annual` vs `Quarterly` and switch between `Income Statement`, `Balance Sheet`, and `Cash Flow` (note the unit note: `"All numbers in thousands"`).
