---
name: feishu
description: Use the official CLI and its domain guides in the current Workspace to work with Feishu or Lark resources such as docs, Drive, sheets, calendars, messages, mail, and tasks, choose an account, and handle resource authorization.
---

# Feishu and Lark

## Choose a command

The command name decides the brand and the identity. Feishu is the China edition and Lark is the international edition.

| Work | Feishu | Lark | Runs as |
| --- | --- | --- | --- |
| Resources: docs, Drive, sheets, calendar, mail, tasks, and the other official domains | `feishu-cli` | `lark-cli` | the owner |
| Send or reply to a message as the bot | `feishu-bot` | `lark-bot` | the bot |

The official guides and error examples always say `lark-cli`. **For Feishu resources, replace that name with `feishu-cli`**. The raw `api` command is not available, so use the domain commands.

When the user asks the bot to send or reply, run `im +messages-send` or `im +messages-reply` with the message command, for example `feishu-bot im +messages-send`. These two are its only business commands. It already runs as the bot, so leave out the `--as bot` that a guide shows. The resource commands reject `--as bot`. The message command works even when personal authorization is missing or expired.

## Choose a connection

On a Mac, a Bash login shell can put a local CLI first on `PATH` even with no user configuration. If the identity is unclear or authentication fails, run `command -v` with the command name in the same shell. The dokod launchers are in `$DOKOD_NATIVE_CONNECTOR_BIN`. A local CLI uses its own configuration. If the local login fails, tell the user. Renewing dokod authorization cannot fix that login.

When using a dokod launcher, call `feishu_connections` in dokod's `connector` domain and choose a connection by brand, app name, and owner.

When a brand has only one connection, it is selected automatically. When it has several, add the chosen `connection_id` to every command, for example `DOKOD_FEISHU_CONNECTION_ID='<id>' feishu-cli calendar +agenda`. If you cannot tell which one to use, ask the user to choose first. Do not switch identity or account to get around a permission error.

## Run commands

Run commands in Bash in the target Workspace. Use `lark-cli skills list` to find the matching official Skill, and a command such as `lark-cli skills read lark-drive` to read its text. To read a file it references, add the relative path after the Skill name. Follow the domain guide and the command help. For managed commands, dokod handles app configuration, login, and renewal. Skip the initialization, local login, profile, and installation steps in the guides. Do not ask for or output secrets or tokens.

Upload files that are in the current Workspace. For downloads and QR codes, use a relative output path under the current directory, confirm that the file is readable, and then deliver it by the absolute path that the command returns. Before you send a message or file to someone else, confirm that this request specified the recipient and the content. For a high-risk operation, add `--yes` only after the user confirms. When the result of a write is uncertain, check it first so that you do not run it twice. Router replies to the original conversation with `assistant_reply`.

## Authorization

For a dokod connection, use the tools below in the `connector` domain. They need the owner to act. Ask a guest to contact the owner.

- When nothing is bound yet or this is the first connection, call `service_connect_request` with `kind="connector"` and the brand key `feishu` or `lark`. Wait for dokod to resume the work once the connection is ready.
- When personal authorization is missing or expired, or lacks a user permission (such as `no access token available for user`, 99991676, or 99991679), call `feishu_authorize` on the original connection. For incremental authorization, pass the personal permissions named in the error in `scopes`. Give the owner both the unmodified `verification_uri` and the QR code generated with `feishu-cli auth qrcode '<url>' --output consent.png`. Do not open the link or approve on the owner's behalf. Call `feishu_authorization` at the interval in `interval_seconds` to check `flow_status` and `missing_scopes` for the same connection. An existing authorization may still show as connected.
  Until the owner authorizes, documents, uploads, and other resource work cannot run. Do not retry them with `feishu-bot` or `lark-bot`.
- When an app permission is not enabled (such as 99991672) or the bot lacks permission, ask the administrator of the original app to enable the permission and publish the app. Provide the management link from the error or the `action_url` from the authorization result. Leave the organization's security verification to the user.
