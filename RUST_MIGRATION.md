# Rust Rewrite Plan

## Goal
Replace the Next.js/React/TypeScript runtime with a Rust application while preserving the existing TikShorts experience and every existing Neon record.

## Production safety
- Work only on `rust-rewrite` until all acceptance gates pass.
- Do not drop, truncate, reset, or reseed existing production tables.
- Preserve the existing cookie name `tikshorts_session`, JWT HS256 format, environment variable names, and PostgreSQL schema.
- Keep the current production deployment and aliases unchanged until the final cutover.
- Any schema change must be additive, reversible, and separately reviewed.

## Current verified baseline
- Existing UI source: `src/app/page.tsx` and `src/app/globals.css`.
- Existing DB bootstrap/schema contract: `src/lib/db.ts`.
- Existing data tables: users, videos, likes, bookmarks, follows, comments, watch_history, notifications, videas_uploads, reelshort_books, reelshort_episodes, source_sync_state.
- Existing media sources: YouTube, Videas, APIShort and Huangguo; HLS streams are used for short-film episodes.
- Existing frontend API contracts are retained as the compatibility target.

## Implementation phases
1. **Build foundation**
   - Leptos 0.8 + Trunk WebAssembly frontend.
   - Native Vercel Rust functions for API routes.
   - Rust formatting, compile, wasm and release-build checks in CI.
   - Vercel project framework is explicitly set to Rust; install step is skipped and build output is `rust/frontend/dist`.
- Vercel Rust functions use `vercel-rust@4.0.9`; Trunk builds the Leptos WebAssembly frontend.
2. **Read-only data path**
   - SQLx Neon connection and health endpoint.
   - Feed response matches the existing camelCase DTO.
   - Feed supports For You, Following, popular sorting, one-card-per-series, episode-list filtering, likes/bookmarks/follow flags and comments.
   - Completed Videas uploads appear in feed without destructive writes.
3. **Viewing experience**
   - Preserve original CSS, mobile 9:16 layout, scroll-snap and Liquid Glass dock.
   - Implement active-video playback, YouTube iframe, Videas embed and HLS episode playback.
   - Add search/discovery and series episode list.
4. **Accounts and social**
   - Preserve existing HS256 `tikshorts_session` cookie contract.
   - Register/login/logout/me, profile editing, follow, likes, bookmarks, comments, notifications and watch history.
   - Enforce ownership checks for video deletion and profile changes.
5. **Creator and source workflows**
   - Videas upload session, direct/TUS upload handoff, status refresh, playback embed and delete.
   - APIShort/Huangguo sync, episode metadata and playback URL cache.
   - Respect request budgets, deduplicate series/episodes and preserve Vietnamese-language metadata.
6. **Verification and cutover**
   - Rust fmt, clippy, tests, API contract checks, wasm check and Trunk release build.
   - Vercel Preview must reach READY and API health/feed must work with the existing Neon database.
   - Manual smoke tests: swipe, mute, playback for each source, episode list, login/register, comments, like, follow, upload/sync/delete.
   - Only then merge once to main and verify the resulting production deployment.

## Acceptance checklist
- [ ] No missing UI controls or changed visual baseline.
- [ ] Feed DTO and all endpoint response shapes match current client contracts.
- [ ] All existing Neon data is readable and unchanged.
- [ ] YouTube, Videas and HLS episodes play.
- [ ] Account/social/creator features work end-to-end.
- [ ] `cargo fmt --all -- --check` passes.
- [ ] `cargo check --bins` passes.
- [ ] `cargo check --manifest-path rust/frontend/Cargo.toml --target wasm32-unknown-unknown` passes.
- [ ] `trunk build --release` passes.
- [ ] Vercel Preview is READY and passes runtime smoke tests.
- [ ] Main is merged only after all gates pass.
