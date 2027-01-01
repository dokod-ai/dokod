// Package command defines the commands of dokod-browser and the requests they send.
package command

import (
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/sock"
)

// Command is one command of the CLI. It asks dokod.app for the operation of the same
// name. A module such as "tab" has subcommands instead.
type Command struct {
	// name is what the user types. That of a subcommand starts with its module.
	name string
	// positional is the argument that is given without a flag.
	positional string
	// summary says in one line what the command does. That of a module heads its commands.
	summary string
	// note is what else the help says about the command.
	note string
	// timeout replaces the default one when the user chose none.
	timeout time.Duration
	subs    []*Command
}

// Input is what a command can use besides its arguments.
type Input struct {
	// TabID is the tab to act on, from --tab. Empty when it is not given.
	TabID   string
	Timeout time.Duration
	// TimeoutSet says that the user chose the timeout.
	TimeoutSet bool
	Stdin      io.Reader
	HomeDir    string
	Cwd        string
}

// Find returns the command that args start with, and its own arguments.
func Find(args []string) (*Command, []string, error) {
	name, args := args[0], args[1:]
	cmd := lookup(modules, name)
	if cmd == nil {
		return nil, nil, fmt.Errorf("unknown command %q (run 'dokod-browser --help' for usage)", name)
	}
	if len(cmd.subs) == 0 || WantsHelp(args) {
		return cmd, args, nil
	}
	if len(args) == 0 {
		return nil, nil, cmd.usageError()
	}
	sub := lookup(cmd.subs, cmd.name+" "+args[0])
	if sub == nil {
		return nil, nil, fmt.Errorf("unknown %s subcommand %q", cmd.name, args[0])
	}
	return sub, args[1:], nil
}

func lookup(list []*Command, name string) *Command {
	for _, cmd := range list {
		if cmd.name == name {
			return cmd
		}
	}
	return nil
}

// WantsHelp says whether args ask for the help of what they belong to.
func WantsHelp(args []string) bool {
	return len(args) > 0 && (args[0] == "--help" || args[0] == "-h")
}

func (c *Command) usageError() error {
	usage := c.usage()
	if len(c.subs) > 0 {
		names := make([]string, len(c.subs))
		for i, sub := range c.subs {
			names[i] = strings.TrimPrefix(sub.name, c.name+" ")
		}
		usage = c.name + " <" + strings.Join(names, "|") + "> ..."
	}
	return fmt.Errorf("usage: dokod-browser %s", usage)
}

// Request builds the request that the command sends for args.
func (c *Command) Request(args []string, spaceID string, in Input) (sock.Request, error) {
	timeout := in.Timeout
	if c.timeout > 0 && !in.TimeoutSet {
		timeout = c.timeout
	}
	req := sock.Request{
		Method:    c.name,
		SpaceID:   spaceID,
		TabID:     in.TabID,
		TimeoutMS: timeout.Milliseconds(),
		Params:    map[string]any{},
	}
	err := c.read(&req, args, in)
	if errors.Is(err, errUsage) {
		err = c.usageError()
	}
	return req, err
}

// List describes every command, by module.
func List() string {
	var b strings.Builder
	for _, module := range modules {
		b.WriteString(module.name + " - " + module.summary + ":\n")
		for _, sub := range module.subs {
			b.WriteString(sub.describe())
		}
		b.WriteString("\n")
	}
	return b.String()
}

func (c *Command) describe() string {
	text := "  " + c.usage() + "\n    " + c.summary + "\n"
	if c.note != "" {
		text += "    " + c.note + "\n"
	}
	return text
}

// Help is the reply to "<command> --help". It also describes the arguments.
func (c *Command) Help() string {
	if len(c.subs) > 0 {
		var b strings.Builder
		b.WriteString(c.usageError().Error() + "\n")
		for _, sub := range c.subs {
			b.WriteString("\n" + sub.describe() + sub.arguments())
		}
		return b.String()
	}
	return "usage: dokod-browser " + strings.TrimSpace(c.describe()) + "\n" + c.arguments()
}

func (c *Command) arguments() string {
	var b strings.Builder
	for _, p := range operations[c.name].Properties {
		if p.name == c.positional && p.name != "script" {
			b.WriteString("      " + p.name + "\n          " + p.help() + "\n")
		}
	}
	for _, p := range c.flagged() {
		b.WriteString("      " + strings.TrimSpace("--"+p.flag()+" "+p.value()) + "\n          " + p.help() + "\n")
	}
	return b.String()
}
