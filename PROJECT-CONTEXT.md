# Jengram project context

## Objective

Build a production-oriented, original social networking application called Jengram. This document is the handoff record for future agents; update it after each substantial change and verification pass.

## Workspace and current status

- Workspace: `C:\Users\jeeva\OneDrive\myProjects\JenGram`.
- Started as an almost empty directory containing only `.dist`; it was not a Git repository.
- V1 application source is being built in `apps/api` and `apps/web`.
- `reverse-engineer-anything` skill version 63 is installed and 274 REA tools are exposed in the active MCP session.
- V1 and V2 browser testing are complete (15 and 24 checks, respectively; see `DEMO-REPORT.md`). Focused REA JavaScript analyses, five feature traces, and a V1/V2 comparison have retained Evidence. Coverage is partial; details and IDs are in `DEMO-REPORT.md`.
- User supplied a Jengram logo image. The original app mark currently uses a hand-authored SVG adaptation at `apps/web/public/jengram-mark.svg`; the source image was not present as a local workspace file.
- User later asked for the newly supplied logo to replace the mark pixel-for-pixel, without edits. No PNG/JPG/WebP is present in the workspace, so the existing SVG remains in use until the original image file is placed at `apps/web/public/jengram-logo.png`. Keep the source file byte-identical and only size it with layout CSS.

## Technology decisions

- Monorepo using npm workspaces.
- API: Node.js 24+, Fastify 5, PostgreSQL 17, parameterized SQL via `pg`, WebSockets through `@fastify/websocket`.
- Web: React 19, Vite 7, React Router, Lucide icons, custom CSS.
- Passwords: built-in Node `scrypt`; sessions are opaque random tokens whose SHA-256 digests are stored in PostgreSQL. The browser receives an HttpOnly SameSite cookie, Secure in production.
- Media: local persistent file storage is the no-account development default; S3-compatible cloud storage is supported by `STORAGE_DRIVER=s3`. Public social assets and private message attachments use separate buckets in S3 mode. Private media endpoints check conversation membership.
- Local run uses Vite proxying `/api`, `/media`, and `/health` to Fastify. Docker serves frontend + API through one Nginx origin to keep cookies and WebSockets straightforward.
- No external cloud credentials or public domain were supplied; local development and functional checks should still work.

## Project structure

- `apps/api/src/server.js`: REST routes, auth/session middleware, SQL-backed features, WebSocket message persistence and broadcast.
- `apps/api/src/auth.js`: scrypt, opaque session tokens, cookie handling, authentication and Origin checks.
- `apps/api/src/storage.js`: upload validation, local file backend and S3-compatible public/private backends.
- `apps/api/src/env.js`: root `.env` loader for workspace scripts.
- `apps/api/sql/schema.sql`: PostgreSQL schema.
- `apps/web/src/App.jsx`: authentication and all app views (feed, stories, explore, profiles, notifications, conversations, creation/edit modals).
- `apps/web/src/api.js`: cookie-authenticated API access and media upload helper.
- `apps/web/src/styles.css`: responsive visual system.
- `apps/web/public/jengram-mark.svg`: original vector mark adapted from the supplied logo.
- `docker-compose.yml`: persistent Postgres + API + frontend stack.
- `tests/cross-browser.mjs`: real-time two-user messaging check across separate Chrome and Edge browser processes.
- `README.md`: setup, deploy, storage, and security instructions.
- `DEMO-REPORT.md`: observed build, deployment, functional-test, and REA status.

## Implemented and verified in V1

- Registration/login/logout; user profile display and edit, avatar uploads.
- Search profiles; follow/unfollow; home feed from followed users and self.
- Photo/video post publishing, ownership-only post deletion, likes, comments.
- 24-hour image stories.
- Explore feed, notifications for follows/likes/comments/messages.
- One-to-one conversations, persisted history, real-time WebSocket messages, image attachments.
- Message access checks at both history and private-media endpoints.
- SQL parameterization, password hashing, cookie-backed sessions, rate limits, Origin check, file owner/type/size validation.

