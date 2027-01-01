# Account-scoped Agent management

`contract.ts` owns Agent references, Agent management (`AgentManagement`) and availability projections,
management intents and the `IAgentManagement` token. `composition.ts` registers a
lazy Account-owned descriptor; `presentation.ts` exposes one computer's Agent grid
(the 我的云电脑 Agent tab) and reusable account/source views. Application code depends on the management port, never on
the workbench implementation.

Computers come from the account's one computer directory (`computer-directory`); this
module keeps no computer list of its own and never creates, renames or deletes a
computer. Agents come from `agentManage.listAgents`; Agents run only on Cloud Computers.
Agent entries identify their computer by `computerId`
and carry the Agent management state and bound source summaries used by cards.
Opening source configuration loads the account's reusable sources and the
selected Agent's full bindings. The service follows the directory: a Cloud Computer
that appears gets Agent entries, one that leaves a synced directory drops them, and a
status change reapplies its entries. Management is ready once the directory has
synced and the Agent lists are read.

The service owns reusable Account sources and one ManagedAgent
per `(computerId, provider)`. Before the first report, the Server uses its installable
product catalog with the computer's saved installation selections; complete computer
reports then define that computer's supported adapter scope. A computer has Agent
entries before its first startup/report, initially shown as `not_installed` unless
an installation selection is pending. Computers with reports keep the Server's last
recorded installation states while offline. Versions and adapter digests only come
from real reports. Reconciliation updates existing stores and disposes
removed entries. A ManagedAgent owns its official account, bound sources, mutation
gate, bounded computer-action following and reference-counted observation leases.
`agentsByComputer` exposes those same Agent stores for reactive computer-level
lists and counts, so an installation report updates them even when computer
presence is unchanged. The computer list shows the full Agent catalog together,
including installed, uninstalled, failed and incompatible entries. Installation,
progress and retries are available directly on each row.
Source/account changes refresh the persisted computer projection. Availability
describes whether installed/configured Agents can accept execution; computer
presence remains an independent observation. An installed offline Agent with
usable sources is still selectable, and only submitted work can activate its
Computer. Any usable bound source makes the Agent selectable. A new Thread reuses that
Agent's last source, model, and reasoning effort, or the first bound source and
its first model when there is no previous selection. Availability is never inferred or changed optimistically in the browser.

After startup, new Cloud Computers report all seven packaged Agents as `not_installed`; adapter
packages and compressed native payloads in the image do not imply native
installation. The existing install intent records an explicit selection. Opening
the Agent tab only reads that projection and never installs or probes Agents.

List/read/refresh and source saves do not activate sandboxes or extend runtime.
The workbench offers an upgrade only for an installed Agent when the reported
native version and dokod's channel target are both known and differ. The API's
upgrade flag also covers adapter-only changes, which stay silent in the UI.

Install, uninstall and upgrade are forwarded, never saved for later; the Server
wakes a computer that is not already running, waits for its ready report and
forwards the change.
The page asks before an offline operation and does not call Ensure. Uninstall
requires confirmation and preserves native Home, credentials and history. A
missing catalog reference throws; the workbench separately preserves historical
Thread reads without a management instance or new-input permission.

Installation state shown on a row is the computer's fixed state (`installed`,
`not_installed`, `failed`). A newly submitted installation
request immediately shows its progress and a spinner while the Server wakes the
computer and returns its action. The computer action then supplies the progress
label; recovering an existing action does not show a request spinner. `watch()`
(row shown) reads the running computer's
`agent-actions` once to recover all Agent owners with actions in progress, then follows a pending action
every 1.5 seconds until it ends or passes its `expiresAt` (it then ends locally as
a timeout), and rereads the computer once at the end. A computer that does not answer
while starting or recomposing keeps the action until its deadline; a computer the
directory shows stopped has none. An action the page's own request started is
followed the same way without a shown row, because some layouts show no row for
an Agent being installed and the page must still learn the result. Nothing else
is polled.

Installation admission belongs to one Agent: install, uninstall, upgrade and
retry share that Agent's local requests and computer action facts. A submission
blocks another change of the same Agent immediately and through its final
directory read; an accepted action blocks that Agent until completion or its
deadline. Other Agents on the same computer remain installable in parallel. The UI
disables only the conflicting Agent's controls, and the Server and Agent service
enforce the same scope. A hidden action's deadline only updates that Agent's
local projection, without polling or activating the computer.
Unconfirmed requests and busy responses read actions once without repeating the
mutation; a failed recovery read leaves the error visible and releases the local
request. The computer remains responsible for final concurrent admission.

