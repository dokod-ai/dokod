---
site: "indeed.com"
name: "Indeed"
summary: "Job search URL params, split-pane JD reading, salary estimate labels, and Cloudflare handoff"
match:
  - "indeed.com"
verified_at: "2026-12-25"
---

# Indeed

## Canonical URLs

- Job search by keyword and location:
  `https://www.indeed.com/jobs?q=<encoded_query>&l=<encoded_location>` (use `l=Remote` for remote roles)
- Paginated results (0-indexed, increments of 10): `&start=10`, `&start=20`
- Direct job detail view (using the 16-character hex `jk` job key):
  `https://www.indeed.com/viewjob?jk=<job_key>`
- Company overview, reviews, and salaries:
  - `https://www.indeed.com/cmp/<Company-Slug>`
  - `https://www.indeed.com/cmp/<Company-Slug>/reviews`
  - `https://www.indeed.com/cmp/<Company-Slug>/salaries`
- Regional domains (e.g., `uk.indeed.com`, `ca.indeed.com`, `jp.indeed.com`) share the same `/jobs?q=...&l=...` query parameters.

## Snapshot & DOM Strategy

- On `/jobs`, Indeed renders a **split-pane desktop layout**:
  - Left column (`#mosaic-provider-jobcards` / `.job_seen_beacon` cards): job title, company name, location/work mode, salary badge, job type, and posted age (`Posted 3 days ago`, `Active 14 days ago`).
  - Right pane (`#jobsearch-ViewjobPaneWrapper` / `#jobDescriptionText`): full job description, benefits, qualifications, and apply button for the currently selected card.
- Click a job card on the left, wait for the right pane's job title heading to update, then capture a snapshot scoped to `#jobsearch-ViewjobPaneWrapper` (or open `/viewjob?jk=<job_key>` directly for a clean single-column page).
- Ignore top sponsored/featured badges (`Sponsored`) when ranking organic relevance, and ignore the `"Sign in to see more"` / `"Create job alert"` email popups.

## Working Style & Gotchas

- **Cloudflare / hCaptcha protection (HTTP 403)**: Indeed aggressively enforces Cloudflare Turnstile / human-verification screens on datacenter IPs and automated sessions. If a verification screen appears, stop immediately and hand off to the user; never attempt to solve or circumvent the challenge.
- **Sign-in popups & job-alert modals**: Dismiss `"Never miss a new job"` or Google sign-in overlays with their close button; if Indeed forces account login to view additional pages, hand off login to the user.
- **Employer-provided pay vs "Estimated" pay**: Some salary badges say `"Estimated $X - $Y a year"` (Indeed's algorithmic guess) while others are employer-stated. Always check whether `"Estimated"` appears next to the range before quoting compensation.
- **Ghost / stale postings**: Check the footer of each job card for `"Posted 30+ days ago"`; prioritize recent postings (`&fromage=7` or `&fromage=14`) so the user doesn't waste time on filled roles.
- **No accidental applications**: Never click `Apply now`, `Easily apply`, or submit resumes/contact details without explicit user instruction and confirmation.

## Useful Filters & Shortcuts

Reliable query parameters on `/jobs`:

- Posting recency (`fromage=` in days):
  - Last 24 hours: `&fromage=1`
  - Last 3 days: `&fromage=3`
  - Last 7 days: `&fromage=7`
  - Last 14 days: `&fromage=14`
- Sort by date instead of relevance: `&sort=date`
- Search radius in miles around `l=`: `&radius=25` (or `0` for exact city)
- Job type (`jt=`): `fulltime`, `parttime`, `contract`, `internship`, `temporary`
- Remote filter: set `l=Remote` or select `Remote` in the top filter pill bar (`Remote`, `Hybrid work`, `Salary estimate`, `Experience level`, `Education level`).
- Boolean operators work inside `q=`: `"staff engineer" (golang OR rust) -intern`.
