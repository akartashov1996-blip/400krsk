import { nanoid } from 'nanoid'
import { getRouteById, getRoutes } from './routes-repository.js'
import {
  ensureSequentialProgress,
  normalizeText,
  validateTaskSubmission,
} from './game-engine.js'
import { getOrCreatePlayer, getSession, saveAnalyticsEvent, savePlayer, saveSession } from './storage.js'

const TELEGRAM_API_BASE = 'https://api.telegram.org'

const createMainKeyboard = () => ({
  keyboard: [
    [{ text: 'Маршруты' }, { text: 'Мой профиль' }],
    [{ text: 'Текущая точка' }, { text: 'Помощь' }],
  ],
  resize_keyboard: true,
})

const toRouteSummary = (route, isLocked) =>
  [
    `*${route.title}*`,
    route.tagline,
    `Длительность: ${route.durationMinutes} мин`,
    `Дистанция: ${route.distanceKm} км`,
    `Сложность: ${route.difficulty}`,
    '',
    isLocked ? 'Статус: пока закрыт (нужно пройти предыдущую главу).' : 'Статус: доступен.',
    '',
    route.description,
  ].join('\n')

const toStopMessage = (route, stop, index, total) => {
  const mapsUrl = `https://maps.google.com/?q=${stop.coordinates.lat},${stop.coordinates.lng}`
  return [
    `Точка ${index + 1}/${total}: *${stop.name}*`,
    '',
    stop.story,
    '',
    `Задание: ${stop.task.prompt}`,
    '',
    `Навигатор: ${mapsUrl}`,
  ].join('\n')
}

const supportsBotSubmission = (taskType) => ['quiz', 'question', 'qr', 'timed', 'final'].includes(taskType)

