---
site: "*.substack.com"
name: "Substack"
summary: "Publication archive & post URLs, dismissing subscribe modals, and identifying paid paywalls"
match:
  - "*.substack.com"
  - "substack.com"
verified_at: "2026-12-25"
---

# Substack

## Canonical URLs

- Publication homepage: `https://<pub>.substack.com/`
- Publication archive (chronological list of posts — cleanest discovery view):
  - Latest posts: `https://<pub>.substack.com/archive?sort=new`
  - Top posts: `https://<pub>.substack.com/archive?sort=top`
  - Search within a publication: `https://<pub>.substack.com/archive?sort=search&search=<encoded_query>`
- Individual newsletter post: `https://<pub>.substack.com/p/<post-slug>`
- About page (author bio, publishing cadence, pricing): `https://<pub>.substack.com/about`
- Substack global discovery & search:
  - Explore categories: `https://substack.com/explore`
  - Global search: `https://substack.com/search/<encoded_query>`
  - Leaderboards: `https://substack.com/leaderboard/<category>/paid` (or `/rising`)

## Snapshot & DOM Strategy

- On article pages (`/p/<slug>`), scope snapshots to `article` (specifically `.body.markup` or `.available-content`) to strip the sticky top bar, subscribe banners, recommended publications, and footer notes.
- On publication homepages, layouts vary widely (magazine grid, podcast hero, Notes feed). Navigate straight to `/archive?sort=new` for a predictable vertical list of post titles, subtitles, dates, and lock icons.
- Comments live at `/p/<slug>/comments` or below the article; check the comment count before scrolling through long threads.
- Embedded charts, tweets, and footnotes render inline inside `.body.markup`; check image captions (`figcaption`) when quantitative charts are referenced in surrounding prose.

## Working Style & Gotchas

- **Subscribe interstitial ("Let me read it first" / "No thanks")**: Almost every first visit to a Substack publication pops up a full-screen email subscription modal. Look for the subtle `"No thanks"`, `"Continue reading"`, or close (`×`) link underneath the email input and click it to access the free article—do not enter fake email addresses.
- **Paid subscriber paywalls**: Posts marked with a lock icon truncate mid-article with `"This post is for paid subscribers"`. Read only the publicly visible preview, state clearly that the remainder is paywalled, and if the user owns a subscription, hand off to the user to sign in; never attempt to circumvent paywalls.
- **Custom domains**: Many major Substack newsletters run on custom domains (e.g., `newsletter.pragmaticengineer.com` or `www.stratechery.com`) while using the exact same `/archive` and `/p/<slug>` URL structure; `*.substack.com` subdomains often redirect to the custom domain.
- **Notes vs Posts**: `substack.com/home` and author profiles mix short-form `Notes` (social posts) with long-form newsletter `Posts`. Switch to the `Posts` tab or `/archive` when researching full articles.
- **Audio / podcast posts**: Some posts are primarily audio episodes with short show notes; check for an audio player header and transcript tab if the body text is unusually brief.

## Useful Filters & Shortcuts

- On `/archive`, switch query parameter `sort=` between `new`, `top`, and `search`.
- Append `/feed` to a Substack publication (`https://<pub>.substack.com/feed`) if you need a quick structured index of recent post URLs and publication timestamps.
- On `substack.com/search/<query>`, switch tabs between `Top`, `Posts`, `Publications`, and `Notes` to isolate long-form essays from short social notes.
- Check `/p/<slug>` publication date near the author byline at the top of the article before citing time-sensitive industry analysis.
