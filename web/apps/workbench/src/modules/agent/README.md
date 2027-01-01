# dokod Agent workbench

This capability owns the browser's conversation navigation, draft input and observed Thread state. Account-scoped Agent management lives in `modules/agent-management`; the workbench consumes only its contract and presentation entries. React
reads its projections and emits intents. `contract.ts` is the semantic public surface;
`composition.ts` selects HTTP/realtime adapters and registers the Account service in
the published `@dokod/infra` container. Agent and Thread owners hold cancellable
lifetimes below that Account. Presentation never creates a transport.

The controlled
composer and transcript renderer enter through this checkout's narrow GUI exports;
the dokod services use dokod's own API and persistence authority.

Interactions show the typed `InteractionForm` of
the published agent session event contract and are answered by the identities
in it: an approval or plan by `optionId`, each question by its option IDs or, when it
allows it, the user's own text.

Assistant input starts Router conversations through the assistant capability. Router dispatch provides Task Threads. The workbench opens existing Threads by ID and submits to the selected Thread. Cloud Computer and Workspace are fixed by the Thread's creation, and the working directory is relative to the Workspace root.

The Account owns one published WebSocket client. dokod summary metadata is delivered
to the Account; conversation bodies require an independently renewed page-host
lease. A Thread registers demand before its opening snapshot, then catches up via
changes. Only a complete SHA-256-verified fragment assembly reaches the Thread owner.
Assemblies are keyed by Thread/cursor/content hash, bounded to 16 MiB each,
32 unfinished/verifying groups and 32 MiB of buffered decoded payload. An explicit
payload-budget notice or a damaged/missing group recovers that observed Thread
through durable changes. Typed Account summaries never become full Thread DTOs or
advance the conversation cursor; a previously unknown Thread is fetched once by ID.
Snapshots, older-history tokens and durable-change cursors have separate meanings.
A cursor advances together with its applied entity, never on receipt of a partial
frame. Retiring observation aborts reads, releases the body lease and clears full
history; local drafts and pending command identities stay with the Account owner.

The Assistant home renders the Router conversation and the Tasks panel. The panel opens a Thread in a detail drawer, shows live Workspace activity and provides access to archive history. The command palette finds existing Threads by title or message. External links to `/workbench/tasks?thread=<id>` open that Thread from the Assistant home.

Navigation and composition use the shared ThreadRail, shell, timeline and
composer-region primitives. The composer mounts the Tiptap editor and
attachment presentation, together with its measured layout and action placement.
The model menu and model-source editor are controlled presentation extractions;
dokod still owns their API values, requests, unsaved draft and Account lifetime.
Approval and question submissions retain dokod's explicit
submit and durable request-identity semantics.

The 我的云电脑 Agent tab renders Agent details from the selected
computer's installations. It uses compact three-column provider rows and tile artwork.
Clicking a name or source summary opens a 480-pixel anchored detail popover. Each detail contains an official-account card and
one API Key card with compact bound-key rows and inline editing. Shared, unbound
API configurations are selected on demand instead of being listed as cards.
Official account login/status/logout and API configuration share this detail. API configurations belong to the Account; explicit
bindings belong to the selected computer/Agent. Binding, unbinding and
configuration saves use dokod storage without activating a sandbox.
Deleting a shared source is separate from unbinding and remains subject to server
reference checks. A partially successful source save retains its stable ID and shows
the binding failure so an explicit retry does not create another source.
The Agent tab is provided by `agent-management`. It lists all image adapters with installation state, install/uninstall actions and explicit removal confirmation. Uninstall preserves official account sign-in and conversation history. Account and source controls appear only for installed Agents; upgrades, sharing and quota controls remain outside this page.
Opening the tab suspends the selected conversation's body subscription. Account
reads are observed only while that Agent’s details or login dialog is open, and
wait for a fresh dokod computer directory on entry or refresh. A pending or
failed directory read cannot use a previous online observation to query accounts.
Account reads do not activate a sandbox; only explicit login/logout use the existing
authorized lifecycle. Device codes and authorization URLs come from the native
adapter. Terminal login relays opaque bytes through a page-owned xterm connection;
closing its window detaches without cancelling the official account login. Credentials and
terminal connection tokens are never saved by this UI. An official source's
`official_account` status describes credential ownership, not a successful sign-in.
Official account state is observed separately on the exact computer.
Login dialogs outlive popover dismissal, and closing them returns to the Agent
without cancelling the native attempt.

The Assistant draft uses Agent availability from the account directory. It restores a bound source and model where possible, then loads the model catalog without activating the Cloud Computer. An unavailable catalog leaves the selection incomplete. Assistant settings expose the model, reasoning effort and compaction threshold where supported. An observed Task Thread offers commands and Skills through the composer. Metadata reads use running targets and never activate the Cloud Computer.

Accepted-input attachments are rendered by the controlled user-message slot from
dokod's ordered persisted input blocks, including image-only messages. Access is
resolved on demand through authenticated `GET /v1/threads/attachments/{id}`. Temporary
HTTPS links stay in page memory, expire from the UI before their server TTL, and
are cleared when observation retires. Previews open in a new tab with no opener or
referrer; there is no signed-URL image embed, fake workspace path or cross-origin
fetch, so this path does not depend on Cloud Storage browser CORS. Upload success is the upload
receipt/attachment ID, independent of signing a later download URL.

Upload rejection leaves the draft editable. Input request identity is frozen only
when submitting/steering might have admitted a mutation; unknown results retain the
same content and request ID, with an explicit confirmation retry. Unknown answers
likewise retain their original action/option/payload. A confirmed rejection permits
a corrected new intent. Failed/expired live-demand renewal catches up once after
recovery; ordinary successful renewals do not poll conversation history.

Input is sent only through durable acceptance (`acceptInput`); there is no direct
submit port. An acceptance without a reply within 20 seconds becomes `unconfirmed`
and is recovered by replaying the same request ID, so a stalled request never
holds the queue. An input saved behind earlier work is an item of the Thread's
queue (`queued-inputs`, state `queued`), shown at the composer and never as
a transcript message. dokod starts it when the previous Run ends; the page learns
it from the ordinary conversation refresh triggered by realtime changes, which also
rereads the queue once. Nothing polls a queue item. Remove and edit withdraw the
item (`/cancel`, edit then puts its content back in the draft); "send now" runs it
into guidance of the running Run (`/steer`).

A queue item whose start was blocked carries an `error_code` and offers "重试发送"
(`/retry`); nothing continues it automatically. A queued result can name an Agent change
as its blocked reason. A Run the computer refused for that reason still records
`FAILURE_CLASS_AGENT_UPDATING` as its failure category.

A Run stays `pending` from its acceptance until the Agent service confirms the start.
A pending Run is shown as starting and can be stopped like a running one; nothing
sends it again. The Agent service's reports move it, or the user stops it and sends
a new input.

A stop is delivered in the request and not saved. A delivered stop shows as
stopping until the Run settles, for at most two minutes; then the composer shows
"停止请求已送达，尚未确认这一轮是否已停止。" with "重新停止". An unconfirmed delivery result (or a lost
reply) shows "停止送达未确认，已重新读取这一轮。", rereads the Run and offers
"重新停止". No outcome is invented locally.

An Agent can be selected for the Assistant draft while its computer is offline. Reading its model metadata does not start the computer. Existing histories remain readable when their Agent leaves the directory.
