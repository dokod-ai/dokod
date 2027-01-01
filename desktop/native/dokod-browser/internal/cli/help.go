package cli

import (
	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/command"
)

const helpIntro = `dokod-browser - Drive the local dokod-desktop browser over browser.sock

Usage: dokod-browser [global flags] <command>
"tab --help", "page --help", "script --help" and "<command> --help" show only that part.

Global flags:
  --tab <tab_id>       The tab to act on. tab new and tab list print the IDs. Commands that
                       need it also take it among their own flags.
  --json               Emit single-line JSON envelope to stdout
  --timeout <duration> Request timeout (default: 30s, range: 1s..180s)

Rules for Agents:
  - Tabs belong to the session that opened them. dokod sets DOKOD_THREAD_ID;
    never set or change it.
  - Subagents of one session share its tabs. Each runs "tab new <url>" first, then
    passes its own tab to every command: dokod-browser --tab <tab_id> <command>.
  - This is dokod.app's built-in browser with the user's sign-ins there. Open local
    services directly at http://localhost:<port>.
  - Work on a page, such as reading, clicking, typing, navigating and taking pictures, is
    done in "script run". One script can do all the steps of a task, so prefer that to
    several calls.
  - To record a task, run "page record start", then the scripts, then "page record stop".
    Only what you do is filmed: a recording ends when the user takes the tab.
  - Default-state (control_state: default) tabs cannot be operated directly. Only when
    the user asks you to work on an existing tab, first claim it explicitly with
    "dokod-browser tab claim <tab_id>"; otherwise open your own tab with
    "dokod-browser tab new <url>".
  - Control stays with your session. After 30 idle minutes a hidden tab can sleep
    and reload on next use. Read the page again before continuing.
    Leave result tabs open. Use "dokod-browser tab release <tab_id>" to give a
    normal tab to the user. Releasing a private tab closes it.
    Use "dokod-browser tab close <tab_id>" to close a tab explicitly.
  - When a page requires manual sign-in, 2FA, or CAPTCHA, run
    "dokod-browser tab handoff --tab <tab_id> --reason \"<what to do>\"" and end the turn. When the user
    says it is done, run "dokod-browser tab claim <tab_id>", then read the page.
  - When any command returns BROWSER_USER_CONTROL, stop and wait for the user; do not
    retry, open another tab, or take control back on your own. Only when the user
    explicitly asks you to continue, run "dokod-browser tab claim <tab_id>", then read the
    page. The user can also give the tab back with the button on it.
  - After a TIMEOUT with uncertain=true, check the page before retrying.
  - Exit code 3: ask the user to open dokod.app. Do not use the cloud browser instead.
  - PDF export is not supported; tell the user so.

Exit codes:
  0  Success
  1  Business / page / protocol error
  2  Invalid CLI argument or browser.sock security check failure
  3  dokod-desktop not running (DESKTOP_APP_NOT_RUNNING)
  4  Operation timed out (TIMEOUT)

`

const helpScripts = `
Guide to scripts:
script run reads JavaScript from script_path or stdin and runs it as the body of an
async function. page (the tab of this command) and context are Playwright's own. Write
the script as you would for Playwright; only what is listed here differs. What a script
sets up, such as routes, ends with it. Await every call. Return a value or use console.log
for the reply.

Read a page with return page.ariaSnapshot({mode: "ai"}), or one part of it with the same
call on a locator. A ref in it marks what an action can target, also in frames:
page.locator("e12"). [scrollable=down] has more below: scroll its last item into view. It
leaves out link URLs, and shows a canvas without its content: take a screenshot.

The reply of a script that acted has the short changes of the page. A reply over 16 KiB is
saved: output_file has all of it and text_files its long texts. Find what you need in them
with grep -n, and read only those lines.

Added to Playwright:
  page.tabId(), context.page("<tab_id>")
                   The ID of a tab, and the live page with that ID. If a tab you
                   own is listed but asleep, run a script with --tab <tab_id>
                   to reload it before using context.page().
  state            An object kept for the next script on this tab. Keep data in it, not pages.
  files.<name>     A --file, for setInputFiles and fileChooser.setFiles.

Different from Playwright:
  Globals          page, context, state, files and console. No expect, browser or require,
                   no local files or commands, and no fetch outside page.evaluate.
                   context.browser() is null, so there is one context.
  Uploads          setInputFiles takes files.<name> or {name, mimeType, buffer}, not a path.
  Downloads        download.saveAs("name.csv") takes a file name, not a path. The reply
                   has the path of the saved file.
  Screenshots      The reply of a script that calls screenshot() has the path of a JPEG of each
                   picture in CSS pixels. View it with read_file. screenshot({path: "home.jpg"})
                   also saves that file for the user when the script succeeds, and the reply has
                   its path under downloads: .jpg, .png or .webp, and only a name.
                   screenshot({annotate: true}) shows the ref of each element in the picture.
  Failing early    An action fails before its timeout when the page has loaded and stopped
                   changing for 1s, and nothing matches or something covers, hides or
                   disables the element. For what appears later, call waitFor() first or
                   pass a timeout.
  Slow pages       When page.goto() times out, the error says whether the page can be read
                   anyway. Then do not open it again.
  Timeouts         15s for actions and 30s for navigation, unless you set others.
  Dialogs          Dismissed when no page.on("dialog") listener answers, as in Playwright.
                   The logs of the reply say so.
  ariaSnapshot()   Hides what password fields hold.
  Cookies          context.cookies(), addCookies() and clearCookies() work on the user's own
                   sign-ins, except in a private tab. clearCookies() without a filter signs
                   the user out everywhere, so pass a domain.
  Permissions      grantPermissions() gives geolocation and notifications only.
  Addresses        page.goto() opens http and https only.
  bringToFront()   Does nothing, so the user keeps the tab they are looking at.

Not available. The error says what to use instead:
  context.request, page.request, route.fetch   They send requests past the browser. Call
                   fetch in page.evaluate, or read a response with page.waitForResponse().
  context.close    It would close tabs of others. Use page.close().
  page.pdf         A script cannot hand over a PDF.
  context.tracing, page.pause, and path, createReadStream, cancel and delete of a download

Limits: 60s for a script, up to 170s with the global --timeout; 10 new tabs open at a
time; 5 screenshots with 4 MiB in total; 5 files saved; 10 files to
upload; 2 MiB returned (more is cut: see result_truncated); 1 MiB in state. Example:

  dokod-browser --tab <tab_id> script run <<'JS'
  await page.goto("https://example.com/items");
  await page.locator("#query").fill("lamp");
  await page.getByRole("button", { name: "Search" }).click();
  const rows = [];
  for (const link of await page.locator("a.item").all()) {
    const tab = await context.newPage();
    await tab.goto(new URL(await link.getAttribute("href"), page.url()).href);
    rows.push({ url: tab.url(), title: await tab.title() });
    await tab.close();
  }
  return rows;
  JS
`

func helpText() string {
	return helpIntro + command.List() + helpScripts
}
