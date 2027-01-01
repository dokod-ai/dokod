package command

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/sock"
)

// errUsage makes the command fail with its usage.
var errUsage = errors.New("wrong arguments")

// read puts what the user typed into the request. dokod.app checks the values and has the defaults.
func (c *Command) read(req *sock.Request, args []string, in Input) error {
	op := operations[c.name]
	fs := newFlags()
	var files []map[string]string
	for _, p := range op.Properties {
		set := func(value any) error {
			req.Params[p.name] = value
			return nil
		}
		switch {
		case p.name == "tab_id":
			fs.Func(p.flag(), "", func(id string) error { return nameTab(req, id) })
		case p.name == c.positional, p.name == "timeout_ms":
			// They have no flag of their own.
		case p.name == "files":
			fs.Func(p.flag(), "", func(entry string) error {
				name, path, found := strings.Cut(entry, "=")
				if !found || name == "" || path == "" {
					return errors.New("must be name=path")
				}
				files = append(files, map[string]string{"name": name, "path": absolutePath(path, in)})
				return set(files)
			})
		case p.name == "output":
			fs.Func(p.flag(), "", func(path string) error {
				resolved, err := validateOutputPath(path, in.HomeDir, in.Cwd)
				if err != nil {
					return err
				}
				return set(resolved)
			})
		case p.Type == "boolean":
			fs.BoolFunc(p.flag(), "", func(raw string) error {
				value, err := strconv.ParseBool(raw)
				if err != nil {
					return errors.New("must be true or false")
				}
				return set(value)
			})
		case p.Type == "integer":
			fs.Func(p.flag(), "", func(raw string) error {
				value, err := strconv.Atoi(raw)
				if err != nil {
					return errors.New("must be a whole number")
				}
				return set(value)
			})
		case p.Type == "array":
			fs.Func(p.flag(), "", func(list string) error {
				return set(strings.FieldsFunc(list, func(r rune) bool { return r == ',' || r == ' ' }))
			})
		default:
			fs.Func(p.flag(), "", func(text string) error { return set(text) })
		}
	}
	if err := parseSubFlags(fs, args); err != nil {
		return err
	}
	if fs.NArg() > 1 || (fs.NArg() == 1 && c.positional == "") {
		return errUsage
	}
	if fs.NArg() == 1 {
		switch c.positional {
		case "script": // readScript opens the file.
		case "tab_id":
			if err := nameTab(req, fs.Arg(0)); err != nil {
				return err
			}
		default:
			req.Params[c.positional] = fs.Arg(0)
		}
	}
	for _, name := range op.Required {
		_, given := req.Params[name]
		switch {
		case given, name == "tab_id" && req.TabID != "", name == "script":
		case name == c.positional:
			return errUsage
		case name == "tab_id":
			return errors.New("no tab is given: pass --tab <tab_id>. tab new and tab list print the IDs")
		default:
			return fmt.Errorf("--%s is needed: dokod-browser %s", property{name: name}.flag(), c.usage())
		}
	}
	if c.positional == "script" {
		return readScript(req, fs.Arg(0), in)
	}
	return nil
}

// usage is how the command is typed.
func (c *Command) usage() string {
	op := operations[c.name]
	words := []string{c.name}
	for _, p := range op.Properties {
		if p.name != c.positional {
			continue
		}
		name := p.name
		if len(p.Enum) > 0 {
			name = strings.Join(p.Enum, "|")
		}
		switch {
		case p.name == "script":
			words = append(words, "[script_path]")
		case slices.Contains(op.Required, p.name):
			words = append(words, "<"+name+">")
		default:
			words = append(words, "["+name+"]")
		}
	}
	for _, p := range c.flagged() {
		word := strings.TrimSpace("--" + p.flag() + " " + p.value())
		if !slices.Contains(op.Required, p.name) {
			word = "[" + word + "]"
		}
		if p.name == "files" {
			word += "..."
		}
		words = append(words, word)
	}
	return strings.Join(words, " ")
}

// flagged are the arguments that have a flag in the help.
func (c *Command) flagged() []property {
	var list []property
	for _, p := range operations[c.name].Properties {
		if p.name != c.positional && p.name != "timeout_ms" {
			list = append(list, p)
		}
	}
	return list
}

// nameTab makes the request act on a tab, unless it already names another one.
func nameTab(req *sock.Request, id string) error {
	id = strings.TrimSpace(id)
	if id == "" {
		return errors.New("the tab ID is empty")
	}
	if req.TabID != "" && req.TabID != id {
		return fmt.Errorf("two different tabs are given: %s and %s", req.TabID, id)
	}
	req.TabID = id
	return nil
}
