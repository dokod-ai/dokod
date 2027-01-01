---
site: "xiaohongshu.com"
name: "Xiaohongshu (小红书)"
summary: "Direct search and explore URLs, reading notes in the masonry-feed dialog, and handling login walls and overseas redirects"
match:
  - "xiaohongshu.com"
  - "xhslink.com"
verified_at: "2026-12-25"
---

# Xiaohongshu (小红书)

## Canonical URLs

- Keyword search results: `https://www.xiaohongshu.com/search_result?keyword=<encoded_query>&source=web_search_result_notes`
- Main feed of the explore page: `https://www.xiaohongshu.com/explore`
- Single note page: `https://www.xiaohongshu.com/explore/<note_id>`
- Creator profile: `https://www.xiaohongshu.com/user/profile/<user_id>`
- Short links: `http://xhslink.com/...` usually redirects to an `/explore/<note_id>` page that carries an `xsec_token` verification parameter. To return to the same note later, keep the browser's current full URL. Do not cut query parameters at will, or the note page may show "当前笔记暂时无法浏览" (this note cannot be viewed right now).

## Snapshot & DOM Strategy

- The home and search pages use a **virtualized masonry list with two or more columns** (`#exploreFeeds` / `.feeds-container`). Scope snapshots to the main feed container and skip the left navigation bar and the floating prompt at the bottom.
- On the web, clicking a feed card usually does not load a new page. It opens the **note detail modal** (`#noteContainer`):
  - The left side is the image carousel or video. For a note with several images, click the right arrow to go through them one by one. Many guides put the key points, price tables, and route maps in the images and not in the text.
  - The right side has the title, body text (`#detail-desc`), topic tags, publish time and IP location, and the comments (`.comments-container`).
- After you read a note in the modal, close the modal before you scroll the outer feed container again, so that you do not scroll the comments by mistake while the modal is open.
- By default the comments show only the first few top-level comments, and replies are collapsed behind a "展开 N 条回复" (show N replies) button. Read the top-liked top-level comments and the author's pinned reply first (authors often add addresses, links, corrections, or price updates in the comments).

## Working Style & Gotchas

- **Strict login wall and slider verification**: without a login, paging through `/search_result`, viewing full comments, or opening some notes immediately brings up a login dialog or a risk-control check. From an overseas network, `/explore` may also redirect to `rednote.com/login`. On a login wall, QR-code dialog, or human verification, stop immediately and hand off to the user to complete the login or verification. Never try to handle or circumvent it yourself.
- **Short-lived verification parameters**: Xiaohongshu note pages often depend on temporary verification parameters generated along the way to the page, so a bare `/explore/<note_id>` URL that you build yourself may not open. Prefer to enter from a search result card or a full link that the user gave you.
- **Spotting ads and sponsored posts**: search results and the feed mix in posts labeled "广告" (ad), sponsored brand posts, and near-identical marketing accounts. When you compare guides, venue visits, or reviews, check several notes by different authors and the real feedback in the comments ("避雷" (avoid this), "已涨价" (price has gone up), and "已关店" (closed down) often appear there).
- **Checking date and location**: note the **publish or edit date** and the IP location at the bottom of a note. Guides to restaurants, attractions, and policies go out of date very easily.
- **No write actions on the account**: unless the user explicitly asks and confirms, do not click like, save, follow, comment, or direct message.

## Useful Filters & Shortcuts

- The filter bar at the top of `/search_result` cuts noise directly along these dimensions:
  - **Sort by**: `综合` (overall), `最新` (newest), `最多点赞` (most liked), `最多评论` (most commented), `最多收藏` (most saved). For practical guides prefer `最多收藏`, and for recent news prefer `最新`.
  - **Note type**: `全部` (all), `图文` (images and text), `视频` (video). To read information fast, prefer `图文`.
  - **Publish time**: `不限` (any time), `一天内` (past day), `一周内` (past week), `半年内` (past six months). Use it to avoid outdated guides from years ago.
- The channel bar at the top of the explore page switches between categories such as `推荐` (recommended), `美食` (food), `旅行` (travel), `科技数码` (tech), and `职场` (career).
- While the modal is open, press `Esc` to close the current note and return to the feed.
