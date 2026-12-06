# Deploy Jengram Next on an Ubuntu VPS

For a Railway Free deployment, see [RAILWAY_DEPLOYMENT.md](RAILWAY_DEPLOYMENT.md). It documents the Railway web/API/Postgres/Bucket setup and current free-plan limits.

## Managed hosting on Render

The repository includes a Render Blueprint at [`render.yaml`](render.yaml), which creates a web frontend, private API, PostgreSQL database, and persistent media disk in Singapore. To start, open [Deploy Jengram Next on Render](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2FJeevandeep2%2FJengram), sign in, connect GitHub if prompted, select the `jengram-next` branch, review the paid resources, and choose **Apply**. Render assigns a stable `*.onrender.com` HTTPS hostname after it creates the web service; the exact hostname is shown in the Render dashboard. This requires a Render account and GitHub authorization, which cannot be performed from this repository checkout.

The Blueprint uses paid always-on services. At the current Starter web/private-service, Basic 256 MB PostgreSQL, and 10 GB disk rates, budget approximately **US$22.50/month** before bandwidth, backups, or media growth; verify the live estimate in Render before applying. [Render pricing](https://render.com/pricing) · [Blueprint reference](https://render.com/docs/blueprint-spec).

This creates a **new, empty hosted database and media volume**. It does not copy the existing local Docker database or media. Keep the current deployment running until database and media migration is planned and verified. The API uses the same site host through the frontend proxy, including WebSocket messaging, so auth cookies remain first-party. To use a custom domain later, attach it to the Render web service and update DNS in the domain provider; the generated `onrender.com` hostname works without buying a domain.

The Ubuntu VPS instructions below are an alternative self-managed hosting path.

This guide deploys the existing `jengram-next` branch with Docker Compose, PostgreSQL and media stored on persistent Docker volumes, and Caddy providing HTTPS. It is a straightforward first deployment for a small group of friends. Keep the VM online; this is self-hosted, not managed hosting.

The app is exposed through Caddy on ports 80/443. The web container is bound to `127.0.0.1:8081`; the database is bound to `127.0.0.1:5434`; the API has no public host port. Do not open ports 8081 or 5434 in the VPS firewall. Docker warns that published ports can bypass some host firewall rules, so bind non-proxy services to localhost and use the provider firewall too: [Docker on Ubuntu](https://docs.docker.com/engine/install/ubuntu/).

## 1. Get a domain and VPS

You need:

- A domain name you control, for example `mydomain.com`.
- A small Ubuntu 24.04 LTS VPS with a public IPv4 address, SSH access, and enough disk for the database and uploads.
- Access to the domain's DNS settings.

Create a DNS `A` record such as `social.mydomain.com` pointing to the VPS IPv4 address. If the VPS provider offers a network firewall, allow inbound TCP 22 from your own IP and TCP 80/443 from the internet. Do not open 5434 or 8081. Caddy can provision and renew a public HTTPS certificate once DNS points at the VPS and ports 80/443 reach Caddy: [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https).

## 2. Install Docker Engine and Compose

SSH into the VPS, then install Docker from its official Ubuntu repository. These are Docker's current Ubuntu repository commands; use the official page if the OS changes:

```bash
sudo apt update
sudo apt install ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker run hello-world
sudo docker compose version
```

The Compose plugin is included in the Docker install above. Docker's official steps are at [Install Docker Engine on Ubuntu](https://docs.docker.com/engine/install/ubuntu/) and [Install the Compose plugin](https://docs.docker.com/compose/install/linux/).

## 3. Install Caddy

```bash
sudo apt install --yes debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg
sudo chmod o+r /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install caddy
```

Caddy's package runs as a system service. The official package instructions are at [Caddy install](https://caddyserver.com/docs/install).

## 4. Get the Next branch on the VPS

```bash
git clone --branch jengram-next --single-branch https://github.com/Jeevandeep2/Jengram.git jengram-next
cd jengram-next
cp .env.next.example .env.next
chmod 600 .env.next
```

Edit `.env.next` with `nano .env.next` and set these values:

```dotenv
NEXT_POSTGRES_PASSWORD=<paste-a-64-character-hex-secret>
NEXT_POSTGRES_PORT=5434
NEXT_WEB_PORT=8081
NEXT_WEB_ORIGIN=https://social.mydomain.com
NEXT_COOKIE_SECURE=true
NEXT_STORAGE_DRIVER=local
ADMIN_EMAILS=jeevandeepk260@gmail.com
```

Generate a database password using `openssl rand -hex 32` and paste its output. Hex characters avoid URL parsing issues in the Compose `DATABASE_URL`. Do not put the secret in GitHub, a screenshot, or this guide. Keep `.env.next` on the VPS only.

The allowed web origin must match the public scheme and host exactly. For example, use `https://social.mydomain.com`, with no trailing slash. This same-origin deployment serves API requests and WebSockets under `/api` on that host, so the browser session cookie remains first-party; the API's CORS and state-changing Origin allowlist use this exact origin. `NEXT_COOKIE_SECURE=true` is required for production HTTPS cookies. `ADMIN_EMAILS` grants dashboard-only access to the listed normalized email accounts; keep it limited to the owner. On API startup, existing accounts matching this list are granted the admin role without changing their password or other records. Leave the registration limit at its default of 8 per hour; do not copy the elevated local test setting.

Validate the Compose configuration and start the stack:

```bash
sudo docker compose --env-file .env.next -f docker-compose.next.yml config --quiet
sudo docker compose --env-file .env.next -f docker-compose.next.yml up --build -d
sudo docker compose --env-file .env.next -f docker-compose.next.yml ps
curl http://127.0.0.1:8081/health
```

The health response should include `"status":"ok"`. Logs are available with:

```bash
sudo docker compose --env-file .env.next -f docker-compose.next.yml logs --tail=100 api
```

## 5. Configure HTTPS reverse proxy

Replace `social.mydomain.com` with your real host:

```bash
sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
social.mydomain.com {
    reverse_proxy 127.0.0.1:8081
}
EOF
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo systemctl status caddy --no-pager
```

After DNS has propagated, check:

```bash
curl https://social.mydomain.com/health
```

Caddy's reverse proxy supports WebSocket upgrades, which Jengram uses for live messages. Its public HTTPS requirements and automatic renewal behavior are documented at [Caddy reverse proxy quick-start](https://caddyserver.com/docs/quick-starts/reverse-proxy).

Open `https://social.mydomain.com` in a browser. Register two accounts in separate browser profiles, then verify follow requests, posting, uploads, notifications, and real-time chat. The HTTPS origin must be exactly the one in `NEXT_WEB_ORIGIN` or state-changing requests will be rejected.

## 6. Use Cloudflare R2 for uploads (recommended before inviting many people)

The default persistent local media volume works on a single VPS. For media outside the VPS disk, create two R2 buckets:

1. `jengram-media` for public posts, profile images, stories, and bundled demo media.
2. `jengram-private` for encrypted direct-message image files. Keep this bucket private; the app checks conversation membership and creates short-lived signed URLs.

In Cloudflare R2, create an S3 API token with **Object Read & Write** scoped to only those two buckets. Save the Access Key ID and Secret Access Key once. Cloudflare's S3-compatible endpoint format is `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`: [R2 S3 setup](https://developers.cloudflare.com/r2/get-started/s3/) and [R2 token permissions](https://developers.cloudflare.com/r2/api/tokens/).

Enable public access for `jengram-media` with a custom domain such as `media.mydomain.com`; leave public access disabled for `jengram-private`. Cloudflare documents custom domains for public buckets at [R2 public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/). Do not use the `r2.dev` development URL for the production media domain.

Add these entries to `.env.next`:

```dotenv
NEXT_STORAGE_DRIVER=s3
S3_REGION=auto
S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
S3_BUCKET=jengram-media
S3_PRIVATE_BUCKET=jengram-private
S3_ACCESS_KEY=<R2_ACCESS_KEY_ID>
S3_SECRET_KEY=<R2_SECRET_ACCESS_KEY>
S3_PUBLIC_URL=https://media.mydomain.com
```

On both buckets, configure browser CORS for the exact app origin `https://social.mydomain.com`, the operations `GET`, `PUT`, and `HEAD`, and the `Content-Type` request header. R2 presigned browser uploads require matching CORS methods and headers: [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/). Then restart the API:

```bash
sudo docker compose --env-file .env.next -f docker-compose.next.yml up -d --force-recreate api
```

**Choose storage before real users upload media.** Switching from local storage to R2 does not move existing uploaded files automatically; existing database rows would otherwise point at missing objects.

## 7. Backups, updates, and operating notes

Back up the PostgreSQL database and `jengram-next-media` volume regularly, and store backups away from this VPS. Keep the VPS firewall limited to SSH/HTTP/HTTPS. Do not run `docker compose down -v`; `-v` deletes persistent database and media volumes.

To deploy a later pushed update:

```bash
cd ~/jengram-next
git pull origin jengram-next
sudo docker compose --env-file .env.next -f docker-compose.next.yml up --build -d
sudo docker compose --env-file .env.next -f docker-compose.next.yml ps
```

The existing chat encryption remains experimental and unaudited; deployment does not change that security status. This single-server Compose setup also has no automated database backup, multi-instance scaling, or high-availability failover.
