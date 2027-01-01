package command

import (
	"slices"
	"strings"
	"testing"
)

// each calls fn for every command that sends a request.
func each(list []*Command, fn func(*Command)) {
	for _, cmd := range list {
		if len(cmd.subs) > 0 {
			each(cmd.subs, fn)
			continue
		}
		fn(cmd)
	}
}

func TestCommandDefinitions(t *testing.T) {
	seen := map[string]bool{}
	each(modules, func(cmd *Command) {
		if seen[cmd.name] {
			t.Errorf("%s is defined twice", cmd.name)
		}
		seen[cmd.name] = true
		if cmd.summary == "" {
			t.Errorf("%s has no summary", cmd.name)
		}
		op, known := operations[cmd.name]
		if !known {
			t.Errorf("operations.json has no %s", cmd.name)
		}
		if cmd.positional != "" && !slices.ContainsFunc(op.Properties, func(p property) bool { return p.name == cmd.positional }) {
			t.Errorf("%s takes no %s", cmd.name, cmd.positional)
		}
		found, args, err := Find(append(strings.Fields(cmd.name), "x"))
		if err != nil || found != cmd || len(args) != 1 || args[0] != "x" {
			t.Errorf("Find(%s x) = %v, %q, %v", cmd.name, found, args, err)
		}
	})
	for name := range operations {
		if !seen[name] {
			t.Errorf("%s of operations.json has no command", name)
		}
	}
}

func TestCommandHelp(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want []string
	}{
		{[]string{"tab", "new", "-h"}, []string{"usage: dokod-browser tab new [url] [--ephemeral]", "--proxy-domains", "Defaults to the host of url."}},
		{[]string{"page", "record", "-h"}, []string{"<start|stop>", "From 1 to 15. Default: 10."}},
		{[]string{"tab", "--help"}, []string{"tab list", "tab close [tab_id] [--owned]"}},
	} {
		cmd, args, err := Find(tc.args)
		if err != nil || !WantsHelp(args) {
			t.Fatalf("Find(%q) = %q, %v", tc.args, args, err)
		}
		for _, want := range tc.want {
			if got := cmd.Help(); !strings.Contains(got, want) {
				t.Errorf("help of %q = %q, want %q in it", tc.args, got, want)
			}
		}
	}
}

func TestModuleHelpShowsOnlyTheModule(t *testing.T) {
	for _, module := range modules {
		for _, other := range modules {
			if other != module && strings.Contains(module.Help(), "\n  "+other.name+" ") {
				t.Errorf("help of %s shows %s", module.name, other.name)
			}
		}
	}
}

func TestRunScriptWithAnEmptyPathDoesNotReadStdin(t *testing.T) {
	cmd, args, err := Find([]string{"script", "run", ""})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := cmd.Request(args, "ps_test", Input{Stdin: strings.NewReader("return 1"), Cwd: t.TempDir()}); err == nil {
		t.Fatal("expected an error")
	}
}

func TestTabCommandsRefuseUnknownFlags(t *testing.T) {
	for _, line := range []string{"tab new --ephmeral", "tab new --ephmeral https://example.com", "tab close --ownd", "tab release --al"} {
		cmd, args, err := Find(strings.Fields(line))
		if err != nil {
			t.Fatal(err)
		}
		if req, err := cmd.Request(args, "ps_test", Input{}); err == nil {
			t.Errorf("%s was accepted: %+v", line, req)
		}
	}
}
