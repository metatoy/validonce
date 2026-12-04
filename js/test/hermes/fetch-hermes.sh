#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC

# Downloads the Hermes command-line engine (a pinned release, checked by SHA-256) into
# test/hermes/bin/ and prints its path. npm only ships the Hermes compiler (hermes-compiler), not a
# runnable engine, so this uses the CLI tarballs of the facebook/hermes GitHub release.
set -euo pipefail

VERSION=v0.13.0
case "$(uname -s)" in
  Linux) ASSET=hermes-cli-linux.tar.gz; SHA=aead6eb0b8f563bb022354352eae32dad96c933330b6c1941b6db17674ca68ae ;;
  Darwin) ASSET=hermes-cli-darwin.tar.gz; SHA=f16b0214f7b96eccbd47766f5a3914e847a4387649b2f6b60820d309879200bd ;;
  *) echo "unsupported OS: $(uname -s)" >&2; exit 1 ;;
esac

dir="$(cd "$(dirname "$0")" && pwd)/bin"
if [ -x "$dir/hermes" ]; then echo "$dir/hermes"; exit 0; fi
mkdir -p "$dir"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/$ASSET" "https://github.com/facebook/hermes/releases/download/$VERSION/$ASSET"
if command -v sha256sum >/dev/null; then
  echo "$SHA  $tmp/$ASSET" | sha256sum -c - >&2
else
  echo "$SHA  $tmp/$ASSET" | shasum -a 256 -c - >&2
fi
tar xzf "$tmp/$ASSET" -C "$tmp"
cp "$tmp/hermes" "$dir/hermes"
chmod +x "$dir/hermes"
echo "$dir/hermes"
