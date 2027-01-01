package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"github.com/dokod-ai/dokod/desktop/native/dokod-browser/internal/cli"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	code := cli.Run(ctx, os.Args[1:], os.Stdin, os.Stdout, os.Stderr, cli.DefaultEnv())
	os.Exit(code)
}
