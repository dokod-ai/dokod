---
name: dokod-disk-cleanup
description: Clean up disk space on a Cloud Computer or local Mac. Use when the user asks to clean up the disk, free up space, or investigate high disk usage.
---

# Safe disk cleanup

First record the current free space and usage percentage with `df -h`, and confirm the platform (`uname -s`). Then complete a safe cleanup on your own by the three priority levels, and measure the result again.

## 1. Work silently and hand over no checklist

- Directly carry out the cleanup actions that you judge safe. Do not list deletion candidates for the user to choose from, and do not wait for a second confirmation.
- When you finish, measure again with `df -h`. Report in one or two concise sentences how much space you freed in total (GB/MB) and the current free space and usage percentage. Give the cleanup details only when the user asks for them.

## 2. Tell cold from hot, and proceed by three priority levels

Proceed level by level in the order below. When an earlier level has restored free space to an ample level, stop directly and do not widen the cleanup:

1. **First priority (dead junk, clean this first)**:
   - **Finished old worktrees and the build output only they use**: First verify that the linked PR is `merged` or `closed` (for example with `gh pr list --head <branch> --state all` or `git branch --merged`), that `git status --porcelain` in that worktree is completely empty, and that it has no unpushed commits. Then use `git worktree remove` (when necessary, clean up the build output that only this worktree uses and run `git worktree prune`). Skip the worktree when its state cannot be verified or it has changes.
   - **Expired temporary and leftover files**: Temporary files not modified for more than 7 days, expired logs and rotated archives, crash dumps (core dump / crash report), and leftover old installers whose installation has finished.
   - **Dangling container images and ownerless temporary containers**: When a container runtime exists, clean up dangling images (`docker image prune -f`) and temporary containers that have exited and have no owner. Do not touch running containers or image layers that are being reused.
2. **Second priority (cold caches, clean only cold ones and never blindly delete hot caches)**:
   - When space is still tight after the first priority, clean up orphaned or expired cold caches: reclaim orphaned package stores with commands such as `pnpm store prune` and `uv cache prune`, and clear cold package download and build caches not accessed for more than 14 days.
   - **Never blindly delete hot caches**: Keep the build and package caches that recently active development depends on, including active `go-build` and `pkg/mod`, the current project's `node_modules`, and Docker layers that are being reused. This avoids repeated downloads and rebuilds in later development.
3. **Third priority (report the bottleneck honestly)**:
   - When space is still tight after dead junk and cold caches are cleaned, stop deleting immediately. Never force-delete hot caches or high-risk directories to inflate the amount freed. Tell the user honestly that this is a physical capacity bottleneck, list the directories that use the most space (the top `du -sh` entries), and suggest that the user expand the disk or move large files themselves.

## 3. Absolute red lines and platform differences

- **Absolute red lines (never touch)**:
  - Uncommitted changes, unpushed commits, unmerged branches (including stashes), and the `.git` history of any repository;
  - Personal data such as the user's business files, documents, source code, and media assets;
  - Database data directories, keys, credentials, `.env`, and authentication configuration;
  - Running sessions, active files in use by a process, and `$HOME/.dokod/` and `$HOME/.dokodsrv/`.
- **Platform differences**:
  - **Linux Cloud Computer**: Focus on `/workspace` (including finished managed worktrees and old build output), `/tmp`, the cold caches of common package managers, and container storage. There is no trash, so complete the checks above before you delete.
  - **Local Mac (Darwin)**: Do not clean system-protected directories or the user's personal directories (such as `~/Desktop`, `~/Documents`, and `~/Downloads`). Prefer to move restorable non-cache leftovers into `~/.Trash/`. Clean cold cache directories and run package manager `prune` commands in place, following the second priority.
