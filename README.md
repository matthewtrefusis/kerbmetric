<p align="center">
  <img src="apps/web/public/og-image.png" alt="KerbMetric — Formula 1 Live Timing, Telemetry & Championship Suite" width="100%" />
</p>

# KerbMetric

Cross-platform Formula 1 pit-wall suite for **timing tower & race replay**, **lap-by-lap telemetry comparison**, **1950–2026 championship analytics**, and **real GPS circuit exploration** — deployed on **Cloudflare Workers** (Hono + KV + D1 + Durable Objects) and as a native desktop application with **Tauri v2** (Rust + SQLite + System Tray + OS Notifications).

- **Live Production App:** [kerbmetric.matthewtrefusis.com](https://kerbmetric.matthewtrefusis.com)
- **Dev Preview (auto-deployed on `main`):** [kerbmetric-dev.matthewtrefusis.workers.dev](https://kerbmetric-dev.matthewtrefusis.workers.dev)
- **Desktop App Installers (Windows, macOS, Linux):** [Latest GitHub Release](https://github.com/matthewtrefusis/kerbmetric/releases/latest)
- **AI / Agent Documentation:** [`/llms.txt`](https://kerbmetric.matthewtrefusis.com/llms.txt) · [`/llms-full.txt`](https://kerbmetric.matthewtrefusis.com/llms-full.txt)

---

## Key Capabilities

- **Command Center (Timing Tower & Race Replay):**
  - Virtualized 60fps timing tower with purple/green/yellow sector & mini-sector indicators, tire compound/age, pit counts, and DRS/PIT badges.
  - SVG track map, Tyre Strategy Gantt timeline, FIA Race Control feed, and sanitized track weather telemetry (air/track temps, session ranges, wind compass & speed).
  - **1×–10× Lap-by-Lap Race Replay** for all completed 2023–present sessions on the free OpenF1 tier. *(Note: OpenF1 restricts real-time data during an active session to paid API accounts — see [Data Sources & Live Timing Note](#data-sources--caching) below.)*
- **Telemetry Studio:**
  - Synchronized 60fps High-DPI Canvas 4-channel telemetry traces (**Speed**, **Delta-Time** with shaded advantage regions, **Throttle/Brake**, **Gear & DRS**) with crosshair HUD and zoom.
  - Crosshair-synced **Circuit Dominance Heatmap**, linear-regression **Tire Degradation** slopes, virtualized lap ledger, shareable deep links, and CSV/JSON export.
- **Championship Hub (1950–2026):**
  - All 77 Formula 1 seasons with fast two-phase progressive loading (WDC & WCC render immediately, followed by full race classifications).
  - Round-by-round points progression charts, **Teammate Race & Qualifying Head-to-Head Matrix**, and an interactive **"What-If" Points Simulator**.
- **Schedule & Circuit Explorer (1950–2026):**
  - Full historical & current calendars with Local/UTC timezone conversion, live next-session countdowns, and 15-minute session reminders.
  - **Real GPS-projected circuit maps** for all 26 active and 14 classic historical circuits with FIA S1/S2/S3 sector coloring, chequered start/finish gates, direction arrows, and interactive corner pins.
- **Native Desktop App (Tauri v2):**
  - Local Rust SQLite offline cache (`apex-storage`), live P1 system tray ticker, and native OS Red Flag / Safety Car / session reminder notifications.
- **SEO & AI Discoverability:**
  - Dynamic per-view OpenGraph & Twitter Card metadata injected at the edge, Schema.org JSON-LD (`WebApplication`, `WebSite`, `FAQPage`), `sitemap.xml`, `robots.txt`, and `llms.txt` / `llms-full.txt`.

---

## Monorepo Architecture

```text
kerbmetric/
├── packages/
│   ├── core/          # Shared TS F1 domain models, OpenF1 & Jolpica adapters, multi-tier cache, What-If math, replay engine, GPS circuit data
│   └── ui/            # Shared React 19 pit-wall UI (Timing Tower, 60fps Canvas Telemetry, CircuitMapSvg, Standings, Calendar, DesktopDownloadModal)
├── crates/
│   └── apex-storage/  # Pure-Rust SQLite persistence & read-through OpenF1/Jolpica client (offline historical & telemetry lap cache)
└── apps/
    ├── web/           # Cloudflare Workers edge app (Hono API, Edge/KV/D1 cache, LiveSessionHub Durable Object SSE, Vite SPA)
    └── desktop/       # Tauri v2 desktop app (Rust IPC commands, local SQLite DB, system tray ticker, native OS notifications)
```

---

## Development & Verification Scripts

```bash
# Install workspace dependencies
pnpm install

# Build shared packages & web bundle
pnpm build

# Run web app in dev mode (Vite frontend + Wrangler Worker API)
pnpm dev:web
pnpm dev:worker

# Run native Tauri v2 desktop app in dev mode
pnpm dev:desktop

# Build native desktop installer bundle (Tauri v2)
pnpm build:desktop

# Run TypeScript & Rust verification test suites
pnpm test
pnpm typecheck
pnpm test:rust
```

---

## Deployment & CI/CD

KerbMetric runs two simultaneous Cloudflare Worker environments configured in [`apps/web/wrangler.toml`](apps/web/wrangler.toml):

| Environment | Worker Name | URL | Trigger | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Dev** | `kerbmetric-dev` | `https://kerbmetric-dev.<subdomain>.workers.dev` | Auto on every push to `main` (`.github/workflows/deploy-dev.yml`) | Isolated preview KV cache; serves `robots.txt` `Disallow: /` and `X-Robots-Tag: noindex, nofollow` |
| **Production** | `kerbmetric` | `https://kerbmetric.matthewtrefusis.com` | Tag push `v*` or manual dispatch (`.github/workflows/deploy-prod.yml`) | Served exclusively on custom domain (`workers_dev = false`) with production KV & D1 |
| **Desktop** | KerbMetric v* | GitHub Releases | Tag push `v*` or manual dispatch (`.github/workflows/release-desktop.yml`) | Builds Windows (`.msi`/`.exe`), macOS (`.dmg`), and Linux (`.AppImage`/`.deb`) installers |

### Manual Deploy Commands

```bash
# Deploy Dev Worker (*.workers.dev)
pnpm deploy:dev

# Deploy Production Worker (custom .com domain)
pnpm deploy:prod
```

### Cloudflare & GitHub Secrets Setup

1. Create KV namespaces & D1 database in Cloudflare (if setting up a fresh account):
   ```bash
   wrangler kv namespace create F1_CACHE
   wrangler kv namespace create F1_CACHE --preview
   wrangler d1 create apextelemetry-db
   wrangler d1 migrations apply apextelemetry-db --remote
   ```
2. Update the KV/D1 IDs and custom domain `routes` in `apps/web/wrangler.toml`.
3. Add `CLOUDFLARE_API_TOKEN` (Workers Scripts, KV, and D1 edit permissions) and `CLOUDFLARE_ACCOUNT_ID` in **GitHub Repo → Settings → Secrets and variables → Actions** to enable automatic deploys.

---

## Data Sources & Caching

- **Post-Session Telemetry & Timing (2023–present):** [OpenF1 API](https://openf1.org)
  - **Free tier note:** OpenF1 serves historical/completed sessions for free (available shortly after a session ends), which powers KerbMetric's full race replay and telemetry studio. **Real-time timing during an active F1 session is restricted by OpenF1 to paid/authenticated accounts** — on the free tier, KerbMetric cannot stream live in-progress races and instead runs in Replay Mode on completed sessions.
- **Historical Standings, Results & Calendars (1950–present):** [Jolpica F1 API](https://github.com/jolpica/jolpica-f1) (Ergast-compatible)
- **Circuit GPS Geometry:** [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits)
- **Multi-Tier Caching:** Client memory cache → Cloudflare Edge Cache API → Cloudflare KV → Cloudflare D1 (web) / local SQLite (desktop), with request deduplication and rate-limit backoff.
