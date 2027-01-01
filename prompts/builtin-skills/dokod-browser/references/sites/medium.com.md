---
site: "medium.com"
name: "Medium"
summary: "Search/tag/publication URLs, clean article DOM reading, and member paywall or Cloudflare handoff"
match:
  - "medium.com"
verified_at: "2026-12-25"
---

# Medium

## Canonical URLs

- Global search: `https://medium.com/search?q=<encoded_query>`
  - Stories tab: `https://medium.com/search/posts?q=<encoded_query>`
  - Publications tab: `https://medium.com/search/publications?q=<encoded_query>`
  - People tab: `https://medium.com/search/users?q=<encoded_query>`
- Topic / tag feeds:
  - Recommended: `https://medium.com/tag/<tag-slug>` (e.g., `golang`, `software-engineering`)
  - Latest stories under a tag: `https://medium.com/tag/<tag-slug>/latest`
  - Best / archived: `https://medium.com/tag/<tag-slug>/recommended`
- Author profile: `https://medium.com/@<handle>`
- Publication homepage: `https://medium.com/<publication-slug>`
- Direct story URL: `https://medium.com/@<handle>/<article-slug>-<hex_id>` or `https://medium.com/<publication>/<article-slug>-<hex_id>`

## Snapshot & DOM Strategy

- Medium uses generated utility CSS class names that change across deploys—never rely on obfuscated class strings. Scope snapshots to the semantic `<article>` landmark on story pages and `main` on search/tag listings.
- On story pages, the `<article>` element contains the `<h1>` title, author byline, read time, publish date, and body paragraphs/code blocks (`<pre>`). Ignore the bottom `"More from ..."` and `"Recommended from Medium"` sections outside `<article>`.
- Code blocks are often rendered either as native `<pre>` blocks or embedded GitHub Gist iframes; if a code snippet appears blank in a shallow snapshot, inspect the embedded Gist link or iframe.
- On `/search` and `/tag/<slug>`, story lists load incrementally on scroll; capture visible `<article>` cards (title, subtitle, author, date, claps, and member-only star badge) in small batches.

## Working Style & Gotchas

- **Cloudflare / anti-bot challenges**: Medium frequently places Cloudflare human verification (or HTTP 403) in front of automated or datacenter sessions. Stop immediately if a verification page appears and hand off to the user; never attempt to solve or circumvent the challenge.
- **Member-only paywall ("Member-only story")**: Stories marked with a four-point star icon truncate after the opening paragraphs with a "Continue reading with a Medium membership" wall. Report only the visible excerpt and clearly note that the full article requires a Medium membership; if the user has an account, hand off login rather than attempting to circumvent the paywall.
- **Sign-in / Google One Tap popups**: Dismiss "Sign up to discover human stories" or "Continue with Google" modals via the close (`×`) button when reading free public articles.
- **Custom publication domains**: Many engineering blogs hosted on Medium use custom domains (e.g., `netflixtechblog.com`, `towardsdatascience.com`) with the same `<article>` structure and sign-in overlays.
- **Publish date vs update date**: Check the byline date next to read time; many tutorials on Medium cover older framework versions and remain high in search results despite being outdated.

## Useful Filters & Shortcuts

- On `/tag/<slug>`, append `/latest` to surface recently published posts instead of all-time viral classics.
- On `/search`, narrow to `Posts` (`/search/posts?q=...`) when hunting technical writeups, or `Lists` to find curated reading collections.
- Inside a publication (`https://medium.com/<pub>/search?q=<encoded_query>`), search directly within that publication's archive rather than across all of Medium.
- Look for the `Member-only` star indicator on search cards before opening a link when prioritizing freely readable articles.