export const startTelegramBot = () => {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) {
    console.log('TELEGRAM_BOT_TOKEN не задан, Telegram-бот не запущен.')
    return
  }

  let offset = 0

  const tgCall = async (method, payload = {}) => {
    const response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (!response.ok) throw new Error(`Telegram API ${method} failed: ${response.status}`)
    const data = await response.json()
    if (!data.ok) throw new Error(`Telegram API ${method} error: ${data.description}`)
    return data.result
  }

  const sendMessage = (chatId, text, extra = {}) =>
    tgCall('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'Markdown',
      ...extra,
    })

  const answerCallback = (id, text) =>
    tgCall('answerCallbackQuery', {
      callback_query_id: id,
      text,
      show_alert: false,
    })

  const getPlayer = async (messageUser) => {
    const userId = String(messageUser.id)
    const username = messageUser.username || messageUser.first_name || 'telegram-user'
    return getOrCreatePlayer(userId, username)
  }

  const listRoutesForPlayer = async (player) => {
    const routes = await getRoutes()
    return routes.map((route) => {
      const isLocked = Boolean(
        route.unlockAfterRouteId && !player.finishedRoutes.includes(route.unlockAfterRouteId),
      )
      return { route, isLocked }
    })
  }

  const showRoutes = async (chatId, player) => {
    const items = await listRoutesForPlayer(player)
    const inlineKeyboard = items.map(({ route, isLocked }) => [
      { text: `${isLocked ? '🔒' : '🧭'} ${route.title}`, callback_data: `route:${route.id}` },
    ])

    await sendMessage(chatId, 'Выберите игровую главу:', {
      reply_markup: { inline_keyboard: inlineKeyboard },
    })
  }

  const showProfile = async (chatId, player) => {
    const badges = player.badges.length ? player.badges.join(', ') : 'Пока нет'
    const artifacts = player.artifacts?.length || 0

    await sendMessage(
      chatId,
      [
        `Профиль игрока`,
        `Роль: *${player.role || 'researcher'}*`,
        `XP: *${player.xp}*`,
        `Coins: *${player.coins || 0}*`,
        `Артефакты: *${artifacts}*`,
        `Пройдено глав: *${player.finishedRoutes.length}*`,
        `Бейджи: ${badges}`,
      ].join('\n'),
      { reply_markup: createMainKeyboard() },
    )
  }

  const getNextStop = async (player) => {
    if (!player.activeRouteId || !player.activeSessionId) return null
    const route = await getRouteById(player.activeRouteId)
    if (!route) return null

    const session = await getSession(player.activeSessionId)
    if (!session) return null

    const completed = new Set(session.completedStopIds || [])
    const nextStop = route.stops.find((stop) => !completed.has(stop.id))
    if (!nextStop) return { route, session, stop: null }
    return { route, session, stop: nextStop }
  }

  const showCurrentStop = async (chatId, player) => {
    const payload = await getNextStop(player)
    if (!payload) {
      await sendMessage(chatId, 'У вас нет активного маршрута. Нажмите «Маршруты».', {
        reply_markup: createMainKeyboard(),
      })
      return
    }

    const { route, stop } = payload
    if (!stop) {
      await sendMessage(chatId, 'Глава уже завершена. Возвращайтесь в раздел «Маршруты».', {
        reply_markup: createMainKeyboard(),
      })
      return
    }

    const stopIndex = route.stops.findIndex((item) => item.id === stop.id)
    const botCanHandle = supportsBotSubmission(stop.task.type)
    const helper = botCanHandle
      ? 'Нажмите «Ответить на задание», затем отправьте ответ текстом.'
      : 'Это задание нужно закрыть в Mini App (фото/аудио/гео).'

    await sendMessage(chatId, `${toStopMessage(route, stop, stopIndex, route.stops.length)}\n\n${helper}`, {
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Ответить на задание', callback_data: `answer:${stop.id}` }],
          [{ text: 'Подтвердить выполнение', callback_data: `checkin:${stop.id}` }],
        ],
      },
    })
  }

  const startRoute = async (chatId, player, routeId) => {
    const route = await getRouteById(routeId)
    if (!route) {
      await sendMessage(chatId, 'Маршрут не найден, выберите другой.')
      return
    }

    if (route.unlockAfterRouteId && !player.finishedRoutes.includes(route.unlockAfterRouteId)) {
      await sendMessage(chatId, 'Эта глава пока заблокирована. Сначала завершите предыдущую.')
      return
    }

    const session = await saveSession({
      id: nanoid(10),
      routeId: route.id,
      user: player.id,
      username: player.username,
      completedStopIds: [],
      taskAttempts: {},
      waitingAnswerForStopId: null,
      lastSubmission: null,
      startedAt: new Date().toISOString(),
      finished: false,
    })

    const nextPlayer = await savePlayer({
      ...player,
      activeRouteId: route.id,
      activeSessionId: session.id,
    })

    await saveAnalyticsEvent({
      type: 'route_started',
      userId: nextPlayer.id,
      routeId: route.id,
      sessionId: session.id,
      source: 'telegram-bot',
    })

    await sendMessage(chatId, toRouteSummary(route, false))
    await showCurrentStop(chatId, nextPlayer)
  }

  const finishRouteIfNeeded = async (chatId, player, route, session) => {
    const completedCount = (session.completedStopIds || []).length
    if (completedCount < route.stops.length) return player
    if (player.finishedRoutes.includes(route.id)) return player

    const nextPlayer = await savePlayer({
      ...player,
      xp: player.xp + Number(route.reward?.xp || 0),
      coins: (player.coins || 0) + Number(route.reward?.coins || 0),
      activeRouteId: null,
      activeSessionId: null,
      finishedRoutes: [...player.finishedRoutes, route.id],
      badges: route.reward?.badge ? [...(player.badges || []), route.reward.badge] : player.badges,
      artifacts: route.reward?.artifact ? [...(player.artifacts || []), route.reward.artifact] : player.artifacts,
    })

    await saveSession({
      ...session,
      finished: true,
      finishedAt: new Date().toISOString(),
    })

    await saveAnalyticsEvent({
      type: 'route_finished',
      userId: nextPlayer.id,
      routeId: route.id,
      sessionId: session.id,
      source: 'telegram-bot',
    })

    await sendMessage(
      chatId,
      [`Глава завершена: *${route.title}*`, `Награда: ${route.reward.summary}`, `+${route.reward.xp} XP`].join('\n'),
      { reply_markup: createMainKeyboard() },
    )

    return nextPlayer
  }

  const performCheckin = async (chatId, player, stopId) => {
    if (!player.activeRouteId || !player.activeSessionId) {
      await sendMessage(chatId, 'Сначала выберите и начните маршрут.')
      return
    }

    const route = await getRouteById(player.activeRouteId)
    const session = await getSession(player.activeSessionId)
    if (!route || !session) {
      await sendMessage(chatId, 'Активная сессия не найдена. Выберите маршрут заново.')
      return
    }

    const stop = route.stops.find((item) => item.id === stopId)
    if (!stop) {
      await sendMessage(chatId, 'Эта точка не относится к вашему маршруту.')
      return
    }

    const sequenceCheck = ensureSequentialProgress(route, session.completedStopIds || [], stopId)
    if (!sequenceCheck.ok) {
      await sendMessage(chatId, sequenceCheck.reason)
      return
    }

    let submission = session.lastSubmission || {}
    if (!supportsBotSubmission(stop.task.type)) {
      await sendMessage(chatId, 'Это задание нужно закрыть в Mini App. В боте подтверждение недоступно.')
      return
    }

    if (stop.task.type === 'qr' && submission.answer && !submission.qrCode) {
      submission = { qrCode: submission.answer }
    }

    const validation = validateTaskSubmission({
      route,
      stop,
      session,
      submission,
    })
    if (!validation.accepted) {
      await sendMessage(chatId, validation.reason || 'Задание не засчитано.')
      return
    }

    const completed = new Set(session.completedStopIds || [])
    if (!completed.has(stop.id)) {
      completed.add(stop.id)

      await saveAnalyticsEvent({
        type: 'stop_completed',
        userId: player.id,
        routeId: route.id,
        stopId: stop.id,
        source: 'telegram-bot',
      })

      await savePlayer({
        ...player,
        xp: player.xp + Number(stop.reward?.xp || 0),
        coins: (player.coins || 0) + Number(stop.reward?.coins || 0),
      })

      await sendMessage(chatId, `Точка засчитана. +${stop.reward?.xp || 0} XP`)
    }

    const nextSession = await saveSession({
      ...session,
      completedStopIds: [...completed],
      lastSubmission: null,
      waitingAnswerForStopId: null,
    })

    const refreshedPlayer = await getOrCreatePlayer(player.id, player.username)
    const finishedPlayer = await finishRouteIfNeeded(chatId, refreshedPlayer, route, nextSession)
    await showCurrentStop(chatId, finishedPlayer)
  }

  const processAnswer = async (chatId, player, messageText) => {
    if (!player.activeSessionId) return false
    const session = await getSession(player.activeSessionId)
    if (!session?.waitingAnswerForStopId) return false

    const route = await getRouteById(player.activeRouteId)
    const stop = route?.stops.find((item) => item.id === session.waitingAnswerForStopId)
    if (!route || !stop) return false

    const answer = messageText.trim()
    const nextSession = await saveSession({
      ...session,
      lastSubmission: {
        answer,
        qrCode: stop.task.type === 'qr' ? normalizeText(answer) : undefined,
      },
      waitingAnswerForStopId: session.waitingAnswerForStopId,
    })
    void nextSession

    await sendMessage(chatId, 'Ответ сохранен. Теперь нажмите «Подтвердить выполнение».')
    return true
  }

  const handleMessage = async (message) => {
    if (!message?.chat?.id || !message.from || !message.text) return

    const chatId = message.chat.id
    const player = await getPlayer(message.from)
    const text = message.text.trim()

    const answerHandled = await processAnswer(chatId, player, text)
    if (answerHandled) return

    if (text === '/start') {
      await sendMessage(
        chatId,
        [
          'Привет! Это Telegram-квест по маршрутам Красноярска.',
          'Выбирайте главу, выполняйте задания и открывайте эпохи.',
        ].join('\n\n'),
        { reply_markup: createMainKeyboard() },
      )
      return
    }

    if (text === '/help' || text === 'Помощь') {
      await sendMessage(
        chatId,
        [
          'Доступные команды:',
          '/start - запуск',
          '/help - справка',
          'Маршруты - выбор главы',
          'Текущая точка - продолжить прохождение',
          'Мой профиль - прогресс игрока',
        ].join('\n'),
        { reply_markup: createMainKeyboard() },
      )
      return
    }

    if (text === 'Маршруты') return showRoutes(chatId, player)
    if (text === 'Текущая точка') return showCurrentStop(chatId, player)
    if (text === 'Мой профиль') return showProfile(chatId, player)

    await sendMessage(chatId, 'Используйте кнопки меню: Маршруты, Текущая точка, Мой профиль.')
  }

  const handleCallback = async (callbackQuery) => {
    const chatId = callbackQuery?.message?.chat?.id
    const data = callbackQuery?.data
    const from = callbackQuery?.from
    if (!chatId || !data || !from) return

    const player = await getPlayer(from)
    const [action, value] = data.split(':')

    if (action === 'route') {
      const route = await getRouteById(value)
      if (route) {
        const isLocked = Boolean(route.unlockAfterRouteId && !player.finishedRoutes.includes(route.unlockAfterRouteId))
        await sendMessage(chatId, toRouteSummary(route, isLocked), {
          reply_markup: {
            inline_keyboard: isLocked ? [] : [[{ text: 'Начать маршрут', callback_data: `start:${route.id}` }]],
          },
        })
      }
      await answerCallback(callbackQuery.id, 'Глава открыта')
      return
    }

    if (action === 'start') {
      await startRoute(chatId, player, value)
      await answerCallback(callbackQuery.id, 'Маршрут начат')
      return
    }

    if (action === 'answer') {
      if (!player.activeSessionId) {
        await sendMessage(chatId, 'Нет активной сессии. Запустите маршрут заново.')
        await answerCallback(callbackQuery.id, 'Нет активного маршрута')
        return
      }

      const session = await getSession(player.activeSessionId)
      if (!session) {
        await sendMessage(chatId, 'Сессия не найдена. Запустите маршрут заново.')
        await answerCallback(callbackQuery.id, 'Сессия не найдена')
        return
      }

      await saveSession({
        ...session,
        waitingAnswerForStopId: value,
      })
      await sendMessage(chatId, 'Отправьте ответ одним сообщением.')
      await answerCallback(callbackQuery.id, 'Жду ваш ответ')
      return
    }

    if (action === 'checkin') {
      await performCheckin(chatId, player, value)
      await answerCallback(callbackQuery.id, 'Проверяем точку')
    }
  }

  const poll = async () => {
    try {
      const updates = await tgCall('getUpdates', {
        timeout: 30,
        offset,
        allowed_updates: ['message', 'callback_query'],
      })

      for (const update of updates) {
        offset = update.update_id + 1
        if (update.message) await handleMessage(update.message)
        if (update.callback_query) await handleCallback(update.callback_query)
      }
    } catch (error) {
      console.error('Polling error:', error.message)
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }

    setImmediate(poll)
  }

  console.log('Telegram-бот запущен в режиме long polling.')
  poll()
}
