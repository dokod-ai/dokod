---
site: "imdb.com"
name: "IMDb"
summary: "Search, /title/tt, /name/nm & Top 250 URLs, clean cast/rating extraction, and WAF handoff"
match:
  - "imdb.com"
verified_at: "2026-12-25"
---

# IMDb

## Canonical URLs

IMDb entities have permanent alphanumeric IDs (`tt<digits>` for titles, `nm<digits>` for people):

- Global search: `https://www.imdb.com/find/?q=<encoded_query>`
  - Titles only: `https://www.imdb.com/find/?q=<encoded_query>&s=tt`
  - People only: `https://www.imdb.com/find/?q=<encoded_query>&s=nm`
- Movie / TV series page: `https://www.imdb.com/title/tt<id>/`
  - Full cast & crew: `https://www.imdb.com/title/tt<id>/fullcredits/`
  - User reviews: `https://www.imdb.com/title/tt<id>/reviews/`
  - Episode guide (for TV series): `https://www.imdb.com/title/tt<id>/episodes/?season=1`
  - Parental guide / release info: `/parentalguide/`, `/releaseinfo/`
- Person / filmography page: `https://www.imdb.com/name/nm<id>/`
- Curated charts:
  - Top 250 Movies: `https://www.imdb.com/chart/top/`
  - Top 250 TV Shows: `https://www.imdb.com/chart/toptv/`
  - Most Popular Movies: `https://www.imdb.com/chart/moviemeter/`
  - US Box Office: `https://www.imdb.com/chart/boxoffice/`

## Snapshot & DOM Strategy

- Scope snapshots on `/title/tt<id>/` to `main` (specifically the hero block and target `section[data-testid]` blocks) to skip the massive video trailer carousels, "More like this" grids, and bottom editorial widgets.
- Key high-signal sections on a title page:
  - **Hero metadata**: canonical title, release year (or series span like `2008–2013`), content rating, runtime, genre chips, IMDb rating (`/10`) + total vote count, Metascore, plot summary, director/creator, and top writers.
  - **`Top cast`** (`[data-testid="title-cast"]`): lead actors and character names; open `/fullcredits/` only if a complete crew or episode-by-episode cast list is needed.
  - **`Details` & `Box Office`** (`[data-testid="Details"]`, `[data-testid="BoxOffice"]`): release date, country of origin, official languages, budget, and worldwide gross.
- On `/chart/top/` and `/find/`, target the main `ul.ipc-metadata-list` list items (`li.ipc-metadata-list-summary-item`) for compact rank, title, year, runtime, and rating extraction.

## Working Style & Gotchas

- **AWS WAF / JS verification (HTTP 202 / challenge)**: IMDb serves an AWS WAF browser check to non-browser or automated clients. Wait briefly for a real browser session to pass the automatic JS check; if an interactive puzzle or block screen appears, stop immediately and hand off to the user—never attempt to solve or circumvent verification.
- **Same-title collisions**: Many movies and TV shows share identical titles across decades (e.g., `Dune`, `The Office`, `Avatar`). Always verify the **release year**, **type** (`TV Series`, `TV Mini Series`, `Video Game`, `Short`), and `tt<id>` before opening or quoting a title.
- **TV series vs individual episode ratings**: On a series page, the hero rating is the overall series score. Open `/episodes/?season=<N>` to inspect per-episode ratings and air dates.
- **Localized titles & IMDbPro**: IMDb may localize titles by IP while showing `"Original title: ..."` below—cite both when helpful. Skip `IMDbPro`-locked links unless the user is signed in.

## Useful Filters & Shortcuts

- Advanced Title Search for multi-criteria filtering:
  `https://www.imdb.com/search/title/?title_type=feature&genres=sci-fi&release_date=2020-01-01,2026-12-31&user_rating=7.5,&sort=num_votes,desc`
  - Useful parameters: `title_type=` (`feature`, `tv_series`, `tv_miniseries`), `genres=`, `release_date=YYYY-MM-DD,YYYY-MM-DD`, `user_rating=min,max`, `num_votes=10000,`, `sort=` (`user_rating,desc`, `num_votes,desc`, `release_date,desc`).
- On `/title/tt<id>/reviews/`, toggle `Hide Spoilers` and sort by `Helpfulness`, `Review date`, or `Rating` (and filter by specific star ratings `1`–`10`) to sample balanced audience sentiment.
