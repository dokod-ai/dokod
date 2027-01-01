---
site: "x.com"
name: "X (Twitter)"
summary: "Search operators, profile/post URLs, virtualized tweet timelines, and login-wall handoff"
match:
  - "x.com"
  - "twitter.com"
verified_at: "2026-12-25"
---

# X (Twitter)

## Canonical URLs

Always normalize `twitter.com` links to `x.com`:

- User profile: `https://x.com/<handle>`
- Profile replies / media / highlights:
  - `https://x.com/<handle>/with_replies`
  - `https://x.com/<handle>/media`
- Direct post (status) thread: `https://x.com/<handle>/status/<post_id>`
- Search (requires logged-in session in most cases):
  - Top posts: `https://x.com/search?q=<encoded_query>&src=typed_query`
  - Latest (chronological): `https://x.com/search?q=<encoded_query>&src=typed_query&f=live`
  - People: `https://x.com/search?q=<encoded_query>&src=typed_query&f=user`
  - Media only: `https://x.com/search?q=<encoded_query>&src=typed_query&f=media`
- Explore / trending: `https://x.com/explore`

## Snapshot & DOM Strategy

- X renders a **virtualized feed** inside `[data-testid="primaryColumn"]` (`main`): off-screen tweets are unmounted from the DOM as you scroll. Capture and record visible `article[data-testid="tweet"]` items incrementally at each scroll step rather than scrolling to the bottom and taking one snapshot.
- Always scope snapshots to `[data-testid="primaryColumn"]` to exclude the left navigation rail and right "Who to follow / What's happening" sidebar.
- Inside each `article[data-testid="tweet"]`, key sub-elements use stable test IDs:
  - Author & handle: `[data-testid="User-Name"]`
  - Post body: `[data-testid="tweetText"]`
  - Timestamp link (canonical post URL): `<time>` inside the status `<a>`
  - Engagement bar: `[data-testid="reply"]`, `[data-testid="retweet"]`, `[data-testid="like"]`
- Long posts truncate with a `Show more` button inside `[data-testid="tweetText"]`; click it to expand the full body before quoting.
- On thread pages (`/status/<id>`), check above the focal tweet for parent context and scroll below it for the author's continuation replies ("Show replies" / "Show probable spam" dividers may collapse lower replies).

## Working Style & Gotchas

- **Strict login wall**: X blocks unauthenticated access to `/search`, replies on many threads, and chronological profile feeds, redirecting to `/i/flow/login`. If redirected to login or prompted with an anti-bot/account challenge, stop immediately and hand off to the user to sign in; never attempt to circumvent login or verification walls.
- **Algorithmic vs chronological order**: Unauthenticated profile views (when accessible) often sort by top engagement rather than reverse chronological order, and `For you` / `Top` tabs mix old viral posts. Switch to `f=live` (Latest) when checking recent news or announcements.
- **Rate limits ("Something went wrong. Try reloading.")**: Rapid scrolling or opening multiple tabs triggers per-account API throttling. Pause and narrow search queries with `from:` and date operators instead of scrolling endlessly.
- **Quoted posts & link cards**: External URLs are wrapped in `t.co` shortlinks and may show preview cards without the full headline; open the destination URL when verifying claims from linked articles.
- **Mutating actions**: Never post, reply, repost, like, bookmark, or follow unless explicitly instructed and confirmed by the user.

## Useful Filters & Shortcuts

Combine X advanced search operators inside `q=`:

- Author / recipient: `from:<handle>`, `to:<handle>`, `@<handle>`
- Exact date window: `since:2026-01-01 until:2026-12-31`
- Minimum engagement (cuts noise dramatically): `min_faves:100`, `min_retweets:20`, `min_replies:10`
- Content type filters: `filter:links`, `filter:media`, `filter:images`, `filter:videos`, `-filter:retweets`, `-filter:replies`
- Language filter: `lang:en`, `lang:zh`, `lang:ja`
- Example: `from:openai "release" -filter:replies since:2026-06-01`
