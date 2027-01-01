#!/usr/bin/env bash
set -euo pipefail

# HadryCode Korean IME Fix Installer
# https://github.com/Micoer11/HadryCode/issues/14371
#
# Patches HadryCode to prevent Korean (and other CJK) IME last character
# truncation when pressing Enter in Kitty and other terminals.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/claudianus/opencode/fix-zhipuai-coding-plan-thinking/patches/install-korean-ime-fix.sh | bash
#   # or from a cloned repo:
#   ./patches/install-korean-ime-fix.sh

RED='\033[0;31m'
GREEN='\033[0;32m'
ORANGE='\033[38;5;214m'
MUTED='\033[0;2m'
NC='\033[0m'

HADRYCODE_DIR="${HADRYCODE_DIR:-${HADRYCODE_DIR:-$HOME/.hadrycode}}"
HADRYCODE_SRC="${HADRYCODE_SRC:-${HADRYCODE_SRC:-$HOME/.hadrycode-src}}"
FORK_REPO="${FORK_REPO:-https://github.com/claudianus/opencode.git}"
FORK_BRANCH="${FORK_BRANCH:-fix-zhipuai-coding-plan-thinking}"

info()  { echo -e "${MUTED}$*${NC}"; }
warn()  { echo -e "${ORANGE}$*${NC}"; }
err()   { echo -e "${RED}$*${NC}" >&2; }
ok()    { echo -e "${GREEN}$*${NC}"; }

need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    err "Error: $1 is required but not installed."
    exit 1
  fi
}

need git
need bun

# ── 1. Clone or update fork ────────────────────────────────────────────
if [ -d "$HADRYCODE_SRC/.git" ]; then
  info "Updating existing source at $HADRYCODE_SRC ..."
  git -C "$HADRYCODE_SRC" fetch origin "$FORK_BRANCH"
  git -C "$HADRYCODE_SRC" checkout "$FORK_BRANCH"
  git -C "$HADRYCODE_SRC" reset --hard "origin/$FORK_BRANCH"
else
  info "Cloning fork (shallow) to $HADRYCODE_SRC ..."
  git clone --depth 1 --branch "$FORK_BRANCH" "$FORK_REPO" "$HADRYCODE_SRC"
fi

# ── 2. Verify the IME fix is present in source ────────────────────────
PROMPT_FILE="$HADRYCODE_SRC/packages/cli/src/cli/cmd/tui/component/prompt/index.tsx"
if [ ! -f "$PROMPT_FILE" ]; then
  err "Prompt file not found: $PROMPT_FILE"
  exit 1
fi

if grep -q "setTimeout(() => setTimeout" "$PROMPT_FILE"; then
  ok "IME fix already present in source."
else
  warn "IME fix not found. Applying patch ..."
  # Apply the fix: replace onSubmit={submit} with double-deferred version
  sed -i 's|onSubmit={submit}|onSubmit={() => {\n                // IME: double-defer so the last composed character (e.g. Korean\n                // hangul) is flushed to plainText before we read it for submission.\n                setTimeout(() => setTimeout(() => submit(), 0), 0)\n              }}|' "$PROMPT_FILE"
  if grep -q "setTimeout(() => setTimeout" "$PROMPT_FILE"; then
    ok "Patch applied."
  else
    err "Failed to apply patch. The source may have changed."
    exit 1
  fi
fi

# ── 3. Install dependencies ────────────────────────────────────────────
info "Installing dependencies (this may take a minute) ..."
cd "$HADRYCODE_SRC"
bun install --frozen-lockfile 2>/dev/null || bun install

# ── 4. Build (current platform only) ──────────────────────────────────
info "Building HadryCode for current platform ..."
cd "$HADRYCODE_SRC/packages/cli"
bun run build --single

# ── 5. Install binary ──────────────────────────────────────────────────
mkdir -p "$HADRYCODE_DIR/bin"

PLATFORM=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)
[ "$ARCH" = "aarch64" ] && ARCH="arm64"
[ "$ARCH" = "x86_64" ] && ARCH="x64"
[ "$PLATFORM" = "darwin" ] && true
[ "$PLATFORM" = "linux" ] && true

BUILT_BINARY="$HADRYCODE_SRC/packages/cli/dist/cli-${PLATFORM}-${ARCH}/bin/hadrycode"

if [ ! -f "$BUILT_BINARY" ]; then
  BUILT_BINARY=$(find "$HADRYCODE_SRC/packages/cli/dist" -name "hadrycode" -type f -executable 2>/dev/null | head -1)
fi

if [ -f "$BUILT_BINARY" ]; then
  if [ -f "$HADRYCODE_DIR/bin/hadrycode" ]; then
    cp "$HADRYCODE_DIR/bin/hadrycode" "$HADRYCODE_DIR/bin/hadrycode.bak.$(date +%Y%m%d%H%M%S)"
  fi
  cp "$BUILT_BINARY" "$HADRYCODE_DIR/bin/hadrycode"
  chmod +x "$HADRYCODE_DIR/bin/hadrycode"
  ok "Installed to $HADRYCODE_DIR/bin/hadrycode"
else
  err "Build failed - binary not found in dist/"
  info "Try running manually:"
  echo "  cd $HADRYCODE_SRC/packages/cli && bun run build --single"
  exit 1
fi

echo ""
ok "Done! Korean IME fix is now active."
echo ""
info "To uninstall and revert to the official release:"
echo "  curl -fsSL https://hadrycode.ai/v2/install | bash"
echo ""
info "To update (re-pull and rebuild):"
echo "  $0"
