package command

import "time"

// The commands, by module. operations.json says what each takes.
var modules = []*Command{
	{
		name:    "tab",
		summary: "Open and close tabs, and share them with the user",
		subs: []*Command{
			{
				name:    "tab list",
				summary: "List your tabs and those of the user, with who controls them.",
			},
			{
				name:       "tab new",
				positional: "url",
				summary:    "Open your own tab. An --ephemeral one is private: without the user's sign-ins.",
				// A site gets 30s to answer. The reply then says that it did not, and names the tab.
				timeout: 45 * time.Second,
			},
			{
				name:       "tab close",
				positional: "tab_id",
				summary:    "Close a tab. --owned closes all that you opened, and releases those of the user.",
			},
			{
				name:       "tab claim",
				positional: "tab_id",
				summary:    "Take control of a tab of the user. Only when the user asks for it.",
				note:       "Also takes back a tab that you handed off or the user took over, once the user asks you to continue.",
			},
			{
				name:       "tab release",
				positional: "tab_id",
				summary:    "Give up control of a tab, or of --all, and leave it open. A private tab closes.",
			},
			{
				name:    "tab handoff",
				summary: "Let the user do something in the tab, such as signing in.",
			},
		},
	},
	{
		name:    "page",
		summary: "Record a page",
		subs: []*Command{
			{
				name:       "page record",
				positional: "action",
				summary:    "Film the page as an MP4 without sound. stop prints the path of the file.",
				note: "Ends by itself at the time limit or 20 MiB, and when the tab closes, crashes or goes\n" +
					"    to the user. stop then still gives what was filmed.",
			},
		},
	},
	{
		name:    "script",
		summary: "Work on pages: navigate, click, type, wait, read, take pictures, upload",
		subs: []*Command{
			{
				name:       "script run",
				positional: "script",
				summary:    "Run JavaScript with Playwright's page and context. dokod-browser --help has a guide.",
				note:       "Without script_path, the script comes from stdin. The global --timeout limits it: 60s, or up to 170s.",
			},
		},
	},
	{
		name:    "proxy",
		summary: "Send domains through a proxy of your Workspace, such as Whistle",
		subs: []*Command{
			{
				name:    "proxy list",
				summary: "List the rules that the tab goes by. Normal tabs share theirs with the user's own tabs.",
			},
			{
				name:       "proxy write",
				positional: "action",
				summary:    "Send domains through the proxy with the ID that workspace_proxy gave, or stop that.",
				note:       "A rule replaces the one that a domain has. Reload the page to see the effect.",
			},
		},
	},
}
