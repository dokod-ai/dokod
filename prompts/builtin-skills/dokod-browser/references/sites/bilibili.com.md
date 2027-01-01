---
site: "bilibili.com"
name: "Bilibili (B站)"
summary: "Direct search, category, and ranking URLs, reading video descriptions/subtitles/comments, and login handoff on risk-control blocks"
match:
  - "bilibili.com"
  - "search.bilibili.com"
  - "space.bilibili.com"
verified_at: "2026-12-25"
---

# Bilibili (B站)

## Canonical URLs

- Search everything: `https://search.bilibili.com/all?keyword=<encoded_query>`
- Search by content type:
  - Videos only: `https://search.bilibili.com/video?keyword=<encoded_query>`
  - UP 主 (uploaders): `https://search.bilibili.com/upuser?keyword=<encoded_query>`
  - 专栏 (column) articles: `https://search.bilibili.com/article?keyword=<encoded_query>`
- Video watch page (prefer the `BV` ID): `https://www.bilibili.com/video/<BV_id>/`
  - A specific part of a multi-part video: `https://www.bilibili.com/video/<BV_id>/?p=2`
  - A specific playback time: `https://www.bilibili.com/video/<BV_id>/?t=120`
- Uploader space and list of uploads: `https://space.bilibili.com/<uid>`, `https://space.bilibili.com/<uid>/upload/video`
- Popular videos and site-wide ranking: `https://www.bilibili.com/v/popular/all`, `https://www.bilibili.com/v/popular/rank/all`
- Column article page: `https://www.bilibili.com/read/cv<cv_id>`

## Snapshot & DOM Strategy

- On `search.bilibili.com`, scope snapshots to the main results grid (`.video-list` / `.search-page-wrapper`) and leave out the top channel navigation and the recommended ad slots. Each video card has the title, uploader, view count, danmaku (弹幕, on-screen comments) count, duration, and publish date.
- The watch page (`/video/<BV_id>/`) is very cluttered (danmaku layer, recommendation list on the right, live-stream promotions), so work on it one block at a time:
  1. Pause playback first (press the space bar or click the play/pause button), so that autoplay does not jump to the next video.
  2. At the top of the main column, read the title, view count, publish time, uploader name, and the full **video description** (`#v_desc`), which is collapsed behind `展开更多` (show more). Tutorial links, chapter timestamps, and references are usually in the description.
  3. If the video supports **AI 视频总结** (AI video summary) or **CC 字幕** (CC subtitles), found as buttons in the player control bar or the toolbar, read the text summary or subtitle list first to get the spoken points. You do not need to listen to the audio section by section.
  4. Scroll down the main column to load the comments (`#commentapp`). Read the **comment pinned by the uploader** first (it often has corrections, file-sharing or project links, and extra chapters), along with the top-liked comments.
- In a multi-part collection or course video, the `#multi_page` panel on the right lists every part's title and duration, so you can go straight to the target part.

## Working Style & Gotchas

- **Risk-control blocks (HTTP 412) and limits without login**: sessions that are not logged in and datacenter exit IPs often trigger a 412 risk-control block or a forced QR-code login, or have search paging, full comments, and subtitles restricted. On a login dialog, human verification, or an access block, stop immediately and hand off to the user. Never try to handle or circumvent it yourself.
- **Membership and paid content**: content marked `大会员` (premium member), `付费` (paid), `课堂` (course), or `充电专属` (supporters only) is restricted by permission. Read only the public description and do not try to circumvent the restriction.
- **Danmaku and recommendation noise**: turn off autoplay so that the page does not change midway. Do not mix titles from the recommendations on the right into your excerpt of the current video.
- **No write actions on the account**: without the user's explicit confirmation, do not click 一键三连 (like, coin, and favorite in one click), follow, send danmaku, or post comments.

## Useful Filters & Shortcuts

- `search.bilibili.com/video` supports exact sorting and filtering through URL parameters or the filter bar on the page:
  - Sort order (`order=`): `totalrank` (综合, overall), `click` (最多播放, most viewed), `pubdate` (最新发布, newest), `dm` (最多弹幕, most danmaku), `stow` (最多收藏, most favorited)
  - Duration (`duration=`): `0` (全部, all), `1` (10 分钟以下, under 10 minutes), `2` (10–30 分钟, 10–30 minutes), `3` (30–60 分钟, 30–60 minutes), `4` (60 分钟以上, over 60 minutes)
  - Page number: `&page=2` (paging too deep without a login may trigger the login wall)
- Common shortcuts on the watch page: `Space` play/pause, `M` mute, `←`/`→` back/forward 5 seconds.
- For in-depth technical articles and reviews, switch to `search.bilibili.com/article?keyword=<query>` and read the column articles directly.
