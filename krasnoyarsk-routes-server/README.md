# Krasnoyarsk Routes Server

Backend for the Telegram Mini App and Telegram bot.

## Core Modules

- `src/index.js` - API routes and orchestration.
- `src/game-engine.js` - task validation and analytics aggregation.
- `src/storage.js` - persistent state store (`data/state.json`).
- `src/routes-repository.js` - routes CMS source (`data/routes.json`).
- `src/telegram-bot.js` - bot flow integrated with persistent progression.
- `public/index.html` - lightweight JSON routes admin UI.

## API Surface

- `GET /health`
- `GET /config`
- `GET /players/:userId`
- `POST /players/:userId/role`
- `GET /routes?user=:userId`
- `GET /routes/:id?user=:userId`
- `POST /sessions`
- `POST /sessions/:sessionId/checkin`
- `POST /media/upload`
- `GET /leaderboard`
- `GET /analytics/summary` (admin token required)
- `GET /admin/routes` (admin token required)
- `POST /admin/routes` (admin token required)

## Local Run

```powershell
cd C:\Users\akart\Desktop\400krsk\krasnoyarsk-routes-server
Copy-Item .env.example .env
npm install
npm run dev
```

## Admin

Open:

- `http://localhost:4000/admin`

Use `ADMIN_TOKEN` from env to load/save `routes.json`.
