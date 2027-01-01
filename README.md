# dokod

**Run Claude Code, Codex, Grok Build and Antigravity from one chat, on your own computer and in the cloud. Use it on the web, Mac, Windows, iOS and Android.**

Send several jobs in one message. dokod's assistant turns them into separate tasks, picks an agent and a computer for each, and reports back in the same conversation. It runs the original agents, signed in with the subscriptions you already pay for, and an agent on one computer can work on a project that lives on another.

**Get dokod:**

- [Web](https://app.dokod.ai)
- [Mac](https://dokod.ai/download/mac) (Apple silicon, macOS 14+)
- Windows
- [iOS](https://testflight.apple.com/join/Rr96bFP8) (public beta, requires TestFlight)
- [Android](https://dokod.ai/download/android) (APK)

* [Website](https://dokod.ai)
* [FAQ](https://dokod.ai/#faq)
* [Discord](https://discord.gg/5CGpY3y6Vt)
* [X](https://x.com/dokod_ai)

![Illustration: at ×32 speed, one dokod chat box sends tasks to two cloud computers and two local computers. Agents on each computer work on many tasks at once, and finished work fills a conveyor belt](.github/readme-hero.png)

> **What is open source here:** the web app, the Mac app, the client SDK and the assistant's prompts, under MIT. The Windows, iOS and Android apps are not in this repository. The backend is not open source yet and is hosted by dokod, so this repository alone is not enough to self-host. We plan to open-source it next and are cleaning up the code and microservices now. [Details below](#what-is-open-and-what-is-not).

## What you can do with it

Paste something like this into the chat:

> Fix the checkout dialog that gets cut off on small screens. Add timeout tests for the payment API. Find out why last night's duplicate-charge alert fired, but don't change any code for that one.

You get three tasks, each with its own conversation you can open and steer. In a Git project, each task gets its own branch and worktree by default.

- **Have one agent check another.** Ask Claude Code to write the refund flow and Codex to look for a way to refund twice, on the same uncommitted changes.
- **Use an agent where it isn't installed.** Codex is signed in on a cloud computer and the Xcode project is on your Mac. Codex edits the files and runs the build on the Mac.
- **Leave with work half done.** Say "continue on another computer". Unpushed commits, staged and unstaged changes and new files move too. The repository needs a reachable remote and no unresolved merge conflicts. Files ignored by Git, such as `.env` and `node_modules`, stay behind.
- **See the page, not just the test result.** Agents click through pages in a real browser and send back screenshots or a recording. At a CAPTCHA or 2FA prompt, you take over the same tab, then hand it back.
- **Keep going from your phone.** Send a task from the iOS or Android app, check the screenshots that come back, or call the assistant and decide by voice.
- **Start work from other tools.** Message the assistant in Slack, Telegram, Discord or Lark/Feishu, or start a task from a GitHub label, a failed CI check or a schedule.

Connecting your own Mac or Windows computer and running agents on it is free. Cloud computers are paid. See [pricing](https://dokod.ai/pricing/).

## Your computer and the cloud, working as one machine

An agent in the cloud can edit the project on your Mac or Windows computer, and an agent on your computer can run its tests in the cloud. With remote desktop, the agent is still tied to the machine it runs on. With SSH or an MCP wrapper, commands run remotely, but the agent's own file tools still open local files. dokod redirects both, underneath the original agent. The agent binary is not modified.

```mermaid
flowchart LR
  subgraph A["Computer running the agent"]
    agent["Claude Code, Codex, ..."]
  end
  subgraph B["Computer with the project"]
    files["Project files"]
    shell["Shell, compilers, tests"]
  end
  agent -- "file reads and edits, through a mount" --> files
  agent -- "whole commands" --> shell
  shell -- "output and exit code" --> agent
```

The hard part is hiding the network in between:

- **13 file requests become 1, and a read drops from 727 to 97 ms.** One file read in Claude Code also checks parent folders and nearby project files, and each check is a trip across the network. dokod sees which file the tool is about to open and fetches everything in one batch before it runs. *(Claude Code in a Linux VM reading a file on a Mac, 47 ms of added latency, median of 5 runs.)*
- **Search 41 MB of source, send back 16 KB.** Whole commands run on the computer that has the files. Pipes, temporary files and variables stay there too, and only the output crosses the network. *(Searching the React repository for `useEffectEvent(`: 7,353 files, 116 matches.)*
- **64 writes become 1 request.** Consecutive writes are held back and merged, then flushed when the file is closed or synced, or when something needs to see the new content. *(Linux to Linux, 4 MiB of sequential buffered writes, not counting open and close.)*
- **The network path changes twice, the connection never drops.** We blocked the direct route in the middle of a transfer, then restored it. Traffic moved to a relay and back, every numbered frame was checked byte for byte, and the service on the other end saw a single TCP connection throughout. Built on [iroh](https://github.com/n0-computer/iroh) and QUIC. *(Linux fault-injection test.)*
- **120 out of 120 reads were current after a reconnect.** A cache that outlives its connection can keep serving old files. dokod suspends the cache when the connection goes and starts from a fresh snapshot when it returns. *(Files changed on a real Mac while it was disconnected, 8 rounds of 15 reads.)*
- **Half-finished work arrives exactly as you left it.** When a task moves to another computer, staged, unstaged and new files stay separate, down to a single line that is staged in one version and edited in another. The copy is made from a private Git index, so the original checkout is not touched.

## A cloud built for agents

Installing an agent CLI on a VM takes five minutes. Keeping several of them fast and alive for hours, next to builds that want all the memory, is the real work. In the seven weeks to the end of 2026 we merged more than 140 performance changes, from the web app down to the cloud runtime, not counting CI, build tooling or the website. Some of the results:

| | Before | After |
| --- | --- | --- |
| Download before work can start on the React repository | 1,160 MiB | **58 MiB** |
| Preparing the context for each turn | 58 ms | **16 ms** |
| Database CPU to stream a 256 KiB reply | 86 ms | **8 ms** |
| Peak memory to look up a turn in a 300 MB conversation | 1,990 MB | **1,316 MB** |

- **95% less to download before the first edit.** The agent starts with every commit and the current files, and older file versions arrive in the background. Partial clones usually stay partial. Ours finishes as an ordinary repository, and dokod checks that no object is missing before it removes the last trace of the shortcut. Cloning Django went from 10.0 to 5.2 seconds. *(The same Git commands dokod uses, run on a dokod cloud computer, 3 runs each.)*
- **Turn preparation is 3.5 times faster.** Memory, model settings, tools and project context used to load one after another. Now they load at the same time, so the wait is close to the slowest one instead of the sum. *(Benchmark with simulated I/O, median of 5 runs. Model response time is not included.)*
- **Streaming that doesn't slow down as the reply grows.** Appending to one long string copies everything before it, every time. We split the reply into 4 KiB pages and only rewrite the last one, which cut the database's CPU time by about 90%. *(512 appends of 512 bytes, median of 5 runs.)*
- **A third less peak memory on very long conversations.** Claude Code's history is now searched inside a worker thread that returns just the answer, not a second copy of the whole conversation. And when memory does run out, dokod picks what goes: it watches the Linux kernel's memory-pressure signals, closes idle agents first, and keeps 336 MiB protected for the services that take tasks and report results.
- **The disk fills up, and the result still gets saved.** Final status and unsent results are written in one transaction and sent again after a reconnect. For a full disk, dokod holds back real disk blocks and releases them 64 KiB at a time. We tested it by filling the disk again before every single write, with two tasks running. All 4 writes went through.

This section describes the hosted service. Its source is not in this repository yet.

## Worth reading in the source

| If you are interested in | Start here |
| --- | --- |
| How an assistant decides what to delegate, to which computer, and when to report back | [`dokod-router.md`](prompts/session-policies/dokod-router.md) and [`classifiers/`](prompts/classifiers/) |
| Long-term memory that doesn't turn every remark into a rule. A preference normally has to come up in two separate sessions before it is saved, and the cleanup pass may not edit settings you wrote yourself | [`memory/dream.md`](prompts/memory/dream.md) |
| Skills for code review, debugging, TDD, performance work, pull requests and browser testing | [`builtin-skills/`](prompts/builtin-skills/) and [`tool-skills/`](prompts/tool-skills/) |
| A browser shared by people and several agents. Each tab has one controller at a time, and commands queued before you took over cannot run afterwards | [`tabs/locks.ts`](desktop/src/browser/tabs/locks.ts) and [`cdp-relay.ts`](desktop/src/browser/cdp/cdp-relay.ts) |
| Running a Linux VM on a Mac with Apple's Virtualization.framework, including VPN, proxy and sleep/wake handling | [`agent-host/`](desktop/agent-host/README.md) (Go) |
| Streaming a remote tab as video, then laying a sharp PNG over it once the page stops moving | [`remote-tab/`](web/packages/remote-tab/exact-picture.ts) |
| Speech recognition and Office file previews that run in the browser | [`voice-input/`](tools/voice-input/) and [`office-preview/`](web/packages/office-preview/README.md) |

Several skills are adapted from other open-source collections, credited in [`NOTICE`](NOTICE).

## What is open, and what is not

| | Status |
| --- | --- |
| Web app, website, Mac app, background service, VM host, built-in browser | Source here, MIT |
| TypeScript SDK, API contract snapshots, prompts and skills | Source here, MIT |
| Workspace service, command gateway, network tunnel and agent VM image used by the Mac app | Prebuilt downloads on `ghcr.io/dokod-ai`, source not published |
| Windows, iOS and Android apps | Not in this repository |
| Backend: accounts, task scheduling, cloud computers, realtime service | Hosted by dokod, not open source yet. Planned next; code and microservices are being cleaned up |

You can read, modify and build the clients in this repository. They connect to the hosted service at `app.dokod.ai` by default. You can point them at another server, but this repository doesn't include one. Cross-computer file access and command execution depend on the unpublished components above.

## Before you connect your local computer

Mac and Windows computers connect the same way:

- **Signing in connects it.** The first time you sign in to the desktop app, that computer is added to your account as one agents can use.
- **Agents work on your real files.** They read and edit project files and run commands on the computer itself, not in a sandboxed copy.
- **Agents you already have are left alone.** On first setup, dokod looks for supported agents on your computer and installs its own separate copies. Your existing logins are not copied, so you sign in again from the web app or desktop app.
- **Some data leaves your computer.** Conversations are stored in dokod's cloud. File contents an agent reads and the output of its commands become part of the conversation and may be sent to the model provider you chose. See the [privacy policy](https://dokod.ai/en/privacy).
- **Quitting the app doesn't stop the background service.** Signing out does, and takes the computer offline.

On a Mac:

- **The VM does not sandbox your files.** Agents you install through dokod are Linux versions running in a VM, but their file access and commands happen on the Mac itself, under your macOS account. macOS still controls access to protected folders. Normal tasks don't need Full Disk Access.
- **There is no uninstaller yet.** Sign out, quit, and delete `dokod.app`. Then delete `~/Library/LaunchAgents/ai.dokod.mac.daemon.plist`, `~/Library/Application Support/ai.dokod.mac` (which includes the agent VM's disk) and `~/Library/Application Support/dokod`. This removes local data for every dokod account used under your macOS user, including files the built-in browser downloaded, so back up anything you need first. The default project folder is `~/dokod`. Check it for your own work before removing it.

## Run it locally

You need Node.js 24+, pnpm (version pinned in [`package.json`](package.json)) and Python 3.9+.

```sh
git clone https://github.com/dokod-ai/dokod.git
cd dokod
corepack pnpm install --frozen-lockfile --ignore-scripts
pnpm run dev:web
```

Open `http://127.0.0.1:8080/workbench/`. This is enough to work on the interface, but your dokod login doesn't carry over to `127.0.0.1`. To develop against a signed-in account, follow the proxy setup in [`web/README.md`](web/README.md).

Checks for the web app and client packages:

```sh
make verify-clients
make verify-web          # checks and production build
make verify-web-worker   # needs the build from verify-web
make verify-web-tests
```

The Mac app has its own workspace. On an Apple silicon Mac with Go 1.24+ (it downloads the newer toolchain that `agent-host` needs) and Xcode Command Line Tools:

```sh
make build-auth
(cd desktop && pnpm install --frozen-lockfile)
make verify-desktop-source
```

To package the app, see [`desktop/README.md`](desktop/README.md). For every other check, see [`AGENTS.md`](AGENTS.md). Several of the READMEs in subdirectories are in Chinese.

## Repository layout

| Directory | Contents |
| --- | --- |
| [`web/`](web/README.md) | Web app, live browser view, website, UI system, file previews |
| [`desktop/`](desktop/README.md) | Mac app (Electron), background service, VM host, built-in browser |
| [`clients/`](clients/README.md) | `@dokod/sdk`, `@dokod/auth`, `@dokod/telemetry` |
| [`prompts/`](prompts/README.md) | Assistant policies, skills, memory, voice and persona prompts |
| [`contracts/`](contracts/server/README.md) | API, realtime event and tool contract snapshots |
| `deployment/web-worker/` | Cloudflare Workers that serve the web app and website |
| `tools/` | Asset caching and voice-input tooling |

## Contributing

Bug reports and feature requests are welcome in [Issues](https://github.com/dokod-ai/dokod/issues). We don't accept outside pull requests, but you are free to fork. See [`CONTRIBUTING.md`](CONTRIBUTING.md) and the [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). Report vulnerabilities privately as described in [`SECURITY.md`](SECURITY.md).

[MIT License](LICENSE). Third-party notices are in [`NOTICE`](NOTICE).
