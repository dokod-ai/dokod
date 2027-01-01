# Previewing a local development service

## Check whether a login is needed before you start

A preview link cannot carry login state, because cookies are removed in transit. So before you start the service, look for clues in the repository:

| Clue | What to do |
| --- | --- |
| The README, AGENTS.md, or a start script says to start with a real domain or Whistle | Follow "Projects that need a login" |
| The API is proxied to a production domain, or login relies on domain cookies or SSO | Follow "Projects that need a login" |
| There is no login and no dependency on a production API | Start normally, open the page for the user directly, and include the preview link in your reply |
| You cannot tell | Start normally first. If the opened page returns 401 or redirects to a login, follow "Projects that need a login" |

## Projects that need a login

If the user said how they want to view it, do that directly. If not, start the service normally first, tell the user that this project shows its full content only after login, and offer two next steps at the end of your reply, with the recommended one first:

- **Open the page after login at the real URL**: include the URL you found, such as "Open the page after login at app.example.com and show it to me". If you found none, leave it out. Follow [whistle-proxy.md](whistle-proxy.md) only after the user chooses this. Only the user can see the result.
- **Generate a link to show others the styling**: publish a preview link. Anyone who has it can open it, but they cannot see the content behind the login.

To the user, talk only about the login, the URL, and the link. Do not mention proxies, ports, or Whistle.

## Open the page

First choose the browser as the main Skill file says, then decide how to open the page. When the user is at a Mac, open the page in the dokod.app in front of them, whether the service runs on that Mac, in a sandbox, or on another computer. Do not use `cloud` just because the service is in the cloud.

- **The service is on the same Mac as the browser**: open `http://localhost:<port>` directly. No preview needs to be published.
- **The service is elsewhere**: publish a temporary preview link first, then open it in the browser you chose.

## During development

- **A newly built page**: after it passes your self-check, open it for the user in a normal tab without waiting to be asked.
- **A change to an existing page**: check what changed in an ephemeral tab, and give the preview link in your reply. Do not open a page for the user.
- **A blank page, an error, or a click with no response**: open the page and reproduce the problem first. Look at the console and the requests to find the cause. After the fix, go through the original steps again.
- **The user says "run it and let me see"**: first check whether a login is needed. If not, start the service and open the page for them. If so, offer the two next steps above.
- **Building after a reference website**: open the reference page and compare its layout and interaction with your own page.

```text
# RULE: For a self-check, pass screenshot=false. Anyone who has a preview link can open it. When you send it to the user, deliver the returned Markdown unchanged, and warn them first if the page contains private data. When they want to forward it to others, give it directly and remind them that anyone who has the link can open it.
workspace_preview_publish(port=3000, screenshot=false)
# RULE: For a self-check, add ephemeral=true and close the tab when done. To open a page for the user, leave it out, and when done use browser_tab_release to leave the tab to the user.
browser_tab_new(browser="<browser>", url="<preview URL>", ephemeral=true)
browser_tab_close(browser="<browser>", tab_id="<id>")
```
