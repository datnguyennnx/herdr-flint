.PHONY: install uninstall test check

install:
	bash scripts/install.sh

uninstall:
	bash scripts/uninstall.sh

test:
	cargo test --offline

check:
	herdr-app check "$$HOME/.config/herdr-app/mods/herdr-flints"
