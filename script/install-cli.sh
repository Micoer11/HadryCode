#!/usr/bin/env bash
# Installs the standalone HadryCode CLI on Linux (x64 or arm64, glibc or musl).
#
#   curl -fsSL https://github.com/Micoer11/HadryCode/releases/latest/download/install-cli.sh | bash
#
# Environment variables:
#   HADRYCODE_VERSION       Release version to install (default: latest)
#   HADRYCODE_INSTALL_DIR   Directory that receives the binary (default: ~/.hadrycode/bin)
set -euo pipefail

REPOSITORY="Micoer11/HadryCode"
RELEASES="https://github.com/${REPOSITORY}/releases"
VERSION="${HADRYCODE_VERSION:-latest}"
INSTALL_DIR="${HADRYCODE_INSTALL_DIR:-${HOME}/.hadrycode/bin}"

info() { printf 'HadryCode: %s\n' "$*"; }
fail() { printf 'HadryCode: error: %s\n' "$*" >&2; exit 1; }

[ -n "${HOME:-}" ] || fail "HOME is not set"

case "$(uname -s)" in
  Linux) ;;
  *) fail "This installer supports Linux only. Download the Windows or desktop build from ${RELEASES}/latest." ;;
esac

case "$(uname -m)" in
  x86_64 | amd64) arch="x64" ;;
  aarch64 | arm64) arch="arm64" ;;
  *) fail "Unsupported CPU architecture: $(uname -m)" ;;
esac

libc=""
if [ -f /etc/alpine-release ] || (ldd --version 2>&1 || true) | grep -qi musl; then
  libc="-musl"
fi

asset="hadrycode-cli-linux-${arch}${libc}"
if [ "$VERSION" = "latest" ]; then
  base="${RELEASES}/latest/download"
else
  tag="v${VERSION#v}"
  base="${RELEASES}/download/${tag}"
fi
url="${base}/${asset}"

if command -v curl >/dev/null 2>&1; then
  download() { curl -fsSL "$1" -o "$2"; }
elif command -v wget >/dev/null 2>&1; then
  download() { wget -qO "$2" "$1"; }
else
  fail "curl or wget is required to download HadryCode."
fi

tmp="$(mktemp -d)"
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT

info "Downloading ${asset} (${VERSION})..."
download "$url" "${tmp}/hadrycode" || fail "Download failed: ${url}"

# Verify the published checksum when the release provides one.
if download "${base}/SHA256SUMS.txt" "${tmp}/SHA256SUMS.txt" 2>/dev/null; then
  if command -v sha256sum >/dev/null 2>&1; then
    expected="$(awk -v file="$asset" '$2 == file || $2 == "*"file { print $1; exit }' "${tmp}/SHA256SUMS.txt")"
    if [ -n "$expected" ]; then
      actual="$(sha256sum "${tmp}/hadrycode" | awk '{ print $1 }')"
      [ "$expected" = "$actual" ] || fail "Checksum mismatch for ${asset}."
      info "Checksum verified."
    fi
  fi
fi

mkdir -p "$INSTALL_DIR"
if ! cp "${tmp}/hadrycode" "${INSTALL_DIR}/hadrycode.tmp" 2>/dev/null; then
  # Fall back to a user-writable directory when the configured one is not writable.
  INSTALL_DIR="${HOME}/.local/bin"
  mkdir -p "$INSTALL_DIR"
  cp "${tmp}/hadrycode" "${INSTALL_DIR}/hadrycode.tmp"
fi
chmod 755 "${INSTALL_DIR}/hadrycode.tmp"
mv -f "${INSTALL_DIR}/hadrycode.tmp" "${INSTALL_DIR}/hadrycode"

# Make `hadrycode` available in new shells by adding the install directory to PATH once.
path_line="export PATH=\"${INSTALL_DIR}:\$PATH\" # HadryCode CLI"
for rc in "${HOME}/.bashrc" "${HOME}/.zshrc" "${HOME}/.profile"; do
  if [ -f "$rc" ]; then
    grep -Fq "# HadryCode CLI" "$rc" || printf '\n%s\n' "$path_line" >> "$rc"
  elif [ "$rc" = "${HOME}/.bashrc" ]; then
    printf '\n%s\n' "$path_line" >> "$rc"
  fi
done

# Link into a directory that is usually already on PATH so `hadrycode` works right away.
for target in /usr/local/bin "${HOME}/.local/bin"; do
  if [ -d "$target" ] && [ -w "$target" ] && [ "$target" != "$INSTALL_DIR" ]; then
    ln -sf "${INSTALL_DIR}/hadrycode" "${target}/hadrycode" 2>/dev/null || true
  fi
done

"${INSTALL_DIR}/hadrycode" --version >/dev/null 2>&1 || fail "The installed binary could not run on this system."

installed_version="$("${INSTALL_DIR}/hadrycode" --version 2>/dev/null | head -n 1)" || installed_version="hadrycode"
info "Installed ${installed_version:-hadrycode} to ${INSTALL_DIR}/hadrycode"
info "Open a new terminal (or run: export PATH=\"${INSTALL_DIR}:\$PATH\") and start HadryCode with:"
printf '\n  hadrycode --help\n  hadrycode serve --hostname 0.0.0.0 --port 4096\n\n'
