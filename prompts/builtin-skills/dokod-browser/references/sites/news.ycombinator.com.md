---
site: "news.ycombinator.com"
name: "Hacker News"
summary: "Frontpage/thread table layout, nested comment indentation, and Algolia HN search URLs"
match:
  - "news.ycombinator.com"
  - "hn.algolia.com"
verified_at: "2026-12-25"
---

# Hacker News

## Canonical URLs

- Front page (ranked): `https://news.ycombinator.com/` (paginate with `?p=2`, `?p=3`)
- Feed verticals:
  - Newest submissions: `https://news.ycombinator.com/newest`
  - Best stories: `https://news.ycombinator.com/best`
  - Ask HN: `https://news.ycombinator.com/ask`
  - Show HN: `https://news.ycombinator.com/show`
  - Jobs: `https://news.ycombinator.com/jobs`
- Specific discussion thread: `https://news.ycombinator.com/item?id=<item_id>`
- User profile & submissions: `https://news.ycombinator.com/user?id=<username>` and `https://news.ycombinator.com/submitted?id=<username>`
- Full-text search (via Algolia HN Search — much better than site navigation):
  - `https://hn.algolia.com/?q=<encoded_query>`
  - Sort by date & restrict to stories: `https://hn.algolia.com/?dateRange=all&page=0&prefix=true&query=<encoded_query>&sort=byDate&type=story`

## Snapshot & DOM Strategy

- `news.ycombinator.com` uses minimal server-rendered HTML tables with almost zero JS bloat—snapshots are compact and fast.
- On listing pages, each story spans **two sibling `<tr>` rows** inside the main item table:
  1. `tr.athing` holds the rank, story title, external link (`.titleline > a`), and domain tag.
  2. The immediately following `<tr>` (`.subtext`) holds points, author, relative timestamp, and the `N comments` link to `item?id=...`.
  Keep these row pairs aligned when extracting rankings and engagement counts.
- On `item?id=<id>` thread pages, the comment tree (`table.comment-tree`) encodes nesting depth via spacer image width (`td.ind img[width]`, increments of 40px per level). Top-level comments have `width="0"`.
- Collapse uninteresting long subtrees using the `[-]` toggle next to a comment's timestamp rather than scrolling past hundreds of nested replies.
- On `hn.algolia.com`, scope snapshots to `.SearchResults` to skip filter dropdowns and footer links; each result card shows title, points, author, date, and comment count linking back to `news.ycombinator.com/item?id=...`.

## Working Style & Gotchas

- **Strict rate limits on `news.ycombinator.com`**: Rapid bursts of requests trigger temporary IP blocks ("Sorry, we're not able to serve your requests this quickly"). Avoid opening dozens of thread tabs simultaneously; use `hn.algolia.com` for multi-query research.
- **HEAD requests return 405**: `news.ycombinator.com` rejects HTTP HEAD; always load pages with standard navigation.
- **External links vs discussion links**: Clicking a story title leaves HN for the external article; click the `N comments` link (or navigate to `/item?id=<id>`) to read the HN discussion.
- **Dead / flagged comments**: `[dead]` or `[flagged]` items are hidden unless logged in with `showdead` enabled. Do not treat partial comment counts as missing scrapes.
- **Login / posting**: Browsing, searching, and reading discussions never require login. Submitting, upvoting, or commenting requires an authenticated HN session—hand off login to the user if account actions are requested.

## Useful Filters & Shortcuts

- On `hn.algolia.com`, configure URL query params directly for precise research:
  - `type=story` | `comment` | `ask_hn` | `show_hn` | `all`
  - `sort=byPopularity` (relevance + points) | `byDate` (reverse chronological)
  - `dateRange=last24h` | `pastWeek` | `pastMonth` | `pastYear` | `all`
  - `page=0`, `page=1`, ...
- Historical front-page snapshots by calendar date: `https://news.ycombinator.com/front?day=YYYY-MM-DD`
- On thread pages, use the inline `next`, `prev`, `parent`, and `root` links on each comment header to jump across top-level threads quickly.
