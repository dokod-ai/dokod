---
name: dokod-computer-use
description: On the owner's own Mac (a local Workspace), build Xcode / iOS projects, and view and operate desktop or mobile GUI apps (macOS apps, iOS Simulator). Use to build and verify desktop/iOS apps or to operate GUI tools that lack a CLI/API. For command-line-only work or environment setup use dokod-environment. For web tasks use the dokod Browser.
---

# Computer Use

Computer Use is available only when the current Workspace is the owner's own Mac (a local Workspace). This Mac has the [agent-desktop](https://github.com/vercel-labs/agent-desktop) driver built in. Run all the commands below directly in the Workspace shell, and view screenshots with your file-reading capability.

## Check the environment

- **Check before you act**: run `uname -s` and `command -v agent-desktop` in the Workspace. If the system is not `Darwin` or the command does not exist, tell the user directly that the current Workspace does not support Computer Use. Do not install a driver yourself or switch to another way of controlling the GUI.
- **Command channels**: use `xcodebuild` and `xcrun simctl` to build and test, and `agent-desktop ...` to operate the interface.

## Desktop interaction and iOS pitfalls

- **Built-in documentation**: on first use, run `agent-desktop skills get desktop` and then `agent-desktop skills get platform`, and follow that documentation, which matches the installed version.
- **Screenshots and physical input**: rely mainly on `snapshot` text. When you need to confirm a visual result, write the screenshot to a file and then read it. The user has already authorized physical input in the current Workspace: when background input is refused (for example, it returns `POLICY_DENIED`), do not ask, and retry directly with `--headed`.
- **iOS Simulator specifics**: when an input field supports `SetValue`, prefer `agent-desktop set-value <ref> <text>` and verify with `snapshot`. When you must send keyboard events, first focus the Simulator window and the input field, then type key by key with `--headed press` (`--headed type` times out easily). When you only need to capture the Simulator screen, use `xcrun simctl io booted screenshot <file>` directly, which needs no screen recording permission.
