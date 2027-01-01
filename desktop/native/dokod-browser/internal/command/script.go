package command

import (
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/sock"
)

const scriptReplyMargin = 10 * time.Second

// readScript reads the script from the file at path, or from stdin when path is empty
// or "-". The global --timeout limits the script itself; the request gets longer, so
// that the reply can tell where a script was when its time ran out.
func readScript(req *sock.Request, path string, in Input) error {
	properties := operations["script run"].Properties
	limit := properties[slices.IndexFunc(properties, func(p property) bool { return p.name == "timeout_ms" })]
	timeout := time.Duration(*limit.Default) * time.Millisecond
	if in.TimeoutSet {
		timeout = in.Timeout
	}
	if longest := time.Duration(*limit.Maximum) * time.Millisecond; timeout > longest {
		return fmt.Errorf("invalid --timeout %s: a script can run for at most %s", timeout, longest)
	}
	source := in.Stdin
	if path != "" && path != "-" {
		file, err := os.Open(absolutePath(path, in))
		if err != nil {
			return fmt.Errorf("cannot read the script: %w", err)
		}
		defer file.Close()
		source = file
	}
	script, err := io.ReadAll(io.LimitReader(source, sock.MaxRequestBytes))
	if err != nil {
		return fmt.Errorf("cannot read the script: %w", err)
	}
	if strings.TrimSpace(string(script)) == "" {
		return errors.New("a script is needed on stdin or in a file")
	}
	req.TimeoutMS = (timeout + scriptReplyMargin).Milliseconds()
	req.Params["script"] = string(script)
	req.Params["timeout_ms"] = timeout.Milliseconds()
	return nil
}
