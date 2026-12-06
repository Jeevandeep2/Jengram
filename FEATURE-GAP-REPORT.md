# Jengram Next feature gap report

Date: 2026-12-06
Target: public Instagram web experience, compared with the isolated Jengram Next branch.  
REA evidence: Instagram public capture `ev_2a49c20ef284ef4dd67a828b68769f87f48ab9aec36f071cf7d4abce3a2c91c0`; original Jengram source analysis `ev_bbf35cf75b2934c895df5bc375bae55d792c68cad3701cc240a771618e8c26d2`; original Jengram login capture `ev_b1b0e8228dcc4c4a6123e909a0b36e1f83dba411668cd03b181f71fad362950e`.

## Inspection limits

REA could inspect Instagram's logged-out landing/login experience, including its email/username and password inputs, login actions, account creation, reset-password path, and footer. Instagram gated the authenticated application. Therefore, authenticated Instagram layouts and interactions below are a product-scope comparison, not claims that REA observed private feed screens. The Jengram source analysis and login capture are from the original version, not completed Next changes. An attempted post-change full-workspace REA analysis returned no result within the client window and was stopped without an Evidence ID. The previous analysis found 8 JavaScript files parsed without syntax errors, but semantic coverage was partial with many unknowns.

## Feature comparison

| Area | Instagram public UX reference | Jengram Next status | Notes / remaining work |
|---|---|---|---|
| Sign-up and login | Login, account creation, recovery entry point | **Implemented** | Email/password registration and login with salted password hashing, session cookies, validation, and rate limits. Password reset and external identity providers are not implemented. |
| Responsive navigation | Persistent navigation adapted to viewport | **Implemented** | Desktop sidebar and mobile header/bottom navigation, now on the requested black/neon theme. Recheck at real device widths after rebuild. |
| Feed | Followed-account posts, interactions, media | **Implemented** | Persistent media posts, likes, comments, share deep links, saves, deletion for owner, and feed pagination API. No recommendation ranking or full comment moderation. |
| Stories | Temporary media from people | **Partial** | Create and view stories with expiration. No story replies, viewer list, music, stickers, or story privacy audience controls. |
| Reels / short video | Dedicated short-video discovery and viewer | **Partial** | Video grid, autoplay previews, modal viewer, likes, share, and playback controls. No dedicated vertically swiping Reels route, creator remix, or audio catalogue. |
| Explore | Discovery grid, people, media filters | **Implemented** | Search people, filter photo/video grid, preview reels, follow profile navigation. Search does not index captions/hashtags/locations. |
| Search | People and content discovery | **Partial** | People search is persistent and debounced; no hashtag, audio, location, or caption search. |
| Likes and comments | Persistent post reactions and discussion | **Implemented** | Database-backed toggles, comments, counts, and notifications. No nested replies, comment likes, or moderation queue. |
| Saves | Private saved collection | **Implemented in Next** | E2E verified persistence and Saved screen. |
| Sharing | Share posts and media | **Implemented in Next** | Copies a direct `/post/:id` link with prompt fallback; private post endpoint checks viewer access. E2E verified. |
| Follow / unfollow | Follow graph and private-account requests | **Implemented in Next** | E2E verified public follow/unfollow and private request creation, acceptance, rejection, and resulting relationship state. |
| Profiles | Profile, bio, avatar, posts, counts | **Implemented** | Profile edits include name, bio, website, avatar; post grid and paged follower/following lists have working relationship controls. E2E verified. No tagged posts or highlights. |
| Messaging | Real-time inbox, history, attachments | **Partial** | Responsive direct conversations, peer handles, WebSocket delivery, persisted history, unread counts/read state, encrypted text/image envelopes, and send acknowledgement/draft retention are E2E verified. Experimental E2EE is not audited and has no multi-device key recovery, forward secrecy/ratchet, or key transparency. No groups, voice/video calls, or message editing. |
| Notifications | Follows, post reactions, messages | **Implemented** | Persistent notifications, live socket updates, handle identification, request accept/decline, and request deduplication. Push notifications outside the open site are not implemented. |
| Settings / privacy | Account visibility and controls | **Partial** | Private-account control and access checks for profiles, connection lists, explore, saves, post deep links, chat history, and message media. No block/mute, data export, session management, or account deletion controls. |
| Uploads / storage | Photo and video publication | **Implemented** | Authenticated, user-scoped upload validation with local storage for this stack and optional S3-compatible configuration. No media transcoding/CDN pipeline or automated content moderation. |
| Accessibility / polish | Keyboard, labels, empty/loading/error states | **Partial** | Existing labels and responsive layouts; added alert/ack states for message send and settings. Needs formal accessibility audit and screen-reader/device validation. |

## Overall coverage

No defensible 90–95% score can be calculated without a fixed denominator and access to Instagram's signed-in experience. The logged-out surface comparison is narrow. Jengram Next implements the requested core social flows, but it is not feature-equivalent to Instagram: Stories, Reels, Search, Settings, and Messaging remain partial, with the gaps above. Treat “90–95%” as a design ambition rather than a verified coverage result.

Meta's public engineering post confirms Instagram web messaging includes desktop inbox behavior and media sharing patterns; it is a reference for user-visible messaging capabilities, not evidence of authenticated Instagram screens observed in this inspection: [Launching Instagram Messaging on desktop](https://engineering.fb.com/2022/07/26/web/launching-instagram-messaging-on-desktop/).

