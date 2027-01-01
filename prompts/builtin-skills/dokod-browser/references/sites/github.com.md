---
site: "github.com"
name: "GitHub"
summary: "Public repo search, Trending, Issues/Releases reading; prefer gh CLI for own repository workflows"
match:
  - "github.com"
  - "gist.github.com"
verified_at: "2026-12-25"
---

# GitHub

> **Tool boundary**: For your own or connected repos (PR diffs, issues, CI logs, releases, commits), prefer `gh` CLI instead of driving the web UI. Use this guide for public open-source discovery, Trending, rendered README/Discussions, Gists, or visual inspection.

## Canonical URLs

- Global search with explicit type:
  - Repositories: `https://github.com/search?q=<encoded_query>&type=repositories`
  - Issues / PRs: `https://github.com/search?q=<encoded_query>&type=issues` (or `&type=pullrequests`)
  - Code (requires login): `https://github.com/search?q=<encoded_query>&type=code`
- Trending open-source projects:
  - Overall: `https://github.com/trending`
  - By language & timeframe: `https://github.com/trending/<language>?since=daily` (`daily`, `weekly`, `monthly`)
- Repository sections:
  - Overview & README: `https://github.com/<owner>/<repo>`
  - Issues with query: `https://github.com/<owner>/<repo>/issues?q=is%3Aissue+is%3Aopen`
  - Pull requests: `https://github.com/<owner>/<repo>/pulls`
  - Releases & changelogs: `https://github.com/<owner>/<repo>/releases` and `https://github.com/<owner>/<repo>/releases/latest`
  - Discussions: `https://github.com/<owner>/<repo>/discussions`
- Public Gists: `https://gist.github.com/discover` or `https://gist.github.com/<user>/<gist_id>`

## Snapshot & DOM Strategy

- On repository pages, scope snapshots to `main` (specifically `article.markdown-body` for READMEs or `#repo-content-turbo-frame` for file/issue lists) to skip the global header, file-tree sidebar, and contributor avatars.
- On `/search`, wait briefly for the React results container to hydrate after navigation, then focus on the results list region (`[data-testid="results-list"]`) rather than the left facet sidebar.
- On long Issue or PR threads, GitHub collapses middle timeline events behind a `"Load more..."` button (`Hidden items`); click it only when full chronological history is required, and check the linked PR/closing reference in the right sidebar first.
- On `/releases`, each release card renders formatted release notes and a collapsible `Assets` section (`details` element); expand `Assets` only when download links or checksums are needed.
- On `/trending`, each `article.Box-row` contains the repo link, description, language, total stars, forks, and period star delta ("stars today/this week").

## Working Style & Gotchas

- **Code search requires login**: Unauthenticated visits to `/search?type=code` redirect to sign-in. Hand off login to the user if needed, or search `type=repositories` / `type=issues` publicly.
- **Secondary rate limits**: Rapid `/search` pagination or opening many threads triggers HTTP 429. Narrow queries with qualifiers (`stars:>500`, `pushed:>2026-01-01`) instead of paging deeply.
- **Turbo navigation**: Clicking links inside a repo updates `#repo-content-turbo-frame` dynamically; verify URL and heading changed before taking the next snapshot.
- **Large files**: Rendered pages truncate huge files; use the `Raw` button or `https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>` for plain text.
- **No accidental mutations**: Never merge, close, approve, or delete via web UI unless explicitly instructed; prefer `gh` CLI for own-repo actions.

## Useful Filters & Shortcuts

- High-signal search qualifiers in `q=`:
  - `language:go stars:>1000 archived:false`
  - `pushed:>2026-01-01` (active projects only)
  - `topic:browser-automation`
  - `in:name,description <keyword>`
  - On Issues/PRs: `is:open label:bug sort:reactions-+1-desc` or `is:closed linked:pr`
- Sort query params on `/search?type=repositories`: `&s=stars&o=desc` or `&s=updated&o=desc`.
- Built-in GitHub keyboard shortcuts (when no input is focused): `/` focuses search, `t` opens file finder inside a repo, `g i` jumps to Issues, `g p` jumps to Pull Requests.
