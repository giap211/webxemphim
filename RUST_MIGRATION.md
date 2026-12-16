# Rust Rewrite Plan

## Objective
Replace the Next.js/React/TypeScript application with a Rust application while preserving the current TikShorts UI, mobile-first layout, interactions, and existing user/video data.

## Target architecture
- Frontend: Leptos 0.8 compiled to WebAssembly with Trunk (CSR).
- Backend: Rust HTTP API using Axum-compatible handlers and Vercel's native Rust Functions runtime where applicable.
- Database: existing Neon PostgreSQL; schema and records are preserved, not reset.
- SQL: SQLx with explicit migrations and transactional upgrades.
- Media: retain current YouTube, Videas, Huangguo, APIShort/ShortMax and HLS playback semantics; centralize source adapters, image normalization, cache and retries.
- Hosting: Vercel static output for the Leptos frontend and native Rust functions for API endpoints.

## UI preservation contract
The existing `src/app/globals.css` is copied byte-for-byte into the Rust frontend as the initial styling baseline. The existing page layout, video feed scroll-snap, overlays, comments drawer, add-video flow, Liquid Glass dock, typography, spacing, colors and mobile safe-area behavior must be retained. No redesign is permitted.

## Migration phases
1. **Foundation** — Leptos/Trunk app, CSS baseline, Rust toolchain, CI build checks and Vercel routing.
2. **Read-only data path** — SQLx Neon connection, health endpoint, feed DTOs, source sync status, image proxy.
3. **Core viewing** — feed pagination, one card per series, episode list, YouTube/Videas/HLS playback, search and discovery.
4. **Accounts and social** — session auth, profile, follow, likes, bookmarks, comments, notifications and history.
5. **Creator features** — upload, Videas sync/status, delete own videos, profile management.
6. **Source adapters** — APIShort/ShortMax and Huangguo adapters with request budgets, dedupe, Vietnamese-language metadata handling, retries, timeouts and cache.
7. **Cutover** — parity tests, database compatibility checks, production preview validation, then one production deployment. Keep current production untouched until acceptance.

## Data safety
- Do not drop or truncate existing Neon tables.
- Use additive, reversible SQL migrations.
- Never copy secret values into the repository.
- Keep existing environment variable names where possible; document any required additions.
- Do not change production aliases or deploy production during the migration phases.

## Acceptance gates
- `cargo fmt --check`
- `cargo clippy -- -D warnings`
- frontend `cargo check --target wasm32-unknown-unknown`
- `trunk build --release`
- backend `cargo test`
- API contract tests against existing response shapes
- UI checks for mobile viewport, scroll/swipe, dock position, detail/episode navigation and player playback
- Neon migration verification with existing records preserved
- Vercel preview deployment READY before the single production cutover
