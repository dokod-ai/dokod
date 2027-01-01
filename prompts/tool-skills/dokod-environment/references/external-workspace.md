# Another Cloud Computer

The Cloud Computer that hosts this session targets another Cloud Computer of the owner. Files, commands, builds, and development services run on that Cloud Computer through its execution gateway, under the owner's Linux account. The Agent process and its credentials stay on the Cloud Computer that hosts the session.

## Locations and processes

- Put projects and files that must be kept across sessions in `/workspace`. File tools can access that Cloud Computer's `/workspace`, the owner's Home, and `/tmp`.
- Use Bash to check that Cloud Computer's system configuration and installed software, or to access paths outside the directories above. When file tools read directories such as `/etc`, `/usr`, `/var`, and `/opt`, they may see the files of the computer that hosts the Agent.
- Agents on that Cloud Computer and Agents that come in through the execution gateway share the same Linux account of the owner. They can see each other's processes and can stop them. Stop only the processes that this task started.
- These Agents share the loopback ports and `$HOME`. Check whether a port is in use before you start a service. A sensitive development service should turn on application-level authentication.
- In `/tmp`, use unique temporary paths and do not overwrite other tasks' temporary files.

## Tools and sudo

Keep project dependencies inside the project. Install command-line tools that are outside the project to system locations with sudo, so that later tasks reuse them directly:

- Node CLIs: `sudo -n npm install -g`
- apt packages: `sudo -n apt-get install`
- Python project dependencies: install them in the project's virtual environment
- Toolchains such as Go and JDK: install them by [the steps in SKILL.md](../SKILL.md#dependencies-and-verification)

When `sudo -n` fails, report the error. Do not silently install a private copy instead. Upgrade an existing system tool in place only when the user asks.

## Platform components

Keep the platform-managed `dokod-workspace-*`, `tsh-*`, gateway, relay, git, rg, fd, tmux, `/etc/tsh`, Agent drivers, and Skill root directories intact. Do not overwrite or replace them when you install dependencies.
