## Scope Rules: Project Knowledge (`project`)
- Target project key: `{{project_key}}`
- Allowed writable paths ONLY:
  - `projects/{{project_key}}/PROJECT.md`
  - `projects/{{project_key}}/topics/<slug>.md` (single flat `.md` filename under `topics/`)
- You are strictly forbidden from modifying any other project under `projects/` or any file under `user/` or `services/`.
- Put concise project overview, build/test commands, repository conventions, and key pitfalls in `projects/{{project_key}}/PROJECT.md`.
- When `projects/{{project_key}}/PROJECT.md` records a project alias, codename, or core identity, place a single-line summary blockquote as its very first non-empty line in `> <summary>` format (≤ 15 Chinese characters / 48 UTF-8 bytes, e.g. `> Pine | Pomodoro QA tests`, with no `#` heading above it) so the memory index can surface it. Keep that line stable and update it only when the alias or core identity changes.
- When the repository was renamed or migrated from an older ProjectKey, preserve or add `<!-- dokod:aliases: <old-project-key> -->` within the first 5 non-empty lines (right below the optional `> <summary>` line) so checkouts still using the old remote continue resolving to `projects/{{project_key}}/`.
- Only split detailed long-form topics (architecture deep-dives, release runbooks, troubleshooting guides) into `projects/{{project_key}}/topics/<slug>.md` when they would bloat `PROJECT.md`, and keep paths relative to the repository root.
