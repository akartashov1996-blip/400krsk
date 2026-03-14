# Deployment Notes

## Backend

Required env:

- `PORT`
- `TELEGRAM_BOT_TOKEN`
- `ADMIN_TOKEN`
- `CORS_ORIGIN`

Run:

```powershell
cd C:\Users\akart\Desktop\400krsk\krasnoyarsk-routes-server
npm ci
npm run start
```

Persist these files/directories between deploys:

- `krasnoyarsk-routes-server/data/state.json`
- `krasnoyarsk-routes-server/data/routes.json`
- `krasnoyarsk-routes-server/data/uploads/`

## Frontend

Required env:

- `VITE_API_URL`

Build:

```powershell
cd C:\Users\akart\Desktop\400krsk\krasnoyarsk-routes
npm ci
npm run build
```

Deploy `krasnoyarsk-routes/dist` to a public HTTPS host.

## Telegram Mini App

Set menu button in `@BotFather`:

1. `/setmenubutton`
2. Select your bot
3. Set button text
4. Set Mini App URL to your frontend HTTPS URL
