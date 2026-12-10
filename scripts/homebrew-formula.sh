#!/bin/sh
# Prints Formula/shirabe.rb for lostcoords/homebrew-tap from a published release's SHA256SUMS.
#
#   scripts/homebrew-formula.sh 0.1.0 > ../homebrew-tap/Formula/shirabe.rb
#
# SHIRABE_RELEASE_URL reads SHA256SUMS from another directory (file:// works), for testing.
set -eu

if [ $# -ne 1 ]; then
  echo "usage: $0 VERSION" >&2
  exit 2
fi
version=${1#v}
download="https://github.com/lostcoords/shirabe-cli/releases/download/v$version"
release=${SHIRABE_RELEASE_URL:-$download}

case "$release" in
  file://*) sums=$(cat "${release#file://}/SHA256SUMS") ;;
  *) sums=$(curl -fsSL "$release/SHA256SUMS") ;;
esac

# sha TARGET prints the archive's SHA-256, or fails when the release lacks it.
sha() {
  asset="shirabe-$1.tar.gz"
  sum=$(printf '%s\n' "$sums" | awk -v asset="$asset" '$2 == asset { print $1 }')
  if [ -z "$sum" ]; then
    echo "$asset is not in $release/SHA256SUMS" >&2
    exit 1
  fi
  echo "$sum"
}

# Resolve every checksum before printing, so a missing one prints no partial formula.
darwin_arm=$(sha aarch64-apple-darwin)
darwin_intel=$(sha x86_64-apple-darwin)
linux_arm=$(sha aarch64-unknown-linux-gnu)
linux_intel=$(sha x86_64-unknown-linux-gnu)

cat <<RUBY
class Shirabe < Formula
  desc "Look up Japanese words and kanji with the Shirabe dictionary from the terminal"
  homepage "https://github.com/lostcoords/shirabe-cli"
  version "$version"
  license "MIT"

  on_macos do
    on_arm do
      url "$download/shirabe-aarch64-apple-darwin.tar.gz"
      sha256 "$darwin_arm"
    end
    on_intel do
      url "$download/shirabe-x86_64-apple-darwin.tar.gz"
      sha256 "$darwin_intel"
    end
  end

  on_linux do
    on_arm do
      url "$download/shirabe-aarch64-unknown-linux-gnu.tar.gz"
      sha256 "$linux_arm"
    end
    on_intel do
      url "$download/shirabe-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "$linux_intel"
    end
  end

  def install
    bin.install "shirabe"
    doc.install "MIT-LICENSE", "README.md"
  end

  test do
    assert_match "shirabe #{version}", shell_output("#{bin}/shirabe --version")
  end
end
RUBY
