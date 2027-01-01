package command

import (
	"flag"
	"io"
	"strings"
)

func newFlags() *flag.FlagSet {
	fs := flag.NewFlagSet("", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	return fs
}

type boolFlagger interface {
	IsBoolFlag() bool
}

// parseSubFlags allows flags and positional arguments to be interleaved in any
// order before `--`, while preserving `--` so positionals starting with `-`
// are never misinterpreted as flags.
func parseSubFlags(fs *flag.FlagSet, args []string) error {
	var flags []string
	var positionals []string
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			positionals = append(positionals, args[i+1:]...)
			break
		}
		if strings.HasPrefix(arg, "-") && arg != "-" {
			flags = append(flags, arg)
			if strings.Contains(arg, "=") {
				continue
			}
			name := strings.TrimLeft(arg, "-")
			f := fs.Lookup(name)
			if f != nil {
				if bf, ok := f.Value.(boolFlagger); ok && bf.IsBoolFlag() {
					continue
				}
				if i+1 < len(args) {
					i++
					flags = append(flags, args[i])
				}
			}
		} else {
			positionals = append(positionals, arg)
		}
	}
	ordered := make([]string, 0, len(flags)+1+len(positionals))
	ordered = append(ordered, flags...)
	if len(positionals) > 0 {
		ordered = append(ordered, "--")
		ordered = append(ordered, positionals...)
	}
	return fs.Parse(ordered)
}
