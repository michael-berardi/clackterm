# ClackTerm: `make bundle` builds ClackTerm.app, `make build` only the program.
# Needs macOS with Apple's command line tools, Clack 0.10.12+, Bezel 0.7.12+ and Node 22.18+ (for the page's bundler only).

PREFIX ?= $(HOME)/.local
APPDIR ?= /Applications
CLACK ?= clack
BEZEL ?= bezel
BEZEL_SDK ?= $(abspath $(dir $(shell command -v $(BEZEL)))/../share/bezel)

OUT := app/build
SDK := $(CURDIR)/$(OUT)/sdk
ESBUILD := web/node_modules/.bin/esbuild

.PHONY: all build bundle dmg test bench install uninstall clean page sdk icon

all: bundle

build: page sdk
	BEZEL_HOME="$(SDK)" $(BEZEL) build --release --no-bundle -o $(OUT)/clackterm app

bundle: page sdk
	BEZEL_HOME="$(SDK)" $(BEZEL) build --release -o $(OUT)/ClackTerm.app app

dmg: bundle
	rm -rf $(OUT)/dmg-stage $(OUT)/ClackTerm.dmg
	mkdir -p $(OUT)/dmg-stage
	ditto $(OUT)/ClackTerm.app $(OUT)/dmg-stage/ClackTerm.app
	ln -s /Applications $(OUT)/dmg-stage/Applications
	hdiutil create -volname "ClackTerm" -srcfolder $(OUT)/dmg-stage -ov -format UDZO $(OUT)/ClackTerm.dmg >/dev/null
	rm -rf $(OUT)/dmg-stage

$(ESBUILD): web/package-lock.json
	cd web && npm ci --no-audit --no-fund
	touch $@

page: $(ESBUILD)
	mkdir -p app/web/dist
	$(ESBUILD) app/web/src/main.ts --bundle --format=iife --target=safari17 --minify --legal-comments=none --log-level=warning --outfile=app/web/dist/app.js
	cp app/web/index.html app/web/style.css app/web/dist/

# `bezel build` compiles its own source together with the app's. This copy also names the app's package, so that
# the engine and the pseudo-terminals are linked in.
sdk:
	@test -f "$(BEZEL_SDK)/clack.toml" || { echo "Bezel's source is not in $(BEZEL_SDK); run 'make install' in Bezel or set BEZEL_SDK" >&2; exit 1; }
	rm -rf "$(SDK)" $(OUT)/licenses
	mkdir -p "$(SDK)" $(OUT)/licenses
	cp -R "$(BEZEL_SDK)/src" "$(BEZEL_SDK)/platform" "$(SDK)/"
	{ cat "$(BEZEL_SDK)/clack.toml"; printf '\n[dependencies]\nclackterm_app = { path = "%s" }\n' "$(CURDIR)/app"; } > "$(SDK)/clack.toml"
	cp LICENSE NOTICE $(OUT)/licenses/

# Only after a change of icon.svg; the result is in the repository. Needs rsvg-convert.
icon:
	rm -rf $(OUT)/icon.iconset && mkdir -p $(OUT)/icon.iconset
	rsvg-convert -w 1024 -h 1024 app/icon.svg -o $(OUT)/icon.png
	for n in 16 32 128 256 512; do \
	  sips -z $$n $$n $(OUT)/icon.png --out $(OUT)/icon.iconset/icon_$${n}x$${n}.png >/dev/null && \
	  sips -z $$((n * 2)) $$((n * 2)) $(OUT)/icon.png --out $(OUT)/icon.iconset/icon_$${n}x$${n}@2x.png >/dev/null || exit 1; \
	done
	iconutil -c icns $(OUT)/icon.iconset -o app/icon.icns

test: $(ESBUILD) build
	$(CLACK) test engine
	$(CLACK) test app
	cd web && npm run --silent check
	web/node_modules/.bin/tsc -p app/web/tsconfig.json --noEmit
	node --test app/web/src/logic.test.ts
	app/tests/window.sh $(OUT)/clackterm

bench:
	cd engine && $(CLACK) bench

install: bundle
	mkdir -p "$(APPDIR)" "$(PREFIX)/bin"
	rm -rf "$(APPDIR)/.ClackTerm.new.app"
	ditto $(OUT)/ClackTerm.app "$(APPDIR)/.ClackTerm.new.app"
	rm -rf "$(APPDIR)/ClackTerm.app"
	mv "$(APPDIR)/.ClackTerm.new.app" "$(APPDIR)/ClackTerm.app"
	ln -sf "$(APPDIR)/ClackTerm.app/Contents/MacOS/clackterm" "$(PREFIX)/bin/clackterm"

uninstall:
	rm -rf "$(APPDIR)/ClackTerm.app"
	rm -f "$(PREFIX)/bin/clackterm"

clean:
	rm -rf $(OUT) app/web/dist app/.clack-out engine/.clack-out web/dist
