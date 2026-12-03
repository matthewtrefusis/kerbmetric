# ApexTelemetry

Cross-platform Formula 1 live timing, telemetry comparison, championship hub, and circuit explorer built to deploy both to **Cloudflare Workers** (Hono + KV + D1 + Durable Objects) and as a native desktop application with **Tauri v2** (Rust + SQLite + System Tray + OS Notifications).

## Monorepo Architecture

```text
apex-telemetry/
├── packages/
│   ├── core/          # Shared TS F1 domain models, OpenF1 & Jolpica adapters, caching policies, What-If math, replay engine
│   └── ui/            # Shared React 19 + dark motorsport pit-wall UI (Timing Tower, 60fps Canvas Telemetry, Standings, Calendar)
├── crates/
│   └── apex-storage/  # Pure-Rust SQLite persistence & read-through OpenF1/Jolpica client (offline historical & telemetry lap cache)
└── apps/
    ├── web/           # Cloudflare Workers edge deployment (Hono API, KV/D1 multi-tier cache, LiveSessionHub Durable Object SSE, Vite SPA)
    └── desktop/       # Tauri v2 desktop app (Rust IPC commands, local SQLite DB, system tray mini-widget, 15-min native OS reminders)
```

## Key Capabilities

- **Live Race & Session Command Center:** Virtualized 60fps timing tower with purple/green/yellow sector & lap indicators, tire compound/age, pit counts, DRS/PIT badges, live weather + wind vector compass, Race Control feed, and full Replay Scrubber (1×–10×) when no live session is active.
- **Telemetry & Lap Comparison Studio:** 60fps High-DPI Canvas synchronized 4-channel telemetry traces (Speed, Delta-Time with shaded advantage regions, Throttle/Brake, Gear & DRS) with crosshair HUD & zoom, plus Tire Degradation curves, virtualized lap ledger, shareable deep links, and CSV/JSON export.
- **Championship Hub:** WDC & WCC tables, round-by-round points progression chart, Teammate Head-to-Head Matrix, and interactive **"What-If" Points Simulator**.
- **Schedule & Circuit Explorer:** 24-round calendar converted to Local or UTC timezone, live countdown timer to next session, 15-minute reminder alerts, procedural SVG circuit layouts, technical profiles, and lap records.

## Development & Deployment Scripts

```bash
# Install workspace dependencies
pnpm install

# Build shared packages & web bundle
pnpm build

# Run web app in dev mode (Vite + Worker API)
pnpm dev:web
pnpm dev:worker

# Run native Tauri v2 desktop app in dev mode
pnpm dev:desktop

# Deploy Cloudflare Worker + static assets
pnpm deploy:worker

# Build native desktop installer bundle (Tauri v2)
pnpm build:desktop

# Run TypeScript & Rust verification test suites
pnpm test
pnpm typecheck
pnpm test:rust
```

## Cloudflare Workers Setup

1. Create KV namespace & D1 database in Cloudflare:
   ```bash
   wrangler kv namespace create F1_CACHE
   wrangler d1 create apextelemetry-db
   wrangler d1 migrations apply apextelemetry-db --remote
   ```
2. Update the `id` / `database_id` placeholders in `apps/web/wrangler.toml`.
3. Deploy with `pnpm deploy:worker`.
