# 云电脑

A Cloud Computer is the user's cloud Linux machine: its sandbox, its Workspace (addressed by the computer ID), and installed Agents.
Connectors and Skills are account-level and shown under Extensions.

`contract.ts` owns `IComputers` (computer selection, account connectors, GitHub
connection, and account skills) and `IConnectorGuidance`. `composition.ts`
registers both Account-scoped services. `presentation.ts` exposes
`ComputersPage`, `ConnectorsPage`, `ConnectorGuidanceDialog`, and
`ConnectorRequestCard`. Navigation opens `ComputersPage` at
`/computers`.

The Agents & Computers page (`/computers` and `/workspaces`) is
`UnifiedAgentWorkspacePage`. `ComputersPage` owns its Agent state and hands the
Workspaces module what it renders: each computer carries its own Agent cards
(`AgentCard`), followed by an `InstallAgentFlatCard` when an Agent can still be
installed there; a computer with no Agents of its own that can already use
shared ones offers install as a header action instead. Either one opens
`InstallAgentDialog`, which lists the installable Agents and routes each one with
`resolveCloudInstallRoute`: with no Cloud Computer it creates one in the
account's work region (shown in the dialog), with a Cloud Computer that lacks the
Agent it installs there directly and closes the dialog, and when every Cloud
Computer already has it the row expands inline to confirm creating a new
computer. A collapsible local section
(opened by `?action=install-local`) is a coming-soon placeholder; Agents run only
on Cloud Computers. `?action=create` opens `NewComputerDialog` to create a Cloud
Computer with chosen Agents. Computer management (list, rename, add cloud or local, and
delete with Router migration protection) belongs to the Workspaces module
(one computer addressed by `?computer=<id>`).
`AgentConfigDrawer` keeps model sources and official sign-in in a centered modal
dialog. Each `AgentCard` keeps upgrade, failure retry, and uninstall in its
action menu, while Agent configuration, official sign-in, upgrade, retry, and
removal retain their existing owners and offline wake confirmation. Opening the
page is a passive read; offline reports remain the last known facts, and a
missing snapshot is never treated as a successful observation. Focusing an Agent
from another surface spotlights its card.

## Connectors

The searchable directory (dokod's built-in connectors and dynamic Composio
connectors) comes from dokod's `/v1/connectors/directory` API; Web does not
distinguish the two. The featured section is ordered per locale by `featuredConnectorOrder` in
`domain/connector.ts`, with its directory entries fetched via
`FEATURED_CONNECTOR_KEYS` alongside the overview. Account-level
enablement comes from `/v1/connectors/account`. None of these reads or account-level
enable/authorization intents touch or wake a sandbox. OAuth authorization begins
via `POST /v1/connectors/account/{key}/authorizations`, the user follows the returned link,
and an explicit verify asks the Server to check the provider. Disconnecting warns
that every computer loses access. When the deployment disables Connectors the page
says so instead of showing an empty state.

## Skills

Extensions → Skills lists the Skills the user installed on the account
(`/v1/skills`). Importing a ZIP or folder uploads the archive and creates the
account Skill; there is no per-computer install and no visibility switch: every
installed Skill loads for both the assistant (router) and ordinary threads
(task). Computers align their local copies themselves (aligned by each computer runtime); the page never reads a computer's
files, and Skills an Agent writes into its Home are not shown.

The Skill Market tab beside My Skills lists what operators offer
(`/v1/skills/market`), read when the tab is opened. Installing copies the Skill
into the account, enabled. `marketSkillId` on an account Skill records that
install: it puts the market mark in My Skills and the installed state on the
market card, and is never inferred from a directory name. Skills are turned off
and deleted only in My Skills.

## Activation

Every read and every Connector or authorization intent stays on dokod's API.
Market reads go through the server and do not touch a sandbox or
record activity. Opening the page, switching Cloud Computers or tabs, refreshing, and
following a pending action never ensure, resume or renew a sandbox, and do not
record user activity. A computer that is not running shows its last reports and has
no action in progress. Computer operations wake that computer through the Server only
after the user confirms while it is offline. The page has no standalone start action.
