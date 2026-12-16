#!/usr/bin/env bash
set -euo pipefail

. /rust/env
rustup target add wasm32-unknown-unknown

mkdir -p "$HOME/.cargo/bin" /tmp/trunk-bin
curl -fsSL "https://github.com/trunk-rs/trunk/releases/download/v0.22.2/trunk-x86_64-unknown-linux-gnu.tar.gz" -o /tmp/trunk.tar.gz
echo "26fca8a9952e46cd7d8b8b9a2e2c1786c090fc14b8e10b6678ab4d0f9f1a385f  /tmp/trunk.tar.gz" | sha256sum -c -
tar -xzf /tmp/trunk.tar.gz -C /tmp/trunk-bin
TRUNK_BIN="$(find /tmp/trunk-bin -type f -name trunk -print -quit)"
test -n "$TRUNK_BIN"
install -m 755 "$TRUNK_BIN" "$HOME/.cargo/bin/trunk"
export PATH="$HOME/.cargo/bin:$PATH"

cd rust/frontend
trunk build --release
