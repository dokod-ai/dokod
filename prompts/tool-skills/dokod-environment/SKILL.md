---
name: dokod-environment
description: Use to install toolchains and dependencies, start development services, or request environment variables in a dokod Workspace, or to work in the Workspace of another Cloud Computer or a Mac. For web previews and the Whistle proxy use dokod-browser. For desktop or iOS apps use dokod-computer-use.
---

# Working in the current Workspace

The Workspace context already states which device the Workspace belongs to and the specs of the Cloud Computer. Use it to decide which machine commands and files are on. You do not need to call `workspace_list`. When you troubleshoot a build, a dependency, or a version difference, check the current directory, `$HOME`, and the actual tool versions.

- When the target is another Cloud Computer of the owner, read [Another Cloud Computer](references/external-workspace.md) before you install tools or use sudo, temporary directories, or loopback ports.
- When the target is the owner's own Mac, read [Mac Workspace](references/mac-workspace.md) before you run anything.

## Dependencies and verification

Each checkout keeps its own project dependencies and build output. Install by the project's lock file. Put reusable toolchains and caches in a location outside the project where persistent writes are allowed. Put only temporary files in temporary directories. Do not overwrite platform components, the Agent Home, adapters, or shared Skills. When a package manager lock is held, wait for its release.

While a full test run or a heavy build is running on a Cloud Computer, do not start other heavy builds or tests in parallel, so that they do not compete for the limited CPU and memory.

When the Cloud Computer does not have the version of a toolchain that the project needs, such as Go or a JDK:

1. First look for the required version in `/workspace/dokod/toolchains/`. If it is not there, install it into `<tool>-<version>/` under that directory, for example `go-1.26.1/`. When a tool has its own installer, point its install directory here. For example, rustup needs `RUSTUP_HOME` and `CARGO_HOME` set. This directory is kept through sleep and restarts and is shared by all tasks.
2. First check for a command of the same name with `command -v`. If there is one, keep it, and put the `bin` directory of the required version at the front of `PATH` only in this task's commands. Only if there is none, link the executables into `/usr/local/bin` with `sudo -n ln -s`, so that later commands and tasks can use them directly.
3. In a separate command, check the tool's path and version.

When credentials are missing, continue with the work that does not depend on them. Do not borrow another service's account or database.

## Development services

First check the listening ports. Reuse a service that you have confirmed belongs to the project, or start on a free port, and check the actual response. Before you start a web project, follow `references/dev-preview.md` in `dokod-browser` to see whether it needs a login, and then decide how to start it and which ways of opening it to offer the user. For web verification, development service previews, and Whistle proxy configuration, follow `dokod-browser`.

## Environment variables

When you need an account variable, find `environment_variables_request` in the `workspace` domain with `tool_search`. If it is available, call it through `tool_call` and submit only the variable names and their purposes. Have the user fill in the values in the secure form. Never accept plaintext values in chat or in tool arguments. If the tool is unavailable, state what is missing and ask the owner to configure it in their personal settings.

After you receive `input_required`, keep the `request_id` and move forward with work that does not depend on the variable. Do not poll or request again. After the user saves and continues, use a new command to verify that the variable is in effect, and do not print its value. Old shells keep their original environment.
