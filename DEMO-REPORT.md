# Jengram demo and verification report

Date: 2026-12-05 (local time)

## Application

Jengram is an original React/Vite frontend and Fastify/PostgreSQL backend. V1 includes accounts, profile editing, following, photo/video posts, stories, feed/explore, likes, comments, notifications, private one-to-one chat, and private image attachments. Authentication uses scrypt password hashes and HttpOnly session cookies. Conversation history and media routes check membership. Local media is persistent for development; an S3-compatible adapter is available for deployment. The original `main` worktree uses an SVG mark; isolated `jengram-next` uses the supplied `apps/web/public/jengram-mark.webp` byte-for-byte in its brand and favicon.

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

**Post-fix rerun:** after correcting the conversation peer ID in V1 and V2, the complete V2 run passed all 24 checks again against the V2 UI and API, including private image decoding and every group-chat feature above. This run used the V2 Vite project, `DATABASE_URL` pointing to the local Compose database on port 5433, and temporary test-only API/auth limits (1,000 requests/minute, 100 logins/15 minutes, 100 registrations/hour) to avoid exhausting limits during repeated browser automation. These overrides were process-local; the Docker API remains configured with its defaults. V2 API and Vite processes were stopped after testing.

## REA analysis and evidence

REA returned a focused V1 JavaScript analysis on the stable source snapshot `.dist/rea-v1` (10 selected paths, 8 parsed JavaScript files, 0 parse failures). Parent Evidence: `ev_07f808000f8c1e8e19e39549dbdcd3c6e99c77e9ee92274cd14ba9dd83a7243a`; summary view: `ev_01db56c8dfe3e4ebc75153e9e46c472402c1793a83b406c146303ee12ce13a10`. Module page (first 12 of 77 modules): `ev_2b41933eab20580fb01baf892bb4023f172e6158c4aaaba8084abd93f55c78ba`. The observed page includes API server, auth, env, storage, Vite config, and React entry/app modules. Static endpoint facts include `/api/auth/register`, `/api/auth/login`, `/api/posts`, `/api/follows/:userId`, `/api/realtime`, `/api/conversations/:conversationId/messages`, and upload/media routes. It identifies the Fastify API, React/Vite client, auth/storage modules, backend endpoint candidates, and frontend API calls. Analysis coverage is **partial**: 4 inventoried files were outside the selected source set, with 4 application unknowns and 5,007 semantic unknowns. This static graph does not prove runtime reachability.

### Architecture, entry points, persistence, and messaging

- **REA module graph:** the retained module page is the first 12 of 77 modules (`ev_2b41933eab20580fb01baf892bb4023f172e6158c4aaaba8084abd93f55c78ba`). It includes `apps/web/src/main.jsx`, `App.jsx`, `api.js`, `vite.config.js`, and API `server.js`, `auth.js`, `env.js`, `storage.js`. REA’s entry/module associations are static findings; they do not by themselves prove runtime execution.
- **Frontend entry and request flow (source-observed):** `apps/web/src/main.jsx` mounts `App` under `BrowserRouter`; `App.jsx` owns the screen flows; `apps/web/src/api.js` sends credentialed JSON requests and media uploads. Its WebSocket helper derives `/api/realtime` using `ws:` or `wss:`.
- **Backend and database integration (source-observed):** `apps/api/src/server.js` is the Fastify startup and route module. It loads the SQL schema and connects via `pg`; `apps/api/sql/schema.sql` defines users, sessions, follows, posts, likes, comments, stories, notifications, conversations, conversation members, and messages. Queries use parameter placeholders. `auth.js` validates cookie-backed sessions; `storage.js` handles local or S3-compatible media.
- **Message path (source-observed; runtime corroborated):** the browser opens the authenticated WebSocket. The server maps its cookie to a session, checks conversation membership for each send, validates text/media, writes the message row, then broadcasts to each member’s sockets and creates recipient notifications. The history and private-media HTTP handlers separately enforce membership (`apps/api/src/server.js`, WebSocket handler at lines 325–349; history/media authorization at 304–323). Chrome↔Edge browser testing observed text delivery in both directions on the Docker Compose app.
- **Evidence limits:** the above implementation details are corroborated by source inspection and browser checks; they are not all recovered as end-to-end static call paths by REA. The REA route nodes are low-confidence candidates and the feature traces remain partial as described below.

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

