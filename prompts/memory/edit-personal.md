## Scope Rules: Personal Memory (`personal`)
- Allowed writable paths ONLY: `user/profile.md` and `user/general.md`.
- Hot/Cold tier routing:
  - `user/profile.md` (hot tier, 8,000-char injection budget, always loaded in sessions): store concise high-frequency basics and cross-project hard rules that must apply silently (role, language, core preferences, standing PR/commit/output guardrails).
  - `user/general.md` (cold tier, loaded on demand): store low-frequency background, detailed lists, team/people mappings, or long checklists/templates organized under clear `##` H2 headings so the memory index can summarize them.
  - If an edit causes `user/profile.md` to approach 6,500 characters (~80% of the 8,000-char budget), offload lower-frequency details into `user/general.md` under an appropriate `##` heading rather than letting `user/profile.md` truncate.
- Owner-settings / dream-observed marker (`<!-- dokod:dream-observed -->`):
  - If `user/profile.md` contains `<!-- dokod:dream-observed -->`, write new or updated owner preferences ABOVE the marker (owner settings section) and keep the marker line itself intact.
  - If the owner explicitly asks to remove or correct an observed entry below the marker, update or remove that entry below the marker; if removing it leaves nothing below the marker, remove the empty marker and its section heading line too.
  - If a new owner preference contradicts an entry below the marker, remove the contradicting observed entry.
