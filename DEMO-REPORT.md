# Jengram demo and verification report

Date: 2026-12-05 (local time)

## Application

Jengram is an original React/Vite frontend and Fastify/PostgreSQL backend. V1 includes accounts, profile editing, following, photo/video posts, stories, feed/explore, likes, comments, notifications, private one-to-one chat, and private image attachments. Authentication uses scrypt password hashes and HttpOnly session cookies. Conversation history and media routes check membership. Local media is persistent for development; an S3-compatible adapter is available for deployment. The supplied brand artwork is represented by the custom SVG mark in `apps/web/public/jengram-mark.svg`.

## V1 verification

- `npm test`: passed, 4 API tests; the web workspace currently has no unit tests.
- `npm run build`: passed.
- Initial browser end-to-end run passed nine checks using separate Chrome contexts for two members and a third non-member: account registration/login; follow; photo post; feed visibility, like and comment; real-time text; private image upload/delivery; logout/login; and denial of private conversation history and image access to a non-member.
- The initial nine-check run passed against the built Docker Compose app at `http://localhost:8080`. Both Docker images built, all three Compose services started, PostgreSQL reported healthy, and `/health` through Nginx returned HTTP 200.
- Current-workspace revalidation: `npm test` passed all 4 API tests (the web workspace has no unit tests), `npm run build` passed, and the expanded 15-check E2E suite passed against Compose with `E2E_ORIGIN=http://localhost:8080`. In addition to profile/avatar editing, stories, notifications, follow/unfollow, and post deletion, checks decode uploaded avatar, story, post, and private message images. Authentication limits were temporarily raised only for repeat browser testing, then the API was recreated with the documented defaults.
- Separate-browser runtime verification: `npm run test:cross-browser` passed with two newly registered accounts, one in Google Chrome and one in Microsoft Edge. Both users created a one-to-one conversation and exchanged live messages in both directions. The check also verifies conversation-list peer IDs against the actual profile ID. It passed against both Vite + Fastify and the rebuilt Docker Compose app at `http://localhost:8080`; no physical second device or external network was used.
- Screenshot: `.dist/jengram-demo.png`.
- PostgreSQL 17 was started locally in Docker and reported healthy. The V1 API and Vite development server were run locally.

## V2 work and status

An isolated V1 snapshot is retained in `versions/v1/`; `v2-source/` is the checked-in regular-file V2 mirror. V2 adds group conversations, emoji reactions, typing events, connection presence events, and sender-only message editing and soft deletion, with additive SQL schema changes and a small web UI for those actions. The V2 API passes `node --check` and the V2 web bundle builds successfully.

The expanded E2E suite passed all 24 checks against the checked-in `v2-source/` snapshot: 15 core checks plus group creation, group history denial for a fourth non-member, online presence updates, typing notifications, real-time group delivery to two other members, denial of non-member edits, reactions, sender edit, and sender soft deletion. This run used separate browser contexts for three members and a fourth non-member. To reproduce, start the V2 API/web on ports 4100/5174 and set `E2E_ORIGIN=http://127.0.0.1:5174` and `E2E_V2=1`. This validates separate sessions in one browser process on one machine; it is not a test from separate physical devices or an external network.

## REA analysis and evidence

REA returned a focused V1 JavaScript analysis on the stable source snapshot `.dist/rea-v1` (10 selected paths, 8 parsed JavaScript files, 0 parse failures). Parent Evidence: `ev_07f808000f8c1e8e19e39549dbdcd3c6e99c77e9ee92274cd14ba9dd83a7243a`; summary view: `ev_01db56c8dfe3e4ebc75153e9e46c472402c1793a83b406c146303ee12ce13a10`. Module page (first 12 of 77 modules): `ev_2b41933eab20580fb01baf892bb4023f172e6158c4aaaba8084abd93f55c78ba`. The observed page includes API server, auth, env, storage, Vite config, and React entry/app modules. Static endpoint facts include `/api/auth/register`, `/api/auth/login`, `/api/posts`, `/api/follows/:userId`, `/api/realtime`, `/api/conversations/:conversationId/messages`, and upload/media routes. It identifies the Fastify API, React/Vite client, auth/storage modules, backend endpoint candidates, and frontend API calls. Analysis coverage is **partial**: 4 inventoried files were outside the selected source set, with 4 application unknowns and 5,007 semantic unknowns. This static graph does not prove runtime reachability.

