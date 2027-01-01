#!/usr/bin/env bash
# render-homebrew.sh <sign-macos dir> <build-archives dir> <tap dir>: writes Formula hadrycode-v2.rb with the
# hashes of the signed macOS and the Linux archives. The formula name stays a hosting identifier for now.
. "$(dirname "$0")/lib.sh"

macos=$1 archives=$2 tap=$3
sum() { sha256 "$1" | cut -c1-64; }
base="https://hadrycode.ai/files/bin/$HADRYCODE_VERSION"
cat > "$tap/hadrycode-v2.rb" <<FORMULA
# typed: false
# frozen_string_literal: true

class HadryCodeV2 < Formula
  desc "HadryCode - the AI coding agent for the terminal"
  homepage "https://github.com/Micoer11/HadryCode"
  version "$HADRYCODE_VERSION"
  license "MIT"

  depends_on "ripgrep"
  conflicts_with "opencode", because: "both install an agent binary"

  on_macos do
    if Hardware::CPU.arm?
      url "$base/hadrycode-darwin-arm64.zip"
      sha256 "$(sum "$macos/hadrycode-darwin-arm64.zip")"
    else
      url "$base/hadrycode-darwin-x64-baseline.zip"
      sha256 "$(sum "$macos/hadrycode-darwin-x64-baseline.zip")"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "$base/hadrycode-linux-arm64.tar.gz"
      sha256 "$(sum "$archives/hadrycode-linux-arm64.tar.gz")"
    else
      url "$base/hadrycode-linux-x64-baseline.tar.gz"
      sha256 "$(sum "$archives/hadrycode-linux-x64-baseline.tar.gz")"
    end
  end

  def install
    bin.install "hadrycode"
  end
end
FORMULA
cat "$tap/hadrycode-v2.rb"
