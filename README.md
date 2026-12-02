# Windscribe Panel + TLS Relay Edge

Multi-user Windscribe Admin Panel, Control Plane API (compatible with [`windscribe-tauri`](../windscribe-tauri) and `Windscribe/browser-extension-mv3`), and companion Rust TLS Relay Edge (`./relay`).

## Features
- **Master Windscribe Pool (`upstream_accounts`)**:
  - Connect one or multiple Windscribe accounts via Username/Password (with interactive browser slider CAPTCHA + optional 2FA) or direct `session_auth_hash`.
  - Syncs `Session`, `serverlist/chrome`, and `ServerCredentials` (AES-256-GCM encrypted at rest).
  - 3-tier upstream API failover (`windscribe.com` -> `totallyacdn.com` -> Cloudflare DoH TXT `dynamic-api-host.windscribe.com`).
- **Windscribe-Compatible Control Plane**:
  - `POST /AuthToken/login`, `POST/GET/DELETE /Session`, `GET /ServerCredentials`, `GET /assets/serverlist/chrome/{is_premium}/{loc_hash}`, `GET /serverlist/chrome/{is_premium}/{loc_hash}`, `GET /BestLocation`.
  - Always returns valid JSON `RawApiEnvelope` (`{ data, errorCode, errorMessage, errorDescription }`) so `windscribe-tauri` never falls back to `windscribe.com`.
  - Supports both Username/Password and one-field `Account Hash` login.
- **Dual Data Plane Modes**:
  - **Model B (TLS Relay Edge — Recommended)**: Client connects to `*.nodes.yourdomain.com:443` -> Rust Relay inspects TLS SNI + `Proxy-Authorization: Basic` -> authorizes against `/api/internal/relay/authorize` (Redis sliding-window concurrent IP limits, quota, expiry) -> chains upstream TLS `CONNECT` with Master credentials -> meters bytes to `/api/internal/relay/usage` -> instant `POST /kick` disconnection.
  - **Model A (Direct Upstream)**: Returns upstream Windscribe hostnames and decrypted Master credentials for instant testing without a wildcard domain/certificate.
- **Admin Panel (`Next.js 15` + `shadcn/ui` + `TanStack React Query`)**:
  - Dark purple theme matching `windscribe-tauri`, bilingual **Persian (RTL) / English (LTR)** toggle.

## Quick Start (Docker Compose)

1. Copy `.env.example` to `.env` and generate strong secrets:
   ```bash
   cp .env.example .env
   openssl rand -hex 32 # APP_ENCRYPTION_KEY
   openssl rand -hex 32 # ADMIN_SESSION_SECRET
   openssl rand -hex 24 # RELAY_SHARED_SECRET
   openssl rand -hex 24 # CRON_SECRET
   ```
2. For **Model B (TLS Relay)**, obtain a wildcard TLS certificate for `*.nodes.yourdomain.com` (e.g. via Certbot DNS-01):
   ```bash
   certbot certonly --manual --preferred-challenges dns -d "*.nodes.yourdomain.com"
   mkdir -p certs
   cp /etc/letsencrypt/live/nodes.yourdomain.com/fullchain.pem certs/fullchain.pem
   cp /etc/letsencrypt/live/nodes.yourdomain.com/privkey.pem certs/privkey.pem
   ```
   And configure DNS:
   - `A` record: `api.yourdomain.com -> <PANEL_VPS_IP>` (proxied via HTTPS reverse proxy like Nginx/Caddy to `:3000`)
   - `A` record: `*.nodes.yourdomain.com -> <RELAY_VPS_IP>`
3. Start services and push Prisma schema:
   ```bash
   docker compose up -d --build
   docker compose exec panel npx prisma db push
   ```
4. Open `http://localhost:3000/login` (or `https://panel.yourdomain.com/login`) and sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`.

## Local Development

```bash
pnpm install
npx prisma generate
npx prisma db push
pnpm dev
```

Run the Rust Relay locally (optional for Model B):
```bash
cd relay
cargo test
cargo run --release
```

## Connecting `windscribe-tauri`
1. Open `windscribe-tauri` -> **Settings** -> **Custom API Domain / Relay**.
2. Enter your panel URL (e.g. `https://api.yourdomain.com` or `http://127.0.0.1:3000` for local testing).
3. Sign in with a sub-user created in the Admin Panel (either Username/Password or Account Hash).
4. Set up a cron job to sync nodes periodically:
   ```bash
   */10 * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://api.yourdomain.com/api/cron/sync >/dev/null
   ```
