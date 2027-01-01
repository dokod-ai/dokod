# Login and user takeover

## 1. Choose the right login state

- **A normal tab in the cloud**: uses the login state shared across the account. Logins are saved, and later tasks can keep using them.
- **A normal tab on a Mac**: uses the login state saved in the built-in browser of the dokod.app on that Mac. It is not shared with the cloud.
- **`ephemeral=true`**: has no login state by default. In the cloud you can add `profile_source="persistent"` to bring a copy of the saved login state. A Mac does not support this. Logins and changes made in the tab are discarded when it closes, but real submissions to a website still take effect. If the user asks whether a login can be kept, tell them the truth and suggest a normal tab instead.
- **The user wants to use the login state of Chrome on their own computer**: neither browser can read it directly. Use the sign-in request in section 2. On the sign-in card in dokod.app, the user can import this website's login state from Chrome, Edge, Brave, or Chromium. They must fully quit that browser before the import. An ephemeral tab cannot import.

## 2. Ask the user to sign in

```text
# RULE: When a page requires a login, open it in a normal tab, then request the sign-in. Do not hand the tab off first, and do not ask for a password or verification code in the conversation.
browser_tab_new(browser="<browser>", url="https://...")
# RULE: In reason, state clearly why the login is needed. A sign-in card appears in the conversation, where the user can import login state, sign in manually, or decline. Say what you are waiting for, and if a live_view_url was returned, send it to the user too (the card is not visible on a phone or in IM). Then end this turn. Do not poll or press the user.
browser_sign_in_request(browser="<browser>", tab_id="<id>", url="https://...", reason="To read your orders, example.com requires a login first")
# RULE: Hand off only for things other than sign-in that only the user can do, such as a CAPTCHA. If a live_view_url is returned, send it to the user. If not, tell the user which Mac's dokod.app has the page.
browser_tab_handoff(browser="<browser>", tab_id="<id>", reason="Please complete the CAPTCHA, then click \"Hand back\"")
# RULE: You continue automatically after the user finishes. If the user only says in the conversation that they are done, claim the tab first.
browser_tab_claim(browser="<browser>", tab_id="<id>")
# RULE: In every case, read the page again to confirm the result before you continue.
browser_script_run(browser="<browser>", tab_id="<id>", script="return page.ariaSnapshot({ mode: 'ai' })")
```

- **The site still requires a login after the import**: the website does not accept the import. Request again, and in reason ask the user to sign in manually.
- **The user declines to sign in**: do not request again unless the user brings it up.
- **The claim is refused**: follow the returned message. If the user has just used the tab, wait a few seconds and try again. If a password is still filled in on the page, ask the user to submit or clear it.
- **The tab is on a Mac and the user has left**: the login and any other step can be handled only on that Mac. Ask the user to go back and handle it, or with their consent reopen the page in the cloud and sign in there.