## Current task sequence

1. V1 code is in `apps/`; an isolated source snapshot is retained in `versions/v1/`.
2. V1 two-account testing passed; exact coverage is in `DEMO-REPORT.md`.
3. V1 REA analysis and traces are complete at the partial coverage described in `DEMO-REPORT.md`; reuse Evidence IDs there.
4. V2 source originated in OneDrive-backed `versions/v2/`; `versions/v2-stable/` was the stable REA analysis copy. `v2-source/` is the regular-file mirror committed to GitHub. Work from `v2-source/` when changing V2; the two `versions/` directories are ignored local copies.
5. V2 REA analysis and comparison are complete but partial. Parent Evidence IDs and observed REA diff counts are in `DEMO-REPORT.md`; reuse these rather than repeating analysis.
6. GitHub `main` includes the V2 source mirror, REA report, and latest verification updates. Exact-logo replacement is pending the original image file being available in the workspace.

## Known gaps / decisions to revisit

- `v2-source/` contains the checked-in V2 API/UI and additive SQL for group conversations, reactions, typing, presence, and sender-only edit/soft-delete routes. The expanded 24-check browser run passes against four separate sessions in one browser process, including non-member denials. V1 one-to-one live messaging has also passed between separate Chrome and Edge processes. A second physical device and external network deployment were not available.
- To reproduce V2 locally from PowerShell, start `node v2-source\apps\api\src\server.js` from the workspace root with `PORT=4100`, `DATABASE_URL=postgres://jengram:jengram_local_only@localhost:5433/jengram`, `WEB_ORIGIN=http://127.0.0.1:5174`, and `STORAGE_DRIVER=local`. In another terminal run Vite from `v2-source\apps\web` on port 5174. Then from the workspace root set `$env:E2E_ORIGIN='http://127.0.0.1:5174'` and `$env:E2E_V2='1'`, and run `npm run test:e2e`.
- Online presence, typing, and realtime delivery currently use one Fastify process. Add a shared pub/sub layer before running multiple replicas.
- The `apps/api` start script loads schema SQL on every startup. For production, replace startup DDL with a versioned migration runner.
- Deployment provider/domain, production PostgreSQL URL, S3 bucket names, and server-side storage credentials need to be supplied by the operator. Do not commit secrets.
- Add an external security review, backups, image/video transcoding, moderation/reporting, account deletion/data export, privacy controls, and automated abuse controls before broad public launch.

## History