The latest supplied logo image is installed unchanged in `jengram-next` as `apps/web/public/jengram-mark.webp`; its SHA-256 is `664629A7760DB49635FB08725018555BBD225CB627D0CCC3CF908605C3900B76`. The original `main` worktree is unchanged because the user requested an isolated Next branch. No claim is made that V1 was updated.

## Continuity

See `PROJECT-CONTEXT.md` for architecture, setup, file map, history, known gaps, and the next work sequence.


## Feed polish, sounds, and responsive verification (2026-12-05)

Five `@jengram_moments` featured posts are seeded for new accounts with local Pexels nature photos and quote-style original captions plus an MDN CC0 flower reel. Credits and license links are bundled at `apps/api/demo-media/CREDITS.md`. Sound can be toggled and persists per browser. The notification event is pushed to active sessions for follow, like, comment, and message; the browser uses Web Audio for the chime.

`npm run test:cross-browser` passed against the rebuilt Compose service with independent Chrome and Edge accounts. It observed Explore discovery, follow, immediate notification sound generation (AudioContext stubbed for deterministic automation), one-to-one conversation creation, bidirectional realtime message delivery, and the seeded feed. At 390px mobile it found 5 feed posts, 4 decoded photos, visible bottom navigation, and no horizontal overflow; toggling sound persisted `off`/`on`. At 1440px desktop, no horizontal overflow. Build and API tests passed (4 API tests; web workspace has no unit tests).

### Current REA evidence and limits

- Selected stable source snapshot: analysis Evidence `ev_93561f02f92ec047666a90ec206b06c5fd4306fca62093f09c39d78e93d343aa`  The retained parent graph is `ev_03b5a760ba5165ece0fb99ddc01f6bc89e52c62d31422b62068699700cbb0c2d`. It parsed seven JS sources without syntax failures; application-source inventory is complete, but semantic analysis is marked unknown/partial with 5,381 unknowns.
- Server module trace Evidence: `ev_5d97878a7bc375e53c19eac2a0fc4a3cdf67adb566a9ee870531f0619f8fcbb0`. It matched two module nodes, traversed 99 nodes/140 edges, and returned 38 observed plus 236 inferred facts. It is static relationship evidence, not runtime execution/reachability. The static route view found only a low-confidence `/login` candidate and says complete route reachability is unknown.
- Feature trace evidence IDs (all returned `complete-within-source` except where indicated) are auth `ev_5cf61dfbb15a6202c30d76657ed516e0b8030c17999c72f7db7a09ef1ff866b4`, post `ev_8e2742c6972e5ffba78f987a585b0a28326dfa5c307a0441168fe8aac6a5eec7`, follow `ev_7cad33e70a3f37c577ca3723031944d0113b2a4d573ef04a8c03dcd32c515a5b`, and upload `ev_e2f4d09957332fa816e9b0c5a8cc09fd75af6601d5908dc493f5c06c4a320efb`. Each broad source trace reused the same 99-node/140-edge module graph and cannot be read as a feature-specific complete flow. The literal `message.send` trace `ev_0417a4ae0d01bcceac1fbd1f8bf04ada317f2a81bac957a415020eb081c5630f` had no graph match; REA states this does not show the feature is absent. Runtime chat behavior is instead supported by the cross-browser pass above.
- A separate stable built bundle analysis used parent Evidence `ev_b0c3ae1aabcef763123d7d681b4a2667932d0c7375789ac4c57f015a6e82f776` (digest `b031cd9f02fd1062d6c2e4d7730f3dfd0ef5370c4c495a1aae5e38308bdd1da7`) and has 16,446 semantic unknowns / partial graph coverage. Two attempts against live OneDrive paths stopped on `artifact_changed`; no claims are drawn from those failures.

### Privacy limitation and deployment status

New V1 messages now use experimental client-side encryption: P-256 ECDH per-recipient envelopes, HKDF-SHA-256 key derivation, AES-GCM message payloads, and AES-GCM image bytes encrypted before upload. The API persists blank message bodies and opaque envelopes; two-browser verification confirmed the recipient decrypted messages/images while the stored body remained blank. Existing plaintext history is unchanged. Fingerprints are shown for out-of-band comparison, but no in-app key authentication, multi-device recovery, ratchet/forward secrecy, or independent cryptographic audit exists. A server that can replace the JavaScript or public keys can undermine this prototype. V2 group chat remains plaintext and does not use these envelopes. Do not treat either version as ready for sensitive conversations. A Quick Tunnel can expose a temporary HTTPS demo, but is not a stable production deployment; there is no configured domain, cloud database, or object-storage credential.


