SHELL := /bin/bash
export pnpm_config_store_dir ?= $(or $(PNPM_STORE_DIR),$(HOME)/.local/share/pnpm/store)
ifeq ($(CI),)
ifneq ($(or $(XDG_CACHE_HOME),$(HOME)),)
export TURBO_CACHE_DIR ?= $(if $(XDG_CACHE_HOME),$(XDG_CACHE_HOME),$(HOME)/.cache)/dokod/turbo
endif
endif
TURBO_CACHE_MAX_MB ?= 512
TURBO_CACHE_MAX_AGE_DAYS ?= 7
define PRUNE_LOCAL_TURBO_CACHE
	@if [ -z "$(CI)" ] && [ -n "$(TURBO_CACHE_DIR)" ] && [ -d "$(TURBO_CACHE_DIR)" ]; then \
		node web/scripts/prune-turbo-cache.mjs --cache-dir "$(TURBO_CACHE_DIR)" --max-mb "$(TURBO_CACHE_MAX_MB)" --max-age-days "$(TURBO_CACHE_MAX_AGE_DAYS)"; \
	fi
endef
PNPM := $(shell v=$$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' package.json 2>/dev/null); if command -v pnpm >/dev/null 2>&1 && [ "$$(pnpm --version 2>/dev/null)" = "$$v" ]; then echo pnpm; else echo corepack pnpm; fi)

.PHONY: verify verify-oss-hygiene verify-docs verify-scripts verify-client-api-boundaries verify-sdk-generated \
	build-sdk build-auth build-telemetry verify-clients verify-sdk verify-auth verify-telemetry \
	auth-package telemetry-package web-check web-build verify-web verify-web-tests verify-web-ui-release \
	verify-web-perf verify-web-worker verify-desktop-source prune-turbo-cache

verify: verify-oss-hygiene verify-docs verify-scripts verify-clients verify-web verify-web-worker

verify-oss-hygiene:
	python3 scripts/check-oss-hygiene.py

verify-docs:
	python3 scripts/check-docs.py

verify-scripts:
	python3 -B -m unittest discover -s scripts/tests -p 'test_*.py'
	node --test scripts/tests/pre-push.test.mjs

prune-turbo-cache:
	$(PRUNE_LOCAL_TURBO_CACHE)

build-sdk:
	$(PNPM) exec turbo run build --filter=@dokod/sdk

build-auth: build-sdk
	$(PNPM) exec turbo run build --filter=@dokod/auth

build-telemetry:
	$(PNPM) exec turbo run build --filter=@dokod/telemetry

verify-client-api-boundaries:
	python3 scripts/check-client-api-boundaries.py

verify-sdk-generated:
	node clients/sdk/scripts/sync-ts-contracts.mjs --check

verify-clients: verify-client-api-boundaries verify-sdk-generated build-sdk build-auth build-telemetry
	$(PNPM) exec turbo run test:only test:contracts:only --filter=@dokod/sdk --filter=@dokod/auth --filter=@dokod/telemetry
	$(PRUNE_LOCAL_TURBO_CACHE)

verify-sdk: verify-client-api-boundaries verify-sdk-generated build-sdk
	$(PNPM) exec turbo run test:only test:contracts:only --filter=@dokod/sdk
	$(PRUNE_LOCAL_TURBO_CACHE)

verify-auth: verify-client-api-boundaries build-auth
	$(PNPM) exec turbo run test:only --filter=@dokod/auth
	$(PRUNE_LOCAL_TURBO_CACHE)

verify-telemetry: verify-client-api-boundaries build-telemetry
	$(PNPM) exec turbo run test:only --filter=@dokod/telemetry
	$(PRUNE_LOCAL_TURBO_CACHE)

auth-package: verify-auth
	node clients/auth/scripts/pack.mjs
	bash clients/auth/tests/package.sh

telemetry-package: verify-telemetry
	mkdir -p output/telemetry
	$(PNPM) --dir clients/telemetry pack --out ../../output/telemetry/dokod-telemetry.tgz
	bash clients/telemetry/tests/package.sh

web-check: verify-client-api-boundaries build-sdk
	cd web && $(PNPM) check
	$(PRUNE_LOCAL_TURBO_CACHE)

web-build: build-sdk
	cd web && $(PNPM) build
	$(PRUNE_LOCAL_TURBO_CACHE)

verify-web: verify-client-api-boundaries build-sdk
	node --test tools/voice-input/*.test.mjs
	cd web && $(PNPM) verify
	$(PRUNE_LOCAL_TURBO_CACHE)

# WEB_TESTS=shared or WEB_TESTS=workbench runs one part; DOKOD_TEST_SHARD=1/3 runs a third of the Workbench tests.
verify-web-tests: build-sdk build-telemetry
	cd web && $(PNPM) test$(if $(WEB_TESTS),:$(WEB_TESTS))
	$(PRUNE_LOCAL_TURBO_CACHE)

verify-web-ui-release:
	python3 web/scripts/check-web-ui-system.py --release --strict-ratchet $(if $(BASELINE_REF),--baseline-ref $(BASELINE_REF))
	python3 -B -m unittest web/scripts/tests/test_check_web_ui_system.py

verify-web-perf: verify-client-api-boundaries build-sdk
	cd web && $(PNPM) verify:perf
	$(PRUNE_LOCAL_TURBO_CACHE)

verify-web-worker:
	node --test deployment/web-worker/*.test.mjs

verify-desktop-source: build-auth
	(cd desktop/agent-host && go test ./...)
	(cd desktop/native/dokod-browser && go test ./...)
	$(PNPM) --dir desktop run typecheck
	$(PNPM) --dir desktop exec tsc -p daemon
	$(PNPM) --dir desktop test
	$(PNPM) --dir desktop run build
