# Jengram

Jengram is an original, full-stack social app for sharing photo and video posts, following people, browsing an explore feed, posting 24-hour stories, and chatting privately in real time. It uses its own name, mark, interface, and implementation.

The Settings → About Jengram page introduces creator Jeevandeep K, shares his professional interests and social profiles, explains the app’s mission, and links to starter-media credits.

## Run locally

Requirements: Node.js 24+, npm 10+, and Docker Desktop (or a PostgreSQL 17 server). The included Compose database listens on `127.0.0.1:5433` so it can coexist with a local PostgreSQL service.

1. Copy `.env.example` to `.env` and set `WEB_ORIGIN=http://localhost:5173` for the Vite development server. The example is otherwise for local development only.
2. Install packages with `npm install`.
3. Start PostgreSQL with `npm run db:up`.
4. In one terminal run `npm run dev`.
5. Open <http://localhost:5173>. The API is at <http://localhost:4000/health>.

The API creates the database tables on startup. Local uploads are stored under `apps/api/storage/files`; that directory is ignored by Git. Docker keeps database and media data in named volumes.

Create two accounts in separate browser profiles to try follows, posts, comments, likes, and direct messages. Use the search box in Messages to open a conversation. New accounts receive eight featured demo posts from `@jengram_moments`: four locally bundled nature photos and four Reels with generated poster frames. Reel previews start muted only while visible in Explore; select a Reel to open its player. Source and license links are in `apps/api/demo-media/CREDITS.md`. Upload your own photos and videos from Create.

To verify live chat across separate browser products, use three PowerShell terminals with PostgreSQL running:

```powershell
# Terminal 1: API on port 4100
$env:PORT='4100'; $env:WEB_ORIGIN='http://localhost:5174'
npm run start --workspace=@jengram/api

# Terminal 2: Vite on port 5174, proxying to that API
$env:API_PROXY_TARGET='http://localhost:4100'
npm run dev --workspace=@jengram/web -- --port 5174

# Terminal 3: register independent users in Chrome and Edge and exchange messages
$env:E2E_ORIGIN='http://localhost:5174'
npm run test:cross-browser
```

The cross-browser check uses installed Chrome and Edge executables. Set `CHROME_PATH` or `EDGE_PATH` if they are installed elsewhere.

## Deploy with Docker

For a permanent Ubuntu VPS deployment of Jengram Next, see [DEPLOYMENT.md](DEPLOYMENT.md). The temporary `cloudflared tunnel` method below is only for demos.

The Compose stack serves the web app and API through one origin, with PostgreSQL and a persistent media volume. The API is kept on the internal Docker network:

```sh
cp .env.example .env
# Set DOCKER_WEB_ORIGINS to the public HTTPS site (and localhost if you want both), use a strong POSTGRES_PASSWORD,
# and configure production database/storage values before exposing the service.
docker compose up --build -d
```

Open <http://localhost:8080>. For a short-lived laptop demo, `cloudflared tunnel --url http://localhost:8080` creates an HTTPS URL; add that exact URL to `DOCKER_WEB_ORIGINS` (comma-separated with localhost if needed) and recreate the API. The URL expires when the tunnel stops and is not a permanent deployment. `DOCKER_WEB_ORIGINS` is a comma-separated allowlist used by API, CORS, and WebSocket origin checks for the container stack; `WEB_ORIGIN` is used by the local development server. Compose enables Secure session cookies by default (`COOKIE_SECURE=true`). For a public deployment, put this service behind an HTTPS reverse proxy, set `NODE_ENV=production` and `COOKIE_SECURE=true`, use a strong unique `POSTGRES_PASSWORD`, and provide production secrets outside source control. Do not use the local database password defaults on an internet-facing host. Keep the web app and API on the same site so the HttpOnly session cookie works with browser SameSite protections. Configure the proxy to forward WebSocket upgrades. PostgreSQL is bound to localhost only.

For cloud media, set `STORAGE_DRIVER=s3`, `S3_REGION`, `S3_BUCKET`, `S3_PRIVATE_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and `S3_PUBLIC_URL`; `S3_ENDPOINT` is optional for S3-compatible services. The public bucket should permit public object reads for posts, avatars, and stories. The private bucket must deny anonymous reads; Jengram issues short-lived signed viewing URLs after checking conversation membership. Set bucket CORS to the exact web origin and allow `PUT`, `GET`, and `HEAD`. Keep the API credentials server-side.

## Main commands

```sh
npm run dev       # Vite + Fastify development servers
npm run build     # Production web bundle
npm test          # API unit tests
npm run test:e2e  # Two-user browser flow (start the app first)
npm run test:cross-browser # Real-time chat between installed Chrome and Edge
npm run db:up     # PostgreSQL
npm run db:down   # Stop the local stack
docker compose up --build -d  # Deployable one-origin stack
```

## Security and current scope

- Passwords use per-user scrypt hashes. Sessions are random opaque tokens stored as SHA-256 digests and sent only in HttpOnly, SameSite cookies.
- State-changing API requests validate browser Origin. Login and registration default to 10 attempts per 15 minutes and 8 registrations per hour; `AUTH_LOGIN_RATE_LIMIT_MAX` and `AUTH_REGISTER_RATE_LIMIT_MAX` let operators tune those caps. Database calls are parameterized.
- Conversation history and message attachments are available only to conversation members. Message files use private storage; local media reads check membership, and S3 reads use short-lived signed URLs. New messages use client-side P-256 ECDH, HKDF-SHA-256, and AES-GCM envelopes for each registered device. The API stores an empty plaintext body; image bytes are encrypted before upload. Password sign-in provisions a recovery identity whose private JWK is kept only in a PBKDF2-SHA-256/AES-GCM encrypted backup on the server. A second device unlocks that backup using the account password and gets its own device key; legacy conversation history is backfilled to the recovery key when decryptable. Existing plaintext messages are not retroactively encrypted. This is an original, unaudited implementation without a ratcheting protocol or independent key transparency; a malicious server can replace the web client or keys. Do not treat it as reviewed secure-messaging software.
- Posts, avatars, and stories are public social content. Stories expire from feed queries after 24 hours.
- The current V1 application is a single API instance. WebSocket delivery is in-process; a multi-replica deployment needs a shared pub/sub adapter such as Redis before scaling API replicas. V2 chat encryption has not been ported; V2-only group chat/edit/reaction features do not use the V1 encryption envelope.
- Jengram Next now uses `apps/web/public/jengram-mark.webp` for its logo and favicon. The file is served byte-for-byte from the static assets.
- A Cloudflare Quick Tunnel can provide a temporary HTTPS demo, but its URL expires with the tunnel and should not be treated as a stable public link. For a permanent HTTPS deployment on an Ubuntu VPS, follow [DEPLOYMENT.md](DEPLOYMENT.md).

## Project continuity

See [PROJECT-CONTEXT.md](PROJECT-CONTEXT.md) for the architecture, implementation history, analysis evidence, known gaps, and next steps. The project demo and REA evidence report is in `DEMO-REPORT.md`.

## Project Diagram Flowchart 

[![Architecture diagram of jeevandeep2/jengram](https://gitdiagram.com/jeevandeep2/jengram/diagram.png)](https://gitdiagram.com/jeevandeep2/jengram?utm_source=readme&utm_medium=picture)

[![Architecture diagram](https://gitdiagram.com/diagram-badge.svg)](https://gitdiagram.com/jeevandeep2/jengram?utm_source=readme&utm_medium=badge)
