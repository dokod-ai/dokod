package command

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// validateOutputPath canonicalizes rawPath (expanding ~/, resolving existing
// ancestor symlinks) and enforces that it lies inside homeDir and not under
// a top-level hidden directory ($HOME/.*).
func validateOutputPath(rawPath, homeDir, cwd string) (string, error) {
	trimmed := strings.TrimSpace(rawPath)
	if trimmed == "" {
		return "", fmt.Errorf("--output path cannot be empty")
	}
	if homeDir == "" {
		return "", fmt.Errorf("cannot resolve home directory for --output validation")
	}

	expanded := trimmed
	if expanded == "~" || strings.HasPrefix(expanded, "~/") {
		expanded = filepath.Join(homeDir, strings.TrimPrefix(expanded, "~"))
	} else if !filepath.IsAbs(expanded) {
		if cwd == "" {
			return "", fmt.Errorf("cannot resolve relative --output path without working directory")
		}
		expanded = filepath.Join(cwd, expanded)
	}

	resolvedHome, err := evalSymlinksPrefix(filepath.Clean(homeDir))
	if err != nil {
		return "", fmt.Errorf("cannot canonicalize home directory: %w", err)
	}
	resolvedPath, err := evalSymlinksPrefix(filepath.Clean(expanded))
	if err != nil {
		return "", fmt.Errorf("cannot canonicalize --output path %q: %w", rawPath, err)
	}

	rel, err := filepath.Rel(resolvedHome, resolvedPath)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("--output path %q must be inside %s", rawPath, resolvedHome)
	}

	firstSegment := strings.SplitN(rel, string(filepath.Separator), 2)[0]
	if strings.HasPrefix(firstSegment, ".") {
		return "", fmt.Errorf("--output path %q cannot target top-level hidden directory %s", rawPath, firstSegment)
	}

	return resolvedPath, nil
}

// evalSymlinksPrefix resolves symlinks for the deepest existing ancestor of path
// (including dangling symlinks) and re-attaches any non-existent trailing segments.
func evalSymlinksPrefix(path string) (string, error) {
	const maxSymlinkHops = 40
	clean := filepath.Clean(path)
	var tail []string
	cur := clean
	hops := 0

	for {
		resolved, err := filepath.EvalSymlinks(cur)
		if err == nil {
			for i := len(tail) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, tail[i])
			}
			return resolved, nil
		}
		if !os.IsNotExist(err) {
			return "", err
		}
		if info, lerr := os.Lstat(cur); lerr == nil && info.Mode()&os.ModeSymlink != 0 {
			hops++
			if hops > maxSymlinkHops {
				return "", fmt.Errorf("too many levels of symbolic links at %s", cur)
			}
			target, rerr := os.Readlink(cur)
			if rerr != nil {
				return "", rerr
			}
			if !filepath.IsAbs(target) {
				target = filepath.Join(filepath.Dir(cur), target)
			}
			cur = filepath.Clean(target)
			continue
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return clean, nil
		}
		tail = append(tail, filepath.Base(cur))
		cur = parent
	}
}

func absolutePath(path string, in Input) string {
	if (path == "~" || strings.HasPrefix(path, "~/")) && in.HomeDir != "" {
		path = filepath.Join(in.HomeDir, strings.TrimPrefix(path, "~"))
	} else if !filepath.IsAbs(path) && in.Cwd != "" {
		path = filepath.Join(in.Cwd, path)
	}
	return filepath.Clean(path)
}
