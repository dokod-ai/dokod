# Accessing a local development service at its real domain (Whistle + `workspace_proxy`)

Read this file only when the local service depends on a real domain's cookies, SSO/OAuth, same-origin APIs, or path-based routing. Otherwise use `workspace_preview_publish`, and to mock a few APIs use `page.route` in a script.

## 1. Set the rules and prepare Whistle

```bash
# RULE: Look for the URL first in the README, AGENTS.md, start scripts, API proxy configuration, and project memory. If you cannot find it, or cannot tell which of several is right, ask the user only for the URL they usually use to open this website. Do not guess. Record the answer in project memory.
# RULE: Decide which paths go to the local service from the code and the start configuration, and ask only if you cannot tell. Route only the necessary page, static asset, HMR, and API paths.
# RULE: If the repository has its own command that starts with the real domain, use it and do not write separate rules. First stop the normal service you started, then start with that command instead.
# RULE: If a working Whistle already exists, reuse it. Do not change other people's rules or stop a shared process. A new one uses 8899 by default. If that port is taken, use a free port, and never kill the process that holds it.
w2 start -H 127.0.0.1 -p <port> -M capture
# RULE: If the start command requires multiple-rules mode, turn it on only for a Whistle you created. For a shared one, ask the user first.
curl -sS -X POST -d allowMultipleChoice=1 http://127.0.0.1:<port>/cgi-bin/rules/allow-multiple-choice
```

## 2. Verify with `curl` before you open the browser

```bash
# RULE: First confirm that the target path reaches the local service (the page contains a development marker such as /@vite/client) and that other paths go to production. After that, record the reusable rules in project memory with sensitive data removed.
# RULE: Whistle uses its own certificate, so add -k.
curl -sSk -x http://127.0.0.1:<port> https://target.example.com/path
```

## 3. Bind the proxy to this browser

First choose the browser as the main Skill file says: if the user is at a Mac, use that Mac, even when the service is on a Cloud Computer. The cloud and a Mac use the same tools. The examples below are written for the cloud. For a Mac, read [section 7](#7-when-you-use-the-browser-on-a-mac) first and then change the parameters.

```text
# RULE: Limit the affected domains with proxy_domains. Do not change the account's global proxy.
# RULE: The page is the development version, but the APIs and data may be production, so submissions and deletions take real effect. In a self-check, only look and change nothing. Before you submit anything, ask the user to confirm.
workspace_proxy(action="publish", port=<port>)
# RULE: For a self-check, add ephemeral=true (and profile_source="persistent" if you need login state). A normal tab overrides the shared browser's rules for the same domain, so confirm the impact before you use one.
browser_tab_new(browser="cloud", url="https://target.example.com/", ephemeral=true, profile_source="persistent", proxy_id="<proxy_id>", proxy_domains=["target.example.com"])
```

## 4. Show the page to the user

The page's address is the real domain. If the user opened it directly, they would see the production version, so do not send the original URL.

```text
# RULE: Open the page to deliver in a normal tab and confirm that its content is correct. An ephemeral tab closes when released, so it cannot be delivered.
browser_tab_release(browser="cloud", tab_id="<tab_id>", deliver=true)
# RULE: Write the returned page_link unchanged as a Markdown link on its own line, with the page name as the link text. The user sees a card that opens the development version.
# RULE: While the user still wants to look at the page, keep the proxy and do not unpublish.
```

## 5. Troubleshoot a 502 or the wrong version

```text
# RULE: Check the rules before you act. expired: publish again and switch to the new proxy_id. active: the proxy is registered correctly, so check whether the Workspace is online and whether the port is listening. No rule: the domain connects directly to production.
browser_proxy_list(browser="cloud", tab_id="<tab_id>")
# RULE: Change only the domains of this task. All normal tabs share one set of rules. To change a rule with scope=account, add account=true, which affects all of the user's tabs. After the change, refresh the page and tell the user what you changed.
browser_proxy_write(browser="cloud", tab_id="<tab_id>", action="set", domains=["target.example.com"], proxy_id="<new proxy_id>")
browser_proxy_write(browser="cloud", tab_id="<tab_id>", action="remove", domains=["target.example.com"])
# RULE: If the user only wants to connect directly to the original production version for now, leave the rules alone and use ephemeral=true with proxy_mode="direct".
browser_tab_new(browser="cloud", url="https://target.example.com/", ephemeral=true, proxy_mode="direct")
```

## 6. Clean up

```text
# RULE: After a self-check, close the ephemeral tab first, then remove the proxy. If the page stays open for the user, deliver it as section 4 describes and keep the proxy the page depends on.
browser_tab_close(browser="cloud", tab_id="<tab_id>")
# RULE: At the end, delete only the temporary rules you created this time, and unpublish only a port you created this time and nobody else uses. Do not touch existing or shared proxies.
workspace_proxy(action="unpublish", port=<port>)
```

## 7. When you use the browser on a Mac

Set `browser` in the tools to the ID of that Mac. The other steps are the same, with these differences:

- **Publish first**: get the `proxy_id` with `workspace_proxy(action="publish", port=<port>)` in the same way. The port can be on this Mac or on a Cloud Computer.
- **Parameters that do not exist**: only the cloud supports `profile_source`, `proxy_mode`, `account`, and `deliver`. The user looks at the page in dokod.app, so releasing the tab is enough and no `page_link` is needed.
- **Scope of the effect**: rules on normal tabs also apply to the user's own tabs, so the same domain opens as the development version for them. Remove the rules when you are done. If you do not need login state, add `ephemeral=true`, and the rules affect only this tab.
- **Troubleshooting**: a 502 or `ERR_TUNNEL_CONNECTION_FAILED` means that Whistle is not listening. The rules disappear when dokod.app quits.
