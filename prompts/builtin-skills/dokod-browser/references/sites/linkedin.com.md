---
site: "linkedin.com"
name: "LinkedIn"
summary: "Public job search URLs, company/profile auth walls, split-pane job reading, and modal handling"
match:
  - "linkedin.com"
verified_at: "2026-12-25"
---

# LinkedIn

## Canonical URLs

- Public job search (works best even before sign-in):
  - `https://www.linkedin.com/jobs/search/?keywords=<encoded_query>&location=<encoded_location>`
- Direct job posting: `https://www.linkedin.com/jobs/view/<job_id>/`
- Company page (overview / jobs / people):
  - `https://www.linkedin.com/company/<slug>/`
  - `https://www.linkedin.com/company/<slug>/jobs/`
- Member profile (generally requires an authenticated session): `https://www.linkedin.com/in/<handle>/`
- Logged-in unified search:
  - People: `https://www.linkedin.com/search/results/people/?keywords=<encoded_query>`
  - Companies: `https://www.linkedin.com/search/results/companies/?keywords=<encoded_query>`
  - Content / Posts: `https://www.linkedin.com/search/results/content/?keywords=<encoded_query>`

## Snapshot & DOM Strategy

- On `/jobs/search/`, LinkedIn renders a **two-pane layout**: a scrollable list of job cards on the left (`ul.jobs-search__results-list` or `.scaffold-layout__list`) and the active job description panel on the right (`.jobs-search__job-details` or `.two-pane-serp-page__detail-view`).
- Click a job card in the left pane, wait for the right pane heading to update to that job's title, then click `Show more` inside the right-hand description container before extracting requirements and compensation.
- Scroll the left job-list container (not the outer window) to load additional postings; paginated logged-in views use numbered page controls at the bottom of the left pane (`&start=25`, `&start=50`).
- On profile (`/in/<handle>`) and company pages, scope snapshots to `main` and expand truncated sections (`See more` in About, Experience, and `Show all N experiences`) only for the sections relevant to the task.
- Ignore the messaging drawer (`.msg-overlay-list-bubble`) and right-hand "People also viewed" rail.

## Working Style & Gotchas

- **Aggressive authwall & HTTP 999**: Unauthenticated visits to `/in/<handle>`, `/company/<slug>`, or `/search/results/*` frequently redirect to `/authwall` or block non-logged-in requests. If a sign-in wall, email verification, or security challenge appears, stop immediately and hand off to the user to log in; never attempt to circumvent auth or verification gates.
- **Account safety & rate limits**: LinkedIn actively monitors rapid profile viewing and automated outreach. Keep browsing focused on the exact targets requested, avoid bulk scraping dozens of profiles in a loop, and never send connection requests, InMails, messages, or Easy Apply submissions without explicit user approval.
- **Dismissible sign-in modal on public jobs**: Public `/jobs/search/` pages often pop up a "Sign in to view more" modal that can be dismissed with its close (`X`) button; if dismissal redirects to `/login`, hand off to the user.
- **Reposted & promoted jobs**: Check the posted date ("Reposted 2 days ago" vs original posting age) and whether a listing is marked `Promoted` or `No longer accepting applications`.
- **Region & salary defaults**: Salary ranges shown on job cards may be LinkedIn estimates rather than employer-provided pay; check the label in the job header before quoting.

## Useful Filters & Shortcuts

Job search URL query parameters on `/jobs/search/`:

- Time posted (`f_TPR` in seconds):
  - Past 24 hours: `&f_TPR=r86400`
  - Past week: `&f_TPR=r604800`
  - Past month: `&f_TPR=r2592000`
- Work mode (`f_WT`): `1` = On-site, `2` = Remote, `3` = Hybrid (comma-separated, e.g., `&f_WT=2,3`)
- Experience level (`f_E`): `1` Internship, `2` Entry, `3` Associate, `4` Mid-Senior, `5` Director, `6` Executive
- Sort order: `&sortBy=DD` (most recent) or `&sortBy=R` (most relevant)
- Pagination offset (multiples of 25): `&start=25`, `&start=50`