## Latest visual and encryption verification (2026-12-05)

- Explore now has a branded hero, For you / Photos / Reels filters, searchable people, masonry media cards, muted autoplay for in-view clips, clickable Reel playback, likes and share controls. Added three locally bundled Pexels nature Reels with locally extracted cover frames; home cards and profile grids use poster frames. Failed legacy media URLs show a bundled scenic fallback image rather than a blank box. The logo color system now uses midnight violet, electric orchid, coral and sun-gold accents.
- The V1 image inventory is eight seeded posts (four photos and four videos) with bundled Pexels/MDN source credits.
- Rebuilt Docker Compose and `/health` returned `ok`. `npm run build`, `npm test` (4 API tests), V2 build/API tests, and `npm run test:cross-browser` passed. The Chrome/Edge run verified registration, friend discovery/follow, notification sound code generation (AudioContext stub), two-way encrypted live text, empty API plaintext body/version-1 encrypted envelope, encrypted image upload/decryption, four Reels and poster/player UI, eight feed cards/four decoded photos, mobile 390px layout and desktop 1440px layout without horizontal overflow. Browser automation is on one host, not separate physical devices.
- The supplied logo remains the exact `jengram-mark.webp` asset in the Next branch; the older V1/main worktree still uses its SVG adaptation.
- Final follow-up: V1/V2 palette and broken-video poster fallbacks are updated; root and V2 builds and API tests passed (4/4 each), Compose health is OK, and the final two-browser run passed 14 checks for account discovery, follow, E2EE messages/image sharing, feed/Reels, and mobile/desktop sizing.
- Current stable source REA parent Evidence `ev_bbf35cf75b2934c895df5bc375bae55d792c68cad3701cc240a771618e8c26d2` parsed 8 JavaScript sources with no syntax failures and complete application inventory. Semantic coverage remains partial/unknown (6,690 unknowns). Summary view Evidence: `ev_d5cfe107906f3555e8559ef51892d1ab452d67920bfb52c9d71ffe9074bad325`; module page: `ev_631655c3f2044bbf0b1bfc8efc9f39e50c1ecdf0308c6d8f9df3e119f234b374`. This is static-source evidence, not runtime proof.

## Current Jengram Next source and messaging-key follow-up (2026-12-05)

- The `jengram-next` branch at commit `f767274` fixes the missing-peer-key chat error by generating/loading the ECDH identity and publishing its public key automatically after sign-in. Calls share a single in-flight setup; send refreshes the directory for up to four seconds and retains the draft if the peer still has no key.
- Fresh REA analysis of the application source root `apps/` (not `node_modules`) is parent Evidence `ev_a9b70fd1724001d46f340ad0d19f8b25a9dbd2ff978d73546fb70bac916a3845`; its summary view is `ev_02a21eb0efb12e17507a1ab3c1112a145a9a8e57ddc63f8aa8e172605ad56c7f` and route view is `ev_851cb7961c64334ccc643005882ff5aa90faf1d1d942a0e28ac65a013b74e0a8`. Nine selected JS sources parsed with no syntax failures. Six inventoried files remained unselected; application graph coverage is partial (6 unknowns), semantic coverage is partial with 7,688 unknowns. The only extracted SPA navigation candidate is `/login` at low confidence; this does not establish the full route inventory.
- The five current feature traces use `apps/api/src/server.js` plus literal endpoint strings. They share a broad partial graph (105 nodes, 150 edges, 37 observed static facts, 257 inferred facts); these counts are **static analysis classifications**, not runtime observations. Each has 12 limitations and does not independently prove feature-specific call order or reachability:

| Feature / seed | Trace Evidence | REA result |
|---|---|---|
| Registration/login `/api/auth/register` | `ev_ee8ef56e8ce324fff61a99e5282fd89e6382673df0533a3bf57c1551b61f81a0` | 1 seed match; 33 terminal paths; partial |
| Post publishing `/api/posts` | `ev_f2f42dba4990fc96054676d191b23e40b493eea53b5d415049755978d2935c73` | 5 seed matches; 29 terminal paths; partial |
| Follow `/api/follows/:userId` | `ev_a7e67e79a429d972ba723fdd49d98f92d5eee4755fbdf0fedc047eea9b33cc6a` | 1 seed match; 33 terminal paths; partial |
| Realtime messaging `/api/realtime` | `ev_360509b0676104839e7c1caaccbbc35074a8a4d9d1ed69fbffc6c9dd65fe6170` | 1 seed match; 33 terminal paths; partial |
| Upload/storage `/api/uploads/presign` | `ev_d1769511cfb4a6c6e181654c495c0a8feef0028dbd6322ebc3e6b1f38a7f396a` | 1 seed match; 33 terminal paths; partial |

- **Observed from current source and test:** auth routes create cookie-backed sessions; post compose uploads media then creates a post; follow UI calls the follow endpoint; message client encrypts before the authenticated send endpoint and realtime handler broadcasts to members; upload validation and private-media authorization are in the API/storage modules. The 19-check Playwright run observed independent registration, both public keys before the recipient opened Messages, profile/follow/post/like/comment/story/save/privacy flows, bidirectional live encrypted text/image messages, logout/login, and non-member denial.
- **Inferred by REA:** static edges between candidate endpoints, modules and references. The traces' common graph and partial coverage mean they are corroborating hints only; no static route was confirmed as an executed path.
- **Unknown:** 6 application graph unknowns, 7,688 semantic unknowns, dynamic control flow, and any unauthenticated Instagram screen behavior. The historical V1-to-V2 compare remains `ev_17199e2e84176c4c26f629dbb52a41fb74e1aae275fbf6fa0ae7095e5dea86bd`: REA reported 0 added, 0 removed, 3 changed, and 188 unknown under partial coverage; it did not attribute those 3 changes to the V2 messaging features. Source diff and the 24-check V2 browser run describe group chats, reactions, typing, online status, edits and deletes separately.
- **Runtime/deployment status:** `npm test` passes 4 API tests (the web test suite contains 0 tests); `npm run build` passes; the rebuilt local Compose stack and public `/health` return `ok`; `npm run test:e2e` passes 19 checks. The test ran two independent browser contexts on one machine, not two physical devices. A new public demo is currently at [https://sheriff-electronic-tenant-nasa.trycloudflare.com](https://sheriff-electronic-tenant-nasa.trycloudflare.com); the root HTML title is `Jengram — a little closer`. It is an account-less Quick Tunnel that ends when this machine or its `cloudflared` process stops. A permanent custom `jengram` hostname is still blocked on the user's domain/DNS and cloud-hosting access; `DEPLOYMENT.md` contains the VPS/Caddy and optional R2 setup.
- **Live login fix (2026-12-05):** the user's 403 “untrusted origin” occurred because `.env.next` still allowed only localhost after a new temporary Quick Tunnel hostname was assigned. Added the exact current HTTPS origin to the API allowlist, kept localhost for development, enabled Secure cookies, and recreated the API container. Public-origin registration, logout, login, and authenticated `/api/auth/me` session checks passed. A fresh headless Chrome session also signed in through the rendered page and rechecked the authenticated API session without failed requests. `.env.next` is ignored; update `NEXT_WEB_ORIGIN` and recreate the API whenever Quick Tunnel changes its hostname.
## Audit refresh (2026-12-06)

This refresh supersedes tunnel URLs and test counts in older entries below. The active local deployment was rebuilt and exercised from the isolated `jengram-next` worktree. Public Quick Tunnel: https://raw-briefs-spyware-posts.trycloudflare.com (temporary; the hostname changes when Cloudflare restarts). Public `/` and `/health` returned successfully; HTTPS origin is allowlisted and secure cookies are enabled. This is not a stable custom domain deployment.

### REA source inspection

Fresh source analysis of `apps/` parent Evidence `ev_a839f22ceec12ffacd7f919549f3ed4edbd702e9ca611484a07578d797afcbac`; summary view `ev_a916db5772a078f40cebba278f661a4f3314dd2bc20623064e9fae6726176f85`. Eleven selected JavaScript sources parsed with no failures; five relevant inventoried sources were outside selection. Application graph and semantic coverage remain partial (5 graph unknowns; 7,892 semantic unknowns), so this is not a complete whole-app proof.

Feature traces all remain partial and share a broad static graph. Summary/trace Evidence IDs: registration `ev_d47308fd327ce0c305459e0476cbae0d33b1625a7d4bb8daaeb5533e35710177` / `ev_bfbb0adf0ac2b05f5d3e267cfdf9ee0847caf00f00ca1caa3e6bc7680147f8d8`; post publishing `ev_c26ea7d1a89b8a988178d5f34cd80e17631db3b095b8d5213b26cc748160d8af` / `ev_86cfd3cfe3fd662065bb5af5d955ad74caf9856e34b968b3ff21776c80214199`; follow `ev_54d4e69c20d95afbfd898e98521302173da02d567b56eb43cf3d3ff25ef1540c` / `ev_810a6cbd785cb6716ee4e5e1d41f1890018c48bbd43551dd34e551e200db92a6`; messaging `ev_b26bd065fc8b914fab98c938a92fe143f34974e9590bef058ff2b882b729605b` / `ev_4de8a086fa90970dca97e2ab7b81e7e04a2de9bb56d6a3a3cdd36c24701a5e73`; upload `ev_337ca5e963f5ef502e801019cba1677e1311f5bbf5d47c89c0db026e50f59b1c` / `ev_b8cf8574c9c15d89ffe8054391aab79a9bc5c2afb5f2cdbabeef3a1d73970b5d`. REA observed/inferred static links; none is a substitute for runtime tests or proof of executed control flow.

Instagram reference was recaptured logged out. Capture summary Evidence `ev_e18e333fecff5f7489df37947db1acbd3e59e131b071840bba880e73d34ff584`, retained parent `ev_ac86e523d702c2e5740576e22c4c86047a0f7fb87c92173daa3b01ef4c6096bc`; authenticated Instagram screens were gated and unavailable. Current Jengram login capture summary Evidence `ev_0bf558fc3f1fe53485f1d84320371cc849fa067bae10ce673ba393c31f3ddc46`, parent `ev_10cd440fb5ff1426dd968bbdf8cbba704be606d80e46586d24394c3e41a10eda`. Comparison is therefore limited to the public logged-out entry view plus Jengram source/runtime checks.

### Bug fixed and verification

The cross-browser run exposed an API 429: a global per-IP bucket let feed, media, and messaging traffic from two sessions exhaust one shared quota. The limiter now keys the bucket by client IP, HTTP method and stable Fastify route pattern, keeping per-route abuse limits while separating unrelated endpoints. Regression coverage is in `apps/api/test/security.test.js`.

- `npm test`: passed, API 5/5; web workspace currently defines 0 unit tests.
- `npm run build`: passed.
- `npm run test:e2e`: passed, 19 checks covering independent registrations, key provisioning, profile edits, stories, follow/private requests, post/like/comment, notifications, saves/share, real-time encrypted text/image delivery, login persistence, non-member chat/media denial, and owner post deletion.
- `npm run test:cross-browser`: passed, 14 checks in separate Chrome and Edge contexts on this host: discovery/follow, bidirectional encrypted realtime chat, encrypted attachment decryption, seeded Explore/Reels, notification sound code path (AudioContext stubbed), and mobile 390px/desktop 1440px overflow checks.
- Local Compose health and public-origin registration/login/session checks passed. This does not establish reliability on physically separate devices or production infrastructure.

### Coverage score and deployment limits

Against the 15-item core Instagram checklist in `FEATURE-GAP-REPORT.md`, the current estimate is 10 implemented areas plus 5 partial areas at half credit: 12.5/15 = **83.3% core feature breadth**. This is an explicit equal-weight checklist estimate, not an Instagram metric, screen-by-screen fidelity percentage, or claim of 95% parity. Stories, Reels, Search, Messaging and Settings remain partial; gaps are itemized in the feature report.

The app currently uses PostgreSQL and local media storage (optional S3-compatible adapter). No Supabase URL or keys are configured, and no Supabase integration exists in this branch. A production cloud rollout still needs an owned stable domain/hosting and managed database/object-storage configuration. E2EE is an experimental single-device implementation without an independent cryptographic audit or multi-device recovery; do not use it for sensitive communications.

## Public deployment and login follow-up (2026-12-06)

- The previously shared `https://controversy-ireland-simpson-assume.trycloudflare.com/` does not resolve (DNS lookup fails). The current working Next demo is https://raw-briefs-spyware-posts.trycloudflare.com/; public `/` and `/health` returned successfully. Its Quick Tunnel process is temporary and depends on this development machine staying online.
- `jengram.trycloudflare.com` cannot be selected as a Quick Tunnel hostname. Cloudflare assigns a random `*.trycloudflare.com` name and changes it when a tunnel is created. A stable named tunnel needs Cloudflare account/domain configuration and a hostname in a domain the owner controls. Cloudflare's [Quick Tunnel documentation](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) describes this limitation.
- REA captured the public login screen at `ev_8bcb90cdc6555db3517160b73802092c6e501bc5cdc4db0018780d9a9da7258c` (retained parent `ev_5cdcc9b1a4bd0babda6e40fe78c9c181dc732c4b0cb2e807ccaa1a2ab678c625`). The captured view exposes accessible email/password fields, Sign in, and Create an account. It is a single logged-out screen capture, not a full authentication test by itself.
- Against the active public URL, Playwright completed all 19 multi-account E2E checks after rebuilding the web container. This included independent registration, sign-in, sign-out/sign-in, profile editing, posts/comments, follow/privacy, media, stories, notifications, save/share, realtime encrypted text/image, and private-access denials. Cross-browser Chrome/Edge also passed all 14 checks against the public URL.
- A focused public sign-in check received HTTP 200 from `/api/auth/login` and `/api/auth/me`; the browser held the session cookie with `Secure`, `HttpOnly`, and `SameSite=Lax` attributes. This validates the current allowed origin in this deployment. Opening a different host will fail until that host is valid and allowlisted.
- Public latency exposed a comment-render race: an earlier GET comments response could overwrite a comment added while that GET was in flight. The UI now merges fetched comments by ID with current state, so the late response retains the newly added comment. Public E2E reproduced the failure before the fix and passed after it.


## Messaging and profile audit follow-up - 2026-12-06

- Fixed profile connection lists and profile website persistence; private-account access is checked before followers/following lists are returned. Suggested-user cards use the real follow/request API and update after success.
- Fixed the notifications ID collision (notification ID had shadowed actor user ID) so follow-request accept/decline targets the correct account. Notifications identify actors by handle and display one active request per actor.
- Added conversation last-read timestamps, unread totals/badges, and a member-checked mark-read route. The inbox shows peer handles; mobile chat uses a full-screen conversation pane with back navigation and image sharing visible at 390px.
- Fixed shared-network login throttling: the rate limiter now runs after request parsing and includes normalized email for login buckets. A login check after repeated unrelated account sessions returned HTTP 200; API regression test verifies normalization and isolation.
- Final local `npm run test:e2e` passed 23 checks. Final `npm run test:cross-browser` passed 14 checks in separate Chrome and Edge browser processes. Core E2E covered register/login/logout/re-login, profile/avatar/website editing, follower/following lists, public follow/unfollow, private requests accept/reject, story, post/like/comment/save/share/delete, real-time encrypted text and image delivery, unread state, mobile inbox/chat at 390px, and denial of conversation history and private image access to a non-member. Cross-browser suite additionally checked Reels/feed previews, sound preference path, decrypted image, and mobile 390px and desktop 1440px without overflow. Both suites used local Docker on one host.
- Final known limitation: device/browser contexts on one machine do not establish physical-device or external-network reliability. E2EE is experimental and single-device; no independent cryptographic audit or recovery/ratchet exists. Production hosting, managed DB, custom domain, and durable storage are not configured.
- Current REA selected-source evidence: parent `ev_c06cfd8435025cb197ad5d4f18d98ba09dc8d3f58e0df8c3236cd491f09ac4b1`; summary `ev_a495f4c2c5d245971d546bc524d9b88dce6a6a5ce14bcb2983620f9c3ab96460`. Four JS files parsed with no syntax errors. Coverage is partial with 12 files outside scope, 12 application unknowns, and 7,254 semantic unknowns. Do not describe this source analysis as runtime proof or as a comprehensive Instagram audit.

## Device recovery, admin and deployment audit (2026-12-06)

### Fixed and implemented

- Fixed conversation history decryption on device sign-in and made auth wait until key provisioning/recovery completes.
- Per-device ECDH keys now coexist with the migrated legacy key. A recovery key is backed up only as a password-derived PBKDF2-SHA-256/AES-GCM encrypted blob; no plaintext private key is stored server-side. Existing decryptable messages are copied to the recovery identity using encrypted per-message envelopes.
- Second-device test verified prior text and encrypted image recovery, plus realtime message delivery to both signed-in devices.
- Admin login is scoped to `jeevandeepk260@gmail.com` via `ADMIN_EMAILS`; database check found its existing account and `is_admin=true`. Admin dashboard and protected endpoints show aggregate activity and per-user engagement counts without exposing emails or message bodies.

### Test results

- `npm test`: API 6/6 passed; web workspace has 0 unit tests.
- `npm run build`: passed; API/web Docker images rebuilt; local API `/health`: `ok`.
- `npm run test:e2e`: 24 checks passed across three separately registered accounts, including denial of admin metrics to a normal account. A separate admin smoke test verified authorized dashboard/metrics access and non-admin denial; its temporary test role was reverted.
- `npm run test:cross-browser`: 18 checks passed using Chrome and Edge on this host, including the same account in two independent Chrome contexts, recovered encrypted history and image, real-time delivery to both, Reels, mobile at 390px and desktop at 1440px.
- This is a local multi-context test, not a test on physically separate networks/devices.

### REA

REA selected-source semantic analysis parent `ev_2ee61c11427b81b013583bfc7c8f643ea6f04065c04b2bb177609e8bd7f623ae`; summary `ev_ef0b8525c2c5debdfcbe4dec442175781032d70d56e2e11c1b5101e47bc9dd78`; static route view `ev_de1956cbf51f834c9589e89c7833980f2a345085978af1fcb11dc78b00dcdd2f`. It parsed 5 key sources without syntax errors. Coverage is partial (11 other inventoried files not selected, 11 app graph unknowns, 9,284 semantic unknowns). Whole-directory analysis timed out on a generated JS bundle; partial record `ev_a072a0ab77491bd4824837ffa263143da049630171366f1ba3cceeb58bae0029`. Static routes/flows are not runtime proof.

### Deployment blocker

Local deployment works at `http://localhost:8082`, but the old `raw-briefs-spyware-posts.trycloudflare.com` hostname is expired. A permanent `jengram.vercel.app` or owned custom domain is not provisioned: no linked Vercel project, Vercel CLI/login, custom-domain/DNS access, managed database, or hosted media credentials are configured. The final HTTPS origin must be set in ignored `.env.next` / `NEXT_WEB_ORIGIN` before production release. The random Quick Tunnel cannot be renamed or relied on as a permanent public URL. No deployment/public-link success is claimed.

Messaging remains experimental and has not been independently cryptographically audited; it has no ratchet/forward secrecy or key transparency. The existing original app and its separate DB/media remain untouched.

Public test addendum (2026-12-06): A fresh temporary HTTPS Quick Tunnel `https://proposals-craps-dental-philip.trycloudflare.com` now forwards the isolated app; its exact origin was allowlisted and the API recreated. Public `/` and `/health` returned 200. The full 18-check Chrome/Edge suite passed through that HTTPS host, including cross-user login, real-time E2EE, image upload/decryption, same-account second-device recovery, feed/Reels media and mobile/desktop responsiveness. This is a short-lived Quick Tunnel on the development host, not a permanent branded deployment. The older `raw-briefs-spyware-posts.trycloudflare.com` remains NXDOMAIN. Permanent hosting and a `jengram` hostname remain unconfigured.

## About Jengram creator page (2026-12-06)

Settings > About Jengram introduces Jengram founder and developer Jeevandeep K (AI & Data Science Engineering Student, UVCE Bengaluru), his interests in AI, machine learning, data science, technology, innovation and entrepreneurship, plus Jengram's introduction, mission, version 1.0.0 and starter-media credits. The four supplied profile URLs open in safe new tabs. The responsive neon-on-dark page reuses the exact Jengram WebP logo and existing Lucide brand icons; no dependency was added.

Verification: production build passed; API unit suite 6/6; E2E suite 26 checks passed, including About navigation, every URL/security attribute, media credits, responsive 390px layout and all existing core flows. Desktop screenshot visually reviewed.

The updated About page was also opened through the current temporary HTTPS Quick Tunnel after sign-in; it showed all four social cards at 390px with no horizontal overflow. This check does not make that tunnel a permanent deployment.
