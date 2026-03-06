# Krasnoyarsk Routes Mini App

Telegram Mini App с UX/UI для игровых туристических маршрутов по Красноярску.

## 1) Запуск API и Telegram-бота

Откройте терминал в:
`C:\Users\gs\Downloads\Telegram Desktop\Новая папка\krasnoyarsk-routes-server`

```powershell
$env:TELEGRAM_BOT_TOKEN="ВАШ_ТОКЕН"
npm install
npm run dev
```

API будет доступен на `http://localhost:4000`.

## 2) Запуск фронтенда Mini App

Откройте второй терминал в:
`C:\Users\gs\Downloads\Telegram Desktop\Новая папка\krasnoyarsk-routes`

```powershell
$env:VITE_API_URL="http://localhost:4000"
npm install
npm run dev
```

Локально откроется Vite-адрес, обычно `http://localhost:5173`.

## 3) Сделать именно Telegram Mini App

Для Telegram нужен публичный HTTPS URL фронтенда.

1. Разверните фронтенд (`npm run build`) на Vercel/Netlify/другом HTTPS хостинге.
2. В `@BotFather` для бота создайте кнопку mini app:
   - `/setmenubutton`
   - выберите бота
   - укажите текст кнопки, например `Маршруты`
   - укажите HTTPS URL вашего фронтенда
3. Откройте бота в Telegram и нажмите кнопку меню.

## 4) Что уже реализовано в интерфейсе

- Мобильный UX, оптимизированный под Telegram.
- Интеграция с Telegram WebApp SDK (`MainButton`, `BackButton`, тема Telegram).
- Экран маршрутов, экран прохождения, карта и лента активности.
- Прогресс и XP по точкам.

## 5) Переменные окружения

Фронтенд:
- `VITE_API_URL` - адрес API (например, `https://api.example.com`)

Сервер:
- `TELEGRAM_BOT_TOKEN` - токен бота от BotFather