Focused feature traces were run from V1 endpoint nodes. The bidirectional run reaches the connected application graph (98 nodes, 137 edges, 26 paths). A second incoming-only trace anchors each route with a smaller provenance graph (5 nodes, 4–5 edges; 0 terminal execution paths). Both modes report partial source coverage.

| Feature / endpoint | Seed node | Bidirectional Trace Evidence | Incoming Trace Evidence |
|---|---|---|
| Registration/login `/api/auth/register` | `jag_node_763678b0685e67f80df3c38c91d495f3e1bca4f33bbd23dc5bcf54da4b719ce6` | `ev_ead7fdc67f61f3f4fbdec79e744704da3b62fdbc36b0a28c1ffc1d668ec09623` | `ev_b98fc2d1854c281d907d5a3cc8625288e5b8f8f87c61818af2c3c43b13efd60e` |
| Post creation `/api/posts` | `jag_node_1d67f931fb13a8ae33d9f9397adcc54d3cfff9eb7f12afb3b7b8c4a1e341be77` | `ev_632768993e88a29a902ed9e626db1c4eb9faa5b0020d8e78c2ed83748e6f2ea8` | `ev_64f11abfc70e90f6a54c0c9afb109f7ede35cc36592a8f81b5ef38428a192f2d` |
| Follow `/api/follows/:userId` | `jag_node_b89c76fb9eba0512dc1e416cbfa28e29101b0826ffe22902633b56b9f0519ef6` | `ev_08edcdfe790f9b7cac3e1be0093cf779d34eb7b46e2d76df922dab5b87e126d3` | `ev_57c7791f0d519110d96cec05f5786de4273453f4444c98961734cf56444b3371` |
| Real-time messaging `/api/realtime` | `jag_node_df4a4f409437387a1f05fd1a38d5001c51e8a35f694e3c0280bf04fd37adbfaa` | `ev_0c848b5c2e815ac85fcf2f6f0decf4a6ddd1653f90bb80151b9c59490ba209fb` | `ev_ca6995bc5ab2acb0a5d16a8125a6fbb175b1eda59ee2f168ac9eda7dd7b5b00a` |
| Image upload `/api/uploads/presign` | `jag_node_5cd67363077a03987bc92ff5a3f61f9cee64cb348b37be5a0e096db5ce4e0354` | `ev_396e6793267f8b2a195552acf1e1e820f61a5f42335768e53b4ace59711846c2` | `ev_dfa9fe7ace51f0e01099adfb157c238a9b1837799573ccd37c7d54f6a6cf9d87` |

REA classified the endpoint nodes as low-confidence static candidates. The incoming graphs link the API package, app artifact, JavaScript asset, `apps/api/src/server.js` module and endpoint; those are provenance relationships, not a route-handler execution trace. Cross-component calls and runtime reachability remain unknown to this analysis. Source inspection and two-account browser runs supply the functional flow evidence:

