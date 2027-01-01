# dokod Prompts & Built-in Skills

This directory contains the public prompt templates, session policies, multilingual persona presets, and built-in skills used by dokod.

## Directory Structure

| Directory | Contents |
| --- | --- |
| [`session-policies/`](session-policies/) | Core session policy templates (`router`, `development`, `guest_router`, `guest_chat`, `subtask`), [`manifest.json`](session-policies/manifest.json), and composable [`shared/`](session-policies/shared/) fragments. |
| [`builtin-skills/`](builtin-skills/) | Built-in workflow and browser skills (`dokod-architect`, `dokod-browser`, `dokod-code-review`, `dokod-debug`, `dokod-disk-cleanup`, `dokod-perf`, `dokod-pr`, `dokod-prototype`, `dokod-tdd`, `dokod-ui-visual`) and [`manifest.json`](builtin-skills/manifest.json). |
| [`tool-skills/`](tool-skills/) | Core workspace and platform tool skills (`dokod-automation`, `dokod-computer-use`, `dokod-drive`, `dokod-environment`, `dokod-inbox`, `dokod-inline-html`), mirrored alongside `builtin-skills/` for a unified view of all dokod skills. |
| [`unread-recap/`](unread-recap/) | Unread conversation recap prompt ([`prompt.md`](unread-recap/prompt.md)) and default thresholds ([`settings.json`](unread-recap/settings.json)). |
| [`voice/`](voice/) | Voice call system prompt, turn rules, resume context, and call summary/transcript prompts. |
| [`memory/`](memory/) | Long-term memory dreaming, screening, and natural-language memory editing prompts. |
| [`persona/`](persona/) | Six multilingual assistant persona presets (`balanced`, `concise`, `candid`, `explanatory`, `warm`, `playful`) across 12 workbench locales with `meta.json` and `greetings.json`. |
| [`classifiers/`](classifiers/) | Lightweight classification and ranking prompts (inbox triage/clustering, thread title generation, skill/history ranking, handoff report hold). |
| [`channel-hints/`](channel-hints/) | Per-turn dynamic context hints for IM channels, attachments, shared conversations, guest sessions, and outbound messages. |
| [`connectors/`](connectors/) | Connector-bundled built-in skills (including [`github-connection/SKILL.md`](connectors/github-connection/SKILL.md)). |

## Third-Party Attributions

Several skills under [`builtin-skills/`](builtin-skills/) are adapted from open-source skill collections. See the `Skill collections` section of the repository [`NOTICE`](../NOTICE) for full attributions and license texts.
