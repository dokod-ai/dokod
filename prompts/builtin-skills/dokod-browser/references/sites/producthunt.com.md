---
site: "producthunt.com"
name: "Product Hunt"
summary: "Daily launch leaderboards, topic/search URLs, modal overlays, and verification-wall handling"
match:
  - "producthunt.com"
verified_at: "2026-12-25"
---

# Product Hunt

## Canonical URLs

- Today's launch leaderboard: `https://www.producthunt.com/`
- Historical daily/weekly/monthly leaderboards:
  - Specific date: `https://www.producthunt.com/leaderboard/daily/YYYY/M/D` (no leading zeros required on month/day, e.g., `/2026/12/25`)
  - Weekly / Monthly: `https://www.producthunt.com/leaderboard/weekly/YYYY/W` and `/leaderboard/monthly/YYYY/M`
- Search products & discussions: `https://www.producthunt.com/search?q=<encoded_query>`
- Category / topic directory: `https://www.producthunt.com/topics/<topic-slug>` (e.g., `artificial-intelligence`, `developer-tools`, `productivity`)
- Product detail page: `https://www.producthunt.com/products/<product-slug>`
- Specific launch post: `https://www.producthunt.com/posts/<post-slug>`

## Snapshot & DOM Strategy

- On the homepage and `/leaderboard/*` pages, scope snapshots to `main` so the top navigation bar, newsletter signup banner, and right-hand community/jobs sidebar are excluded.
- Each launch row displays rank, product name, one-line tagline, topic tags, comment count, and upvote count. Note that clicking a product row from the homepage often opens a **modal overlay** over the feed rather than performing a full page load—inspect the modal dialog container (`[role="dialog"]`) or navigate directly to the product's `/posts/<slug>` or `/products/<slug>` URL for cleaner reading.
- On a product launch page, check the maker's **first pinned comment** immediately below the gallery: makers usually explain pricing, tech stack, promo offers, and differences from competitors there.
- Reviews and comments lazy-load on scroll; click `Show more` / `Load more` buttons inside the comments section when sampling user feedback.

## Working Style & Gotchas

- **Anti-bot / Cloudflare verification**: Product Hunt sits behind strict bot protection and frequently serves a verification challenge or HTTP 403 to cloud/headless sessions. If a human-verification challenge appears, stop immediately and hand off to the user to complete it; never attempt to solve or circumvent the challenge.
- **Sign-up popups**: Scrolling or clicking upvote/comment controls triggers a sign-in modal. Dismiss it with the close button when only reading; hand off login to the user if authenticated interaction is requested.
- **Featured vs All launches**: The homepage defaults to **Featured** launches (`All` toggle reveals unfeatured daily submissions with lower visibility). Verify which tab is active when counting total launches for a day.
- **Live ranking churn**: Daily rankings reset at **12:01 AM Pacific Time (PT)** and upvote counts stay hidden or fluid during the first hours of a launch day. Prefer yesterday's or a completed date's leaderboard (`/leaderboard/daily/...`) for stable rankings.
- **Outbound redirect links**: The `Visit` / `Get it` button uses a `/r/...` redirect wrapper with `?ref=producthunt`; follow it or note the resolved canonical product domain when documenting websites.

## Useful Filters & Shortcuts

- On `/search?q=<query>`, switch tabs between `Products`, `Launches`, `Discussions`, and `Makers` to separate standalone products from community forum threads.
- Browse curated category leaderboards via `https://www.producthunt.com/categories/<category-slug>` (shows top-rated tools with review counts, not just single-day launches).
- Compare alternatives using `https://www.producthunt.com/products/<product-slug>/alternatives` when doing competitive landscape research.
- Use `leaderboard/monthly/YYYY/M` or `leaderboard/yearly/YYYY` to skip daily noise and surface breakout launches with sustained upvotes.