- **Registration/login:** `apps/web/src/api.js` sends cookie-authenticated `/api` requests. The registration route validates fields, derives a scrypt password hash, inserts the user, creates a stored session-token hash, and sets an HttpOnly cookie (`apps/api/src/server.js:57-82`, `apps/api/src/auth.js:8-22`). E2E observed both independent accounts register/login and a later logout/login.
- **Post publishing:** the compose UI calls `uploadFile(file, 'post')`, then posts the returned media key to `/api/posts` (`apps/web/src/App.jsx:88`, `apps/web/src/api.js:15-21`). The API checks media ownership, purpose, size and type before inserting the post (`apps/api/src/server.js:92-107,188-196`). E2E observed upload, publish, followed-feed visibility, like and comment.
- **Following:** profile actions POST or DELETE `/api/follows/:userId`; the API inserts the relation and notification in one transaction, and deletes it on unfollow (`apps/web/src/App.jsx:64`, `apps/api/src/server.js:156-171`). E2E observed account A follow account B.
- **Real-time messaging:** the client builds `/api/realtime` as `ws:`/`wss:` (`apps/web/src/api.js:23-27`). The server authenticates the session cookie, checks conversation membership, persists each message, then broadcasts to connected members (`apps/api/src/server.js:300-349`). History and private media reads also check membership (`apps/api/src/server.js:304-318`). E2E observed text and image delivery across separate browser contexts and denied a non-member history/media request.
- **Image upload/storage:** the client requests a purpose-scoped presign response, PUTs the file, then uses the returned key for a post or message (`apps/web/src/api.js:15-21`). The API supports local persistent files or S3-compatible storage and validates ownership/type/size (`apps/api/src/storage.js:36-109`, `apps/api/src/server.js:92-107,188-196,341-344`). E2E observed private image delivery to a conversation member and denial for a non-member.

These code/source and browser facts are **observed** in their respective channels. The endpoint classification and module-to-endpoint edges are **inferred**. Feature-wide call ordering, all dynamic branch behavior, and complete graph coverage remain **unknown** to REA. The initial broad V1 analysis later yielded a partial retained record (`ev_aa8e6b4e0dc5584e91749c7008b03df6359b9d55a8d29a8b5f2f076d50d388c0`) and is superseded here by the focused run.

V2 was copied to a stable snapshot at `versions/v2-stable` and analyzed with the same ten source paths and profile as V1. `v2-source/` is the regular-file mirror included in the GitHub milestone. Parent Evidence: `ev_a52e58339c8d3c576a79c3c94a6f6fc579e03e23e09b8ea574113899d16c78d0`; analysis receipt: `ev_6bc6f211b02ded6b8caf784c0b4178dbfd3c72b8b199ccd83c774b5ff8e831a0`. REA parsed 8 JavaScript files with 0 parse failures; coverage remains partial, with 4 unselected inventoried files, 4 application unknowns, and 5,994 semantic unknowns.

The V1-to-V2 comparison Evidence is `ev_17199e2e84176c4c26f629dbb52a41fb74e1aae275fbf6fa0ae7095e5dea86bd` (comparison `javc_b9fac835e543473fb5fd2ff467718fd496af83ad7d078f38560776721d7dd882`). REA reported **0 added, 0 removed, 3 changed, 188 unknown**; overall comparison coverage is partial. The three changed records are JavaScript assets matched by medium-confidence semantic keys. REA could not map those changes reliably to named features. In particular, it did not classify the group-chat, reaction, typing, presence, edit, or delete additions as added/modified. The 188 unknown records are principally availability/coverage uncertainty; because both graphs are partial, unmatched nodes cannot be called added or removed. The code and 24-check V2 browser run document those features separately. The initial V1 comparison graph also has partial coverage, so this REA comparison is informative but not a complete version diff.

## Deployment and remaining blockers

The Docker Compose deployment definition and setup instructions are in the repository. No public deployment was performed. Public use requires an operator-supplied HTTPS domain/hosting, production PostgreSQL, and S3-compatible storage credentials/buckets (or another configured persistent storage service). No cloud credentials were provided. For multiple API replicas, V2 presence and realtime fan-out need shared pub/sub; current WebSocket state is process-local. Production launch also needs backups, moderation/abuse operations, media processing, and an external security review.

The user requested that the latest supplied logo image replace the mark without any edits. The exact raster file is not present in the workspace; `apps/web/public/jengram-mark.svg` remains active. Place the original file at `apps/web/public/jengram-logo.png` (or attach it as a downloadable file) before making the byte-identical asset replacement and updating the V1/V2 app references. No logo conversion or recreation is claimed.

## Continuity

See `PROJECT-CONTEXT.md` for architecture, setup, file map, history, known gaps, and the next work sequence.
