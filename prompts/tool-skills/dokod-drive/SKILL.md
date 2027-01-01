---
name: dokod-drive
description: In a dokod session, find, read (including mention://drive-item/ references), save, and organize personal Drive files and web links, or save session attachments and Workspace files as reusable versions. For a temporary delivery in this turn only, use a file link directly. For notes to the owner or publishing results, use dokod-inbox.
---

# Managing the personal Drive

Find the `drive` domain tools with `tool_search` and call them through `tool_call`. The returned schema is authoritative for parameters. Save to Drive only when something must be reused across sessions, keep versions, or be organized long term. For a temporary delivery in this conversation turn only, use the current host's own way of delivering files.

## Basic boundaries

- **Do not wake the Workspace**: `drive_list`, `drive_read`, `drive_organize`, and writes that do not come from the Workspace never activate the sandbox. `source.type="workspace_file"` captures only from a running Workspace. When the Workspace is paused, state truthfully that the file cannot be captured.
- **Do not claim an item by a matching name**: the same name does not mean the same item. Before you act, check the folder, the `kind`, and the current `version`.
- **Handling `DRIVE_RESOURCE_IN_USE`**: first check the returned `item_id` with `drive_read(action="get_metadata")`. Deliver it as current content only when `is_current_revision` is true and the item has not been moved to the trash. If it matched an earlier version or an item in the trash (with `trashed_root_id`), you must say so separately.
- **Check first when the outcome is unclear**: when a write times out or its result is not confirmed, look it up first with `drive_read(action="get_metadata")` or `drive_list`. Do not create a duplicate blindly.
- **Output references unchanged**: in a session that supports references, put the `markdown` field that the tool returns (`[name](mention://drive-item/<id>)`) in the reply body unchanged, not in a code block.

## Scenarios and calls

### 1. Find items and list folders

```text
# RULE: To list a folder's children, pass parent_id (omit it for the root). To search the whole Drive, pass query / kind / content_source_type. The two cannot be mixed.
drive_list(parent_id="root")
drive_list(query="Q3", kind="file")
```

### 2. Read metadata, content, and download links

```text
# RULE: Pass either item_id (which can come from mention://drive-item/<id>) or an absolute path (starting with /), never both.
drive_read(action="get_metadata", path="/Reports/Q3.pdf")
drive_read(action="read_content", item_id="<id>")

# RULE: For a binary file, use get_download_url to get a download_url that lasts 5 minutes, and save the file to a new path with what the current environment can do. Never treat the temporary address as a permanent link.
drive_read(action="get_download_url", item_id="<id>")
```

### 3. Save a new file and submit a new version

```text
# RULE: save_file adjusts the file name automatically when the name is taken. Check the returned renamed and report the actual path to the user.
# When source.type="resource", you must pass the top-level name explicitly.
drive_write(action="save_file", parent_id="root", source={"type": "workspace_file", "path": "out/report.pdf"})

# RULE: update_file submits a new version on the existing item (the ID and references are kept). The source must match the existing item's content_source_type.
drive_write(action="update_file", item_id="<id>", source={"type": "workspace_file", "path": "out/report.pdf"})
```

### 4. Create folders, rename, move, and move to the trash

```text
# RULE: create_folder / rename / move return DRIVE_NAME_CONFLICT when the name is taken (they do not rename automatically). trash can be undone. There is no tool for permanent deletion.
drive_organize(action="create_folder", parent_id="root", name="Reports")
drive_organize(action="move", item_id="<id>", parent_id="<folder_id>")
drive_organize(action="trash", item_id="<id>")
```
