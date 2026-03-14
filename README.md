# 400krsk Monorepo

Main workspace for the Krasnoyarsk city quest product.

## Projects

- `krasnoyarsk-routes` - Telegram Mini App frontend (React + Vite).
- `krasnoyarsk-routes-server` - API, game engine, analytics, content admin, Telegram bot.
- `ai-club-landing` - standalone static landing page.

## Current Product Scope

The active product is the pair:

1. `krasnoyarsk-routes`
2. `krasnoyarsk-routes-server`

## Quick Start

Backend:

```powershell
cd C:\Users\akart\Desktop\400krsk\krasnoyarsk-routes-server
Copy-Item .env.example .env
npm install
npm run dev
```

Frontend:

```powershell
cd C:\Users\akart\Desktop\400krsk\krasnoyarsk-routes
Copy-Item .env.example .env
npm install
npm run dev
```

## What Was Upgraded

- Single source of truth for routes: `krasnoyarsk-routes-server/data/routes.json`.
- Persistent player and session storage: `krasnoyarsk-routes-server/data/state.json`.
- Real task validation (answer, QR, media, geo, timer, sequence).
- Unlocking chapters by progression.
- Admin JSON editor at `/admin`.
- Public leaderboard and admin analytics API.
