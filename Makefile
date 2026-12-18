HERDR_APP_HOME ?= $(HOME)/.config/herdr-app
FLINTS_BIN_DIR ?= $(HOME)/.local/bin
export HERDR_APP_HOME FLINTS_BIN_DIR

.PHONY: install uninstall test test-js lint check

install:
	bash scripts/install.sh

uninstall:
	bash scripts/uninstall.sh

test:
	cargo test --offline

test-js:
	@if ls tests/js/*.test.mjs >/dev/null 2>&1; then \
		node --test tests/js/*.test.mjs; \
	else \
		echo "no JS tests found (tests/js/*.test.mjs)"; \
	fi

lint:
	@bash -n scripts/install.sh scripts/uninstall.sh scripts/setup-bar.sh scripts/tests/install-test.sh
	@node --check scripts/patch-bar.mjs
	@node --check scripts/patch-layout.mjs
	@find app/mods/herdr-flints -name '*.js' -type f -print0 | xargs -0 -n1 node --check

check:
	herdr-app check "$(HERDR_APP_HOME)/mods/herdr-flints"
