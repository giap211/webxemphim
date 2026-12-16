#!/usr/bin/env bash
set -euo pipefail

# The Vercel build image uses an older glibc than the prebuilt Trunk release.
# Compile Trunk on the build image so the executable matches its libc.
. /rust/env
rustup target add wasm32-unknown-unknown
cargo install trunk --version 0.22.2 --locked
export PATH="$HOME/.cargo/bin:$PATH"

cd rust/frontend
trunk build --release