- 2026-12-05: Created npm workspace and initial V1 API, schema, React/Vite UI, logo adaptation, Docker deployment files, and setup docs. npm packages installed. Vite production build passed (initial build). Docker was installed but its service started stopped; launching Desktop led Docker Engine to respond. PostgreSQL image pull started and was still in progress at last check. A first attempt to use the old `minio/minio` Docker Hub images failed because those images are no longer published there; removed MinIO from the local stack and chose local persistent storage for development plus S3-compatible cloud storage for deployment.
- 2026-12-05: Started Docker Desktop, PostgreSQL 17 became healthy. Implemented/fixed cross-origin stateful API handling and tested browser interactions across independent Chrome contexts. The V1 end-to-end run passed all nine checks including account isolation and denied private-message history/media for a non-member. Raised API rate limit default to 240/min to support normal test runs. Created source-only `versions/v1` and `versions/v2` snapshots. REA analysis attempt timed out at 450 seconds with no Evidence IDs; prepared the REA client timeout configuration for 900 seconds, which needs a Codex reconnect.
- 2026-12-05: Fixed the removed MinIO service in `db:up`, replaced the destructive reset script with a safe `db:recreate`, and moved the local Compose PostgreSQL host port to 5433 after port 5432 could not be rebound. Compose config and image builds pass; Compose services run, PostgreSQL is healthy, and `/health` returns 200. The nine-check browser test also passed against the Compose app at port 8080. V1 unit tests (4 API tests) and build pass. Implemented V2 group/reaction/typing/presence/edit/delete source and additive schema; the V2 API syntax and web bundle pass. The extended 18-check browser run against V2 passes, including group membership and non-member denial. REA client remains pending reconnect/recovery because the initial 450-second call returned no result or Evidence ID.
- 2026-12-05: Initialized Git from the existing README-only GitHub `main`, committed and pushed the Jengram API, client, deployment/test assets, docs, REA records, and V2 mirror in ordered project milestones. Re-ran `npm test` (4 API checks pass, zero web tests), `npm run build` (pass), and the 9-check Compose browser suite (pass with `E2E_ORIGIN=http://localhost:8080`). A first E2E attempt with `127.0.0.1` received 403 because Compose is configured to accept the `localhost:8080` Origin; rerunning with the configured origin passed. Exact logo replacement remains pending receipt of the image as a workspace file. Commit `51e2487` was the HEAD at that milestone.
- 2026-12-05: Added incoming-only REA traces for each of the five requested endpoints and expanded the report with source-linked implementation flows and observed/inferred/unknown distinctions. The incoming graphs narrow to package/artifact/source-module/endpoint provenance, not function-level execution; partial coverage is explicit. Latest pushed commit: `d955bef`.
- 2026-12-05: Expanded `tests/e2e.mjs` with profile/avatar editing, story publishing, notifications/read state, and post deletion. Re-ran the suite: 13 V1 checks passed against Docker Compose; 22 checks passed against the checked-in `v2-source/` API/UI (including group messaging and non-member authorization cases). V2 API and Vite processes were stopped after the run. The external-device limitation remains documented. Latest code source remains the V2 mirror under `v2-source/`; user’s exact raster logo is still not available locally. Current pushed HEAD at this checkpoint: `ed635fb`.
- 2026-12-05: Added `/media` proxying to both Vite development servers and configurable API/auth rate limits with secure defaults, so repeated browser checks are practical without weakening ordinary defaults. Expanded E2E checks now decode uploaded avatar/story/post/private-message images and exercise follow/unfollow/refollow. Docker Compose V1 E2E passed all 15 checks using temporary elevated limits; API was recreated afterward using defaults. V2 browser suite passed all 24 checks in local development. Existing API tests and production builds passed in the preceding verification pass. Exact user-provided logo bytes are still not in the workspace; the current SVG is an adaptation, not the supplied raster. External hosting/domain/database/S3 credentials and a second physical device are not available. Verification milestone pushed to GitHub `main` as `bef5cc7`.
- 2026-12-05: Ran a true cross-browser realtime test using independent Google Chrome and Microsoft Edge processes and newly registered accounts against both local Vite/Fastify and the Docker Compose app. Messages and replies arrived live in both directions. The test exposed an incorrect peer ID in conversation-list API data; corrected object spread order in both V1 and V2 and added a peer/profile identity assertion. The cross-browser suite passes after the fix. API tests (4/4), V1 production web build, both API syntax checks, Docker Compose config validation, Docker API rebuild, and `/health` pass. Compose authentication limits were restored to their defaults after repeat registration checks. Exact logo file and public-hosting credentials remain unavailable. Pushed to GitHub `main` as `c1ee4e2`.
- 2026-12-05: Expanded `DEMO-REPORT.md` with source-corroborated architecture details for frontend/backend entry points, PostgreSQL tables, media storage, WebSocket flow, and clear REA evidence limits. In the current REA MCP session, `inspect_analysis_view` returned `Transport closed` twice; no new analysis was started. Retained Evidence IDs are still recorded in the report; retry REA inspection after the MCP connection is restored. Latest pushed docs commit: `d1b25da`.
- 2026-12-05: Revalidated V2 after the peer-ID fix. The 24-check suite passed against the actual `v2-source/apps/web` UI and V2 API, including private image decoding and all group chat/presence/typing/reaction/edit/delete cases. First setup attempt omitted the local Compose database port; a second accidentally served V1 UI against V2 API; final pass explicitly used PostgreSQL on 5433, the V2 Vite workspace, and process-only test rate caps. Stopped the temporary V2 API/Vite servers afterward; Compose V1 remains healthy with default API/auth limits. Latest pushed commit: `b6f6c73`.


