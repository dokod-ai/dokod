---
site: "zhihu.com"
name: "Zhihu (知乎)"
summary: "Direct search/Q&A/column URLs, expanding collapsed answers and comments, and when to hand off at the login wall"
match:
  - "zhihu.com"
  - "zhuanlan.zhihu.com"
verified_at: "2026-12-25"
---

# Zhihu (知乎)

## Canonical URLs

- Search everything: `https://www.zhihu.com/search?type=content&q=<encoded_query>`
- Search by topic or user:
  - Topics: `https://www.zhihu.com/search?type=topic&q=<encoded_query>`
  - Users: `https://www.zhihu.com/search?type=people&q=<encoded_query>`
- Question page: `https://www.zhihu.com/question/<question_id>`
- Direct page of a single answer: `https://www.zhihu.com/question/<question_id>/answer/<answer_id>`
- Zhihu column (专栏) article: `https://zhuanlan.zhihu.com/p/<article_id>`
- Hot list (needs a logged-in session or a valid browsing context): `https://www.zhihu.com/hot`

## Snapshot & DOM Strategy

- Scope snapshots to the main content column (`.Question-mainColumn` / `#QuestionAnswers-answers` on question pages, `article.Post-Main` on column pages, `.SearchMain` on search pages). Skip the top navigation, the related recommendations on the right, and the sidebar ad cards.
- On search results and question lists, long answers are collapsed by default and show a `阅读全文` (read full text) button. Locate the target entry first, then click `阅读全文` to expand the full `.RichContent-inner`. Do not expand every answer on the page at once, because that makes the snapshot far too large.
- On the direct page of a single answer (`/answer/<answer_id>`), the page shows only that answer by default. The `查看全部 N 个回答` (view all N answers) button below it switches back to the full question list.
- Comments are hidden by default behind the `N 条评论` (N comments) button in the action bar under an answer. Clicking it usually loads them in a drawer or dialog. Expand and read them only when you need to verify corrections, disputed points, or later developments.
- Column articles (`zhuanlan.zhihu.com/p/<id>`) have a regular structure. The body is all in `.Post-RichTextContainer`, with formulas, code blocks, and images in order within the main text flow.

## Working Style & Gotchas

- **Frequent login dialogs and risk-control blocks (HTTP 403 / 40362)**: Zhihu is extremely sensitive to browsers that are not logged in and to cloud datacenter exit IPs. On some pages, you can close the "登录知乎，查看更多内容" (log in to Zhihu to see more) overlay with the close (`×`) button in its upper-right corner and keep reading the public text. If the page still forces a redirect to login after you close it, or search returns no results, or a security verification appears, stop immediately and hand off to the user to complete the login or verification. Never try to handle or circumvent it yourself.
- **Yanxuan (盐选) columns and paid content**: content marked `盐选` (Yanxuan premium) or `付费咨询` (paid consultation), or cut off with the prompt "开通盐选会员查看全文" (subscribe to Yanxuan membership to read the full text), is behind a paywall. Extract only the publicly visible part and state truthfully that the rest is behind a paywall. If the user has a member account, hand off to them to log in. Never try to circumvent the paywall.
- **Ads and product cards mixed in**: question and search pages often mix in answers with an `广告` (ad) label or product cards (cards that link to Taobao or JD.com). When you read reviews and recommendations, separate real experience from promotion.
- **Publish time and edit history**: `发布于 YYYY-MM-DD` (published on) and `编辑于 YYYY-MM-DD` (edited on) at the bottom of an answer are the key evidence of whether the information is out of date. Always check the year for answers about technical solutions and policies.
- **No write actions on the account**: without the user's explicit instruction and confirmation, do not click upvote, downvote, save, follow, or comment, and do not publish an answer.

## Useful Filters & Shortcuts

- At the top of `/search?type=content&q=...`, click the filter bar to filter fast:
  - **Sort**: `综合排序` (overall), `最多赞同` (most upvoted), `最新发布` (newest)
  - **Time range**: `不限时间` (any time), `一天内` (past day), `一周内` (past week), `一月内` (past month), `三月内` (past three months), `半年内` (past six months), `一年内` (past year)
  - **Content type**: `全部` (all), `回答` (answers), `文章` (articles), `视频` (videos). For text-only research prefer `回答` or `文章`.
- At the upper right of the answer list on a question page (`/question/<id>`), switch `默认排序` (default order) to `按时间排序` (by time) to see recent progress or the latest reversal fast.
- If a long table of contents or the sticky bar at the top of a Q&A page covers an element, scroll the main page a little so that the target element leaves the sticky area, and then interact with it.