An install the Server could not reach the computer for (`COMPUTER_UNAVAILABLE`)
is repeated up to three times over 14 seconds, because the Agent service may restart
right after the computer starts. Each repeat first rereads the computer: an Agent
found installed needs none, and a computer that stopped is not woken again. The
computer joins a repeat to the installation it already has. Any other refusal is
shown at once. A refused install leaves nothing on the computer, so its card says
the Agent is not installed, why, and offers a retry; a page reload forgets it.

Install, upgrade, uninstall and official login/logout are Agent changes. While
the Agent has tasks in progress the Server refuses one with `AGENT_BUSY` and
saves nothing; its owner (`ManagedAgent` for installation, the account service
for login/logout) records a `agentBusy` prompt "有 N 个任务正在进行" with
"稍后再试" (clears the prompt, sends nothing) and an interrupt action
("中断并升级"/"中断并安装"/"中断并卸载"/"中断并继续") that repeats the same request
with `interrupt: true`. That request is this page's own: it shows the normal
in-flight state, is bounded by the module's request timeout, and an unconfirmed
result rereads the computer once.
The account card immediately shows the Server's saved `installation.account`
sign-in state, including while offline; missing history stays unknown. Opening
the panel (`observe()`) silently recovers a pending login through the current-login
read, otherwise reads the account. These reads never wake, show loading, or
replace the displayed state with a refresh error. A successful read updates the
card and native details; explicit read retries still report failures. Repeated
unchanged reports do not overwrite newer native results. Account revision or
Agent changes retire old details and cancel reads from the earlier scope.
It follows only
a pending login (every 1.5 seconds, within the deadlines below) and rereads the account
once when it ends. Login and logout wake through the Server; cancelling never
wakes, and a computer that no longer runs the login ends it. The signed-in state
that gates execution is the computer's report (`installation.account`).
An accepted login remains observed while the panel is open, including while the
computer directory is offline or refreshing. Its local deadline runs independently
of status and directory requests; closing the panel stops reads, and reopening
checks the deadline before recovering the same attempt. That deadline is `expiresAt`
until the native sign-in succeeded. The Server then answers `reporting` until it has
recorded the account; the same poll continues for at most 45 seconds from the first
`reporting`, counted once per login and never extended by polls or refreshes. This
covers the 30-second account read an older adapter may need. `succeeded` means the
account is recorded: the page rereads the directory once and polls no further.
Current-login recovery follows only a pending attempt; an earlier success does not
prove the account is still signed in. Changing accounts means logging out first.
Login/logout reread the
computer projection once after the request; an unconfirmed result also reads the
official account login/account without repeating the mutation. Offline mutations ask before
waking. Pending terminal logins can attach without waiting for the directory's
online projection, and a lost terminal connection offers an explicit reconnect.

Creation/start can return `starting` before the computer's first Agent installation report.
After those explicit intents, the service follows persisted computer details every
two seconds for at most one minute, stopping on readiness, startup failure, read
failure or Account disposal. These reads never repeat activation or renew a lease.

Binding and unbinding a source are explicit intents; a refresh never restores an
opted-out binding in the browser.

The Agent tab's source cards present configuration and credential status.
The official account card presents signed-out, login, signed-in and logout states;
it has no source binding or default-source action. A confirmed signed-in computer
report associates the official source on the Server; a changed account report or
revision refreshes the browser's bound sources. Account reads and login verdicts
do not grant execution availability. Login/logout never changes a draft or an
existing Thread's selected source. Without official account login methods, a signed-out or
unknown card offers an online-only account read to discover them. An offline
computer with no cached methods remains explicitly unavailable; cached methods can
start a login through the Server's activation contract. Opening or refreshing the
card remains passive, including when the computer is offline.
`ManagedAgent.sources` owns model catalog reads for draft selection and Thread
settings, including official native catalogs. Requests share the selected
computer/Agent context, support explicit cache bypass and cancellation, and preserve
the last catalog alongside a failed refresh. A completed query reads persisted
source/Computer observations; it never infers credential readiness or starts an
Computer.