## Latest continuation: demo feed, notification sound, responsive browser check

- Added bundled sample content in `apps/api/demo-media/`: four locally served Pexels nature photos and one MDN CC0 flower video. `CREDITS.md` links each source/license. API startup idempotently seeds a non-login `@jengram_moments` user and five posts into local PostgreSQL; S3 mode uploads assets to the configured public bucket. `/api/feed` includes only this curated account in addition to the signed-in user's content and followed people. It does not add seeded posts to users' own profiles. V2 has the same source and bundled files.
- Added global authenticated WebSocket notification subscriptions for follow, like, comment, and message notifications. The web app plays a short Web Audio chime by default and exposes a mute control in desktop sidebar/mobile header, saved in localStorage. Browsers may defer sound until a user gesture.
- Confirmed a React/Vite build; `npm test` (4 API tests; web workspace currently defines no unit tests); Docker image rebuild and Compose stack healthy; `/health` returns `ok`. Expanded `tests/cross-browser.mjs` run passed with fresh Chrome and Edge accounts: Explore discovery, follow, notification sound code (mocked AudioContext assertion), direct chat both directions, 5 curated feed cards, 4 loaded photos, mobile 390px navigation/no horizontal overflow, sound preference persistence, and desktop 1440px/no overflow. This is browser automation on one host, not separate physical devices.
- Security boundary: session/auth/origin checks and private conversation storage remain; **chat text is still plaintext at the API/DB and E2EE is not implemented**. Implement and independently review a supported cryptographic protocol plus encrypted image upload and key verification before treating messages as private or exposing the service to sensitive conversations.
- REA: first attempts on the live OneDrive source directories stopped with `artifact_changed` because `node_modules/.vite` / synced entries changed during inventory. A stable selected source snapshot at `%LOCALAPPDATA%\Temp\jengram-rea-source-20261205` completed. App evidence `ev_93561f02f92ec047666a90ec206b06c5fd4306fca62093f09c39d78e93d343aa`; parent graph `ev_03b5a760ba5165ece0fb99ddc01f6bc89e52c62d31422b62068699700cbb0c2d`; 7 JS sources parsed, no syntax failures, application coverage complete, semantic coverage unknown/partial (5,381 semantic unknowns). Exact module view included App/API/auth/storage. Route inventory produced only a low-confidence `/login` string candidate, not a complete app route set. The server-module trace `ev_5d97878a7bc375e53c19eac2a0fc4a3cdf67adb566a9ee870531f0619f8fcbb0` matched 2 module nodes / 99 nodes / 140 edges (38 observed and 236 inferred facts), and explicitly does not establish execution/reachability. Auth/post/follow/upload traces are similarly broad; a `message.send` seed produced no application-graph match, which is not evidence the feature is absent. For feature behavior, cite the cross-browser test rather than overstating these static traces. Production bundle REA parent graph `ev_b0c3ae1aabcef763123d7d681b4a2667932d0c7375789ac4c57f015a6e82f776`, digest `b031cd9f02fd1062d6c2e4d7730f3dfd0ef5370c4c495a1aae5e38308bdd1da7`, had partial semantic graph coverage with 16,446 unknowns and 19 limitations.
- Deployment: Docker Compose still serves locally at port 8080 with persistent PostgreSQL/media volumes. `DOCKER_WEB_ORIGINS` now accepts exact comma-separated origins and Secure cookies default on. `cloudflared` 2026.12.0 is installed by WinGet but not on the current shell PATH; its binary is under `%LOCALAPPDATA%\Microsoft\WinGet\Packages\Cloudflare.cloudflared_Microsoft.Winget.Source_8wekyb3d8bbwe\cloudflared.exe`. No stable domain/hosting account or production storage credentials are configured. A Quick Tunnel can provide only an ephemeral demo URL; it must be allowlisted and will require API recreation when it changes.
