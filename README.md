# NeoVPN Panel — Control Plane, Admin Dashboard & App Distribution

Control Plane API, RTL Persian/English Admin Panel, App Release Hosting, and Internal Bot API powering the **NeoVPN** product suite:

- **Client Apps:** [`MrFarhann/neovpn`](https://github.com/MrFarhann/neovpn) (Windows desktop + Android APK)
- **Control Plane & Admin Panel:** [`laksaeid/neo`](https://github.com/laksaeid/neo) (this repository)
- **Telegram Storefront Bot:** [`laksaeid/neo_bot`](https://github.com/laksaeid/neo_bot) (calls `/api/internal/bot/*` over HTTP)

## Core Features
- **Emerald/Obsidian Admin Panel (`Next.js 15` + `shadcn/ui` + `TanStack React Query`):**
  - Bilingual **Persian (RTL) / English (LTR)** interface matching `NeoVPN`.
  - Upstream Master Pool management with interactive slider CAPTCHA & 2FA.
  - Sub-user lifecycle: Username/Password provisioning, device limits, traffic quotas, expiry countdowns, and real-time `/Session/usage` enforcement.
  - Card-to-card payment verification, wallet top-up approvals, configurable referral rewards, and order refunds (`/admin/payments`).
  - **App Releases Manager (`/admin/bot`):** Upload Android `.apk` and Windows `.exe`/`.msi`/`.zip` builds directly to the server; public downloads served at `/api/downloads/{filename}` and auto-synced to `neo_bot`.
- **Internal Bot API (`/api/internal/bot/*`):**
  - Authenticated via `x-bot-secret` (`BOT_INTERNAL_SECRET`) so `neo_bot` runs completely stateless without duplicating Prisma schemas or database credentials.
- **Companion Rust TLS Relay Edge (`./relay`):**
  - Optional SNI-routed HTTPS proxy edge for Model B traffic metering and instant kick support.

## Quick Start

```bash
cp .env.example .env
# Generate APP_ENCRYPTION_KEY, ADMIN_SESSION_SECRET, RELAY_SHARED_SECRET, BOT_INTERNAL_SECRET, CRON_SECRET

pnpm install
npx prisma generate
npx prisma db push
pnpm dev
```

Open `/docs` for interactive Swagger / OpenAPI 3.0.3 documentation.
