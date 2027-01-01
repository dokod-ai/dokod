---
site: "reddit.com"
name: "Reddit"
summary: "Subreddit/search URLs, old.reddit.com compact DOM fallback, comment trees, and block handling"
match:
  - "reddit.com"
  - "old.reddit.com"
  - "redd.it"
verified_at: "2026-12-25"
---

# Reddit

## Canonical URLs

- Subreddit listing with explicit sort:
  - Hot / New / Top: `https://www.reddit.com/r/<subreddit>/hot/`, `/new/`, `/top/?t=month` (`t`: `hour`, `day`, `week`, `month`, `year`, `all`)
- Global search: `https://www.reddit.com/search/?q=<encoded_query>&sort=relevance&t=year` (`sort`: `relevance`, `hot`, `top`, `new`, `comments`)
- Subreddit-scoped search: `https://www.reddit.com/r/<subreddit>/search/?q=<encoded_query>&restrict_sr=1&sort=top&t=year`
- Direct post thread (expand `redd.it/<id>` shortlinks to `/comments/<id>/`):
  - `https://www.reddit.com/r/<subreddit>/comments/<post_id>/`
  - Sort comments directly via query param: `?sort=top`, `?sort=best`, `?sort=new`, `?sort=controversial`, `?sort=qa`
- Compact low-overhead fallback: swap `www.reddit.com` to `old.reddit.com` on any subreddit, search, or thread URL (e.g., `https://old.reddit.com/r/<subreddit>/comments/<post_id>/?sort=top`) for server-rendered HTML without Shadow DOM bloat.

## Snapshot & DOM Strategy

- Modern `www.reddit.com` (Shreddit) renders posts and comments inside nested custom elements (`shreddit-post`, `shreddit-comment`, `faceplate-batch`) with Shadow DOM and heavy left/right sidebars. Scope snapshots to `main` (or `#main-content`) to ignore the left subreddit directory and right sidebar rules.
- When `www.reddit.com` snapshots are overly verbose or comments stay lazy-collapsed, switch to `old.reddit.com` for the same URL: `old.reddit.com` exposes flat `.thing` post rows and `.commentarea .comment` trees that extract cleanly in a single snapshot.
- On long threads, top-level comments often collapse deeper branches behind `N more replies` links. Read the top 5–10 highest-voted parent comments first before expanding deep nested arguments.
- On subreddit search pages, verify the `Posts` vs `Comments` tab is set to what you need (`&type=link` for posts, `&type=comment` for inline mentions).

## Working Style & Gotchas

- **Network / anti-bot blocks (403 / "Whoa there, pardner!")**: Datacenter or unauthenticated cloud IPs frequently receive Reddit's network block or verification screen. If blocked or prompted to log in, stop and hand off to the user to sign in or pass verification; never attempt to circumvent blocks or CAPTCHAs.
- **NSFW / Mature / Quarantine gates**: Age-gated or mature communities show an interstitial ("Are you over 18?") or require login. Hand off to the user if account login is required.
- **App-install & cookie banners**: Dismiss "See this post in the Reddit app" or cookie overlays before clicking comment expanders.
- **Deleted or edited content**: Comments showing `[deleted]` or `[removed]` cannot be recovered from the page; check child replies only if needed to confirm context, and never fabricate missing text.
- **Single-thread verification**: Reddit advice is anecdotal and dates quickly—always check the post timestamp (`<time>`) and top counter-comments before presenting a recommendation as consensus.

## Useful Filters & Shortcuts

- Search operators supported inside `q=`:
  - `title:"exact phrase"` — match post titles only
  - `flair:"Discussion"` — restrict to a subreddit flair
  - `author:<username>` — filter by poster
  - `site:github.com` — find link posts pointing to a domain
  - `self:yes` — text posts only (excludes image/link posts)
  - Boolean `AND`, `OR`, `NOT` (uppercase)
- Append `?limit=500` on `old.reddit.com` thread URLs to render more comments on initial load without repeated clicks.
- Use `&t=year` or `&t=month` on product, travel, or software troubleshooting queries so 6-year-old top threads do not dominate results.
