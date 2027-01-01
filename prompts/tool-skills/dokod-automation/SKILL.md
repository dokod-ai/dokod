---
name: dokod-automation
description: In a dokod session, look up, create, or change scheduled and GitHub-event automations, and pause, run now, or permanently delete a plan. A one-time immediate task alone does not need a persistent automation.
---

# Managing automations

Find the `automation` domain tools with `tool_search` and call them through `tool_call`. The returned schema is authoritative for parameters. A temporary reminder or immediate task that is used once and only within this session does not need a persistent automation.

## Basic boundaries

- **Get the user's consent before any change**: you must have the user's explicit consent before you create, change, or permanently delete an automation. When the user asks only to create one, do not also run it as a trial.
- **Do not wake the Workspace**: queries and configuration do not start the Workspace. If capturing an attachment from a running Workspace fails, state truthfully which files are missing.
- **The prompt must be self-contained**: state the input sources, the goal, the allowed side effects, and where to deliver, so that it can run on its own without the current conversation's context. When the user wants the result sent to their own IM private chat, name the channel in the prompt. If you do not, the result stays only in the run's conversation.
- **Check before you report that it is in effect**: after a create or update, check the returned `sync_state`, `next_runs_at`, and `next_runs_error`, and distinguish "the definition was saved" from "schedule sync failed". When the result is not confirmed, look it up with `automation_read` first. Do not claim an automation by a matching name or create a duplicate blindly.
- **Output references unchanged**: in a session that supports references, put the `markdown` field that the tool returns (with its `mention://automation/` link) in the reply body unchanged, not in a code block.

## Scenarios and calls

### 1. List automations, read details and run history

```text
# Use list to find existing automations. Before you change a definition, you must get it first for the latest revision.
automation_read(action="list")
automation_read(action="get", automation_id="<id>")
automation_read(action="runs", automation_id="<id>")
```

### 2. Create an automation (`create`)

```text
# RULE: execution_mode defaults to main (runs in the assistant's main conversation). Use project when it needs its own project Thread.
# RULE: publish_to_inbox defaults to false. When the user wants daily reports, summaries, or alerts delivered to the Inbox, you must set it to true explicitly.
automation_write(
  action="create",
  title="Weekday morning report",
  prompt="...",
  execution_mode="main",
  publish_to_inbox=true,
  triggers=[
    # One of the four, or a combination: cron / interval / once / github
    {"type": "cron", "cron": "0 9 * * 1-5", "timezone": "America/New_York"},
    {"type": "interval", "every": 30, "unit": "minutes"},
    {"type": "once", "once_at": "2026-05-01T09:00:00Z"},
    {"type": "github", "event": "pr_ready", "repository": "owner/repo"}
  ]
)
```

### 3. Change (`update`) and pause or enable (`set_state`)

```text
# RULE: update changes only the fields the user asked for, and you must pass the expected_revision you just got from get.
# But triggers and attachments, once passed, replace the full list (to change one trigger, send the other triggers back too and keep the existing id values; attachments=[] clears the attachments).
automation_write(
  action="update",
  automation_id="<id>",
  expected_revision="<revision>",
  title="New title"
)

# To disable temporarily or resume, use set_state. Do not delete.
automation_write(action="set_state", automation_id="<id>", state="paused")
```

### 4. Run now and delete permanently

```text
# RULE: Call this only when the user explicitly asks to run it once right now. It queues a real run and may have external side effects.
automation_run(automation_id="<id>")

# RULE: You must have the user's explicit confirmation before a permanent delete. To only pause, use set_state.
automation_delete(automation_id="<id>")
```
