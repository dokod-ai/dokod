// Package cli runs dokod-browser: it finds the command, sends its request and prints the reply.
package cli

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/user"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/command"
	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/sock"
)

const (
	defaultTimeout = 30 * time.Second
	minTimeout     = 1 * time.Second
	maxTimeout     = 180 * time.Second

	// dokod's AgentService sets these for every command of an Agent, and the Mac command
	// gateway keeps them. A conversation keeps its thread ID when it goes on in another
	// session. An AgentService that is not upgraded yet gives only the session ID.
	threadIDEnv       = "DOKOD_THREAD_ID"
	agentSessionIDEnv = "DOKOD_AGENT_SESSION_ID"
)

var spaceIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)

// Env is what the CLI knows about where it runs.
type Env struct {
	homeDir       string
	cwd           string
	uid           uint32
	threadID      string        // the conversation running this command; empty outside an Agent
	sessionID     string        // its Agent session, for an AgentService that gives no thread ID
	socketPath    string        // optional override for in-process unit tests
	timeoutMargin time.Duration // optional override for in-process unit tests
}

// DefaultEnv describes the current process.
func DefaultEnv() Env {
	uid := uint32(os.Geteuid())
	home := ""
	if u, err := user.LookupId(strconv.Itoa(int(uid))); err == nil && u.HomeDir != "" {
		home = u.HomeDir
	} else {
		home, _ = os.UserHomeDir()
	}
	cwd, _ := os.Getwd()
	return Env{
		homeDir:   home,
		cwd:       cwd,
		uid:       uid,
		threadID:  os.Getenv(threadIDEnv),
		sessionID: os.Getenv(agentSessionIDEnv),
	}
}

type globalOpts struct {
	tabID      string
	jsonOut    bool
	timeout    time.Duration
	timeoutSet bool
}

// spaceID returns the space whose tabs the command acts on: that of the conversation
// running it. There is no flag and no shared space, because that would mix the tabs of
// conversations.
func (e Env) spaceID() (string, error) {
	name, id := threadIDEnv, e.threadID
	if id == "" {
		name, id = agentSessionIDEnv, e.sessionID
	}
	if id == "" {
		return "", fmt.Errorf("%s is not set: dokod-browser runs inside a dokod Agent session", threadIDEnv)
	}
	if !spaceIDPattern.MatchString(id) {
		return "", fmt.Errorf("invalid %s %q: must match %s", name, id, spaceIDPattern)
	}
	return id, nil
}

// Run executes one command line and returns the exit code.
func Run(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer, env Env) int {
	opts, rest, err := extractGlobalFlags(args)
	invalid := func(err error) int {
		return writeCLIError(stdout, stderr, opts.jsonOut, sock.ExitInvalidArg, "INVALID_ARGUMENT", err.Error(), false)
	}
	if err != nil {
		return invalid(err)
	}

	if len(rest) == 0 || rest[0] == "skills" || rest[0] == "help" || command.WantsHelp(rest) {
		fmt.Fprint(stdout, helpText())
		return sock.ExitOK
	}
	cmd, cmdArgs, cmdErr := command.Find(rest)
	if cmdErr == nil && command.WantsHelp(cmdArgs) {
		fmt.Fprint(stdout, cmd.Help())
		return sock.ExitOK
	}

	spaceID, err := env.spaceID()
	if err != nil {
		return invalid(err)
	}
	if cmdErr != nil {
		return invalid(cmdErr)
	}
	req, err := cmd.Request(cmdArgs, spaceID, command.Input{
		TabID:      opts.tabID,
		Timeout:    opts.timeout,
		TimeoutSet: opts.timeoutSet,
		Stdin:      stdin,
		HomeDir:    env.homeDir,
		Cwd:        env.cwd,
	})
	if err != nil {
		return invalid(err)
	}

	sockPath := env.socketPath
	if sockPath == "" {
		if env.homeDir == "" {
			return invalid(fmt.Errorf("cannot resolve home directory for browser.sock"))
		}
		sockPath = sock.DefaultPath(env.homeDir)
	}

	resp, exitCode := sock.Call(ctx, sockPath, env.uid, req, time.Duration(req.TimeoutMS)*time.Millisecond, env.timeoutMargin)
	if exitCode != sock.ExitOK {
		if resp.Error != nil {
			return writeCLIError(stdout, stderr, opts.jsonOut, exitCode, resp.Error.Code, resp.Error.Message, resp.Error.Uncertain, resp)
		}
		return writeCLIError(stdout, stderr, opts.jsonOut, exitCode, "UNKNOWN_ERROR", "request failed", false)
	}

	if opts.jsonOut {
		writeJSON(stdout, resp)
		return sock.ExitOK
	}

	printHumanSuccess(stdout, req.Method, resp)
	return sock.ExitOK
}

func extractGlobalFlags(args []string) (globalOpts, []string, error) {
	opts := globalOpts{
		timeout: defaultTimeout,
	}
	// Pre-scan global flags before the subcommand so --json is honored even if
	// an earlier global flag fails validation.
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" || !strings.HasPrefix(arg, "-") {
			break
		}
		if arg == "--json" {
			opts.jsonOut = true
		} else if arg == "--tab" || arg == "--timeout" {
			i++
		}
	}

	for len(args) > 0 && strings.HasPrefix(args[0], "-") {
		if args[0] == "--" {
			args = args[1:]
			break
		}
		if args[0] == "--json" {
			args = args[1:]
			continue
		}
		name, value, hasValue := strings.Cut(args[0], "=")
		if name != "--tab" && name != "--timeout" {
			break
		}
		args = args[1:]
		if !hasValue {
			if len(args) == 0 {
				return opts, nil, fmt.Errorf("%s requires a value", name)
			}
			value, args = args[0], args[1:]
		}
		if err := opts.set(name, value); err != nil {
			return opts, nil, err
		}
	}
	return opts, args, nil
}

func (o *globalOpts) set(name, value string) error {
	switch name {
	case "--tab":
		value = strings.TrimSpace(value)
		if value == "" {
			return fmt.Errorf("--tab requires a tab ID")
		}
		if o.tabID != "" && o.tabID != value {
			return fmt.Errorf("--tab names two different tabs: %s and %s", o.tabID, value)
		}
		o.tabID = value
	case "--timeout":
		timeout, err := parseTimeoutFlag(value)
		if err != nil {
			return err
		}
		o.timeout, o.timeoutSet = timeout, true
	}
	return nil
}

func parseTimeoutFlag(raw string) (time.Duration, error) {
	d, err := time.ParseDuration(raw)
	if err != nil {
		return 0, fmt.Errorf("invalid --timeout %q: %w", raw, err)
	}
	if d < minTimeout || d > maxTimeout {
		return 0, fmt.Errorf("invalid --timeout %q: must be between %s and %s", raw, minTimeout, maxTimeout)
	}
	return d, nil
}
