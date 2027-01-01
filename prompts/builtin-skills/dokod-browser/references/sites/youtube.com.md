---
site: "youtube.com"
name: "YouTube"
summary: "Search/watch/channel URLs, expanding description & transcript panel, and filtering Shorts"
match:
  - "youtube.com"
  - "youtu.be"
  - "m.youtube.com"
verified_at: "2026-12-25"
---

# YouTube

## Canonical URLs

- Search videos directly: `https://www.youtube.com/results?search_query=<encoded_query>`
- Watch page (canonical desktop form; convert `youtu.be/<id>` or `m.youtube.com/watch?v=<id>` here): `https://www.youtube.com/watch?v=<video_id>`
- Jump to specific timestamp: `https://www.youtube.com/watch?v=<video_id>&t=<seconds>s`
- Channel sections:
  - Channel home: `https://www.youtube.com/@<handle>`
  - Videos tab (excludes Shorts & Live): `https://www.youtube.com/@<handle>/videos`
  - Streams / Live tab: `https://www.youtube.com/@<handle>/streams`
  - Channel-scoped search: `https://www.youtube.com/@<handle>/search?query=<encoded_query>`
- Playlist view: `https://www.youtube.com/playlist?list=<playlist_id>`

## Snapshot & DOM Strategy

- YouTube uses heavy Web Components (`ytd-*` Polymer elements) with hundreds of hidden drawer and recommendation nodes. Always scope snapshots to `#primary` (main results or watch column) and skip `#secondary` (related video sidebar) unless specifically asked for recommendations.
- On `/results`, target `ytd-video-renderer` cards inside `#contents` to read video title, channel name, view count, upload age, and duration while ignoring `ytd-reel-shelf-renderer` (Shorts carousels) and ad slots (`ytd-ad-slot-renderer`).
- On `/watch?v=<id>`:
  - Pause playback (`k` or play/pause button) so autoplay does not navigate away while reading.
  - Expand the video description by clicking the `...more` button inside `#description-inline-expander`; publish dates, chapter timestamps, and links are truncated until expanded.
  - To read spoken content, click `Show transcript` at the bottom of the expanded description; the transcript loads in a dedicated side panel (`ytd-transcript-renderer`) with clickable timestamped lines—scroll that panel container rather than the main page.
- Comments (`#comments`) lazy-load only after scrolling below the description block.

## Working Style & Gotchas

- **EU consent / sign-in prompts**: First visits may redirect to `consent.youtube.com` ("Before you continue to YouTube"); dismiss via "Reject all" or "Accept all". Dismiss any "Sign in to confirm you're not a bot" or age-restriction gate by handing off to the user—never attempt to circumvent verification or sign-in walls.
- **Shorts layout**: `/shorts/<id>` uses a vertical swipe feed without standard descriptions or transcripts. Replace `/shorts/<id>` with `/watch?v=<id>` in the URL to open the standard watch layout with full controls and transcript access.
- **Auto-generated vs manual captions**: Auto-generated transcripts may misspell proper nouns, numbers, and code identifiers; cross-check key terms against the video title, description, or chapters.
- **Relative dates & mobile host**: Search cards show coarse ages ("2 weeks ago"); expand the video description for the exact publish date. Switch `m.youtube.com` links to `www.youtube.com` for desktop transcript access.

## Useful Filters & Shortcuts

- On `/results`, click the `Filters` button in the upper-right of the results header to filter by:
  - Upload date: `Last hour`, `Today`, `This week`, `This month`, `This year`
  - Type: `Video`, `Channel`, `Playlist`, `Movie`
  - Duration: `Under 4 minutes`, `4–20 minutes`, `Over 20 minutes`
  - Features: `Subtitles/CC`, `4K`, `Live`
  - Sort by: `Relevance`, `Upload date`, `View count`, `Rating`
- Useful `sp` query presets on `/results?search_query=<q>&sp=...`:
  - Videos only sorted by upload date: `&sp=CAI%253D`
  - Uploaded this week: `&sp=EgIIAw%253D%253D`
  - Uploaded this month: `&sp=EgIIBA%253D%253D`
- Player keyboard shortcuts: `k` play/pause, `m` mute, `c` toggle captions, `j`/`l` seek -10s/+10s, `/` focus search bar.
