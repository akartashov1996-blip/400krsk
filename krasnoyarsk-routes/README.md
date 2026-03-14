# Krasnoyarsk Routes Mini App

Telegram Mini App frontend for the city quest game.

## Features

- Onboarding poster + role selection.
- Chapter list with lock/unlock progression.
- Route map + stop cards.
- Real task submission UI:
  - text answer
  - QR code input
  - photo/audio media upload
  - geolocation capture
- Progress, XP, activity feed, chapter finale.
- Leaderboard view.

## Local Run

```powershell
cd C:\Users\akart\Desktop\400krsk\krasnoyarsk-routes
Copy-Item .env.example .env
npm install
npm run dev
```

## Env

- `VITE_API_URL` - backend API URL.