## Verification state

Isolated runtime checks completed on 2026-12-05. API tests passed 4/4; the web test workspace currently has 0 tests; the Vite production build succeeded. The Chrome/Edge suite previously passed 14 checks (registration, Explore search/follow, two-way real-time messaging, encrypted history and image decryption, Reels/media, sound preference, and mobile/desktop widths). After fixing automatic encryption-key setup, the multi-context browser suite passed 19 checks: account/profile/story flows, post/upload/like/comment, notifications, persistent saves, shared post links, private follow requests and approval, peer key publication before the recipient opens Messages, chat text/image, logout/login, non-member denial for private chat history/media, and post deletion. A test harness race and a blob-URL assertion were corrected before the passing run. The local registration limit was raised temporarily for tests and restored to 8/hour before public exposure. Current local Docker URL: `http://localhost:8082`. The separate database and media volumes are defined in `docker-compose.next.yml`; the existing app's default compose stack and database are not referenced.

The current HTTPS demo is [https://sheriff-electronic-tenant-nasa.trycloudflare.com](https://sheriff-electronic-tenant-nasa.trycloudflare.com). Public GET `/` and `/health` returned HTTP 200, and the HTML title is `Jengram — a little closer`. It runs through an account-less Cloudflare Quick Tunnel to this machine, so it is temporary and will stop working if the machine, app, or tunnel process stops. It is a public demo endpoint, not a managed production deployment. Secure cookies are enabled and the public origin is allowlisted. The host still uses local persistent PostgreSQL/media rather than managed cloud services. The tunnel hostname is randomly assigned and cannot be renamed to `jengram`; a custom hostname needs a user-owned domain and account-backed DNS/tunnel or VPS configuration.

## Brand asset

`apps/web/public/jengram-mark.webp` is now used for the brand mark and favicon. The previous SVG was removed from the Next app. The asset was served publicly as `image/webp`; its public SHA-256 matches the local source file (`664629A7760DB49635FB08725018555BBD225CB627D0CCC3CF908605C3900B76`).
## Audit refresh (2026-12-06)

### Comparison basis and score

REA captured Instagram's publicly reachable logged-out login page only (capture summary `ev_e18e333fecff5f7489df37947db1acbd3e59e131b071840bba880e73d34ff584`; parent `ev_ac86e523d702c2e5740576e22c4c86047a0f7fb87c92173daa3b01ef4c6096bc`). It showed the branded login/create-account entry, credential fields and public footer; authenticated Instagram screens were gated. Jengram login was captured at summary Evidence `ev_0bf558fc3f1fe53485f1d84320371cc849fa067bae10ce673ba393c31f3ddc46` (parent `ev_10cd440fb5ff1426dd968bbdf8cbba704be606d80e46586d24394c3e41a10eda`). REA source inspection is partial; see `DEMO-REPORT.md` for the analysis and five trace Evidence IDs.

The checklist has 15 core areas: Feed, Stories, Reels, Explore, Search, Profiles, Follow, Likes, Comments, Saves, Sharing, Messaging, Notifications, Uploads, Settings. At this audit, 10 are marked implemented and 5 partial. Counting each partial as one-half gives **83.3% feature breadth** (12.5/15). This is a transparent checklist estimate, not a claim of 95% Instagram similarity, visual parity, or equivalent ranking/moderation scale.

### Latest functional checks

- Production build succeeds; API security suite is 5/5; current Playwright E2E is 19 checks; cross-browser suite is 14 checks in Chrome/Edge contexts. See `DEMO-REPORT.md` for scope and limits.
- The cross-browser run found and the code fixed a shared-IP global rate-limit bucket that returned 429 during unrelated media/chat requests. Buckets now separate by route and method, with regression coverage.
- Test contexts verified cross-account message delivery, encryption envelope persistence, image decryption, private content/chat denial, and mobile/desktop overflow. E2EE remains experimental and not independently audited.

### Remaining priority gaps

- Stories: replies, viewers, music/stickers, audience controls.
- Reels: dedicated vertical swipe route, remix and audio catalogue.
- Search: currently centered on people; caption/hashtag/location/audio discovery is incomplete.
- Messaging: no full multi-device key recovery, ratchet/forward secrecy, calls, or audited E2EE; additional advanced/group features depend on the version tested.
- Settings: limited privacy controls; account export/deletion, block/mute, and session/device management remain incomplete.
- Production: this branch is PostgreSQL + local media/optional S3-compatible adapter; Supabase is not implemented or configured. Stable domain, managed hosting/database/media credentials remain deployment prerequisites.

### Live deployment login check (2026-12-06)

The previous Quick Tunnel host no longer resolves. The active temporary URL `https://raw-briefs-spyware-posts.trycloudflare.com/` passed public multi-account E2E (19 checks), Chrome/Edge integration (14 checks), and direct session-cookie validation. A comment display race observed under tunnel latency was fixed and the 19 E2E checks passed afterward. These results are for the running temporary deployment; they do not create a permanent `jengram.trycloudflare.com` hostname or provide production uptime. A stable name needs an account-backed named tunnel and user-controlled domain. See `DEMO-REPORT.md`.
