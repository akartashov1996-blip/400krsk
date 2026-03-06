const TELEGRAM_API_BASE = 'https://api.telegram.org'

const normalizeText = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')

const createMainKeyboard = () => ({
  keyboard: [
    [{ text: 'Маршруты' }, { text: 'Мой профиль' }],
    [{ text: 'Текущая точка' }, { text: 'Помощь' }],
  ],
  resize_keyboard: true,
})

const toRouteSummary = (route) =>
  [
    `*${route.title}*`,
    route.tagline,
    `Длительность: ${route.durationMinutes} мин`,
    `Дистанция: ${route.distanceKm} км`,
    `Сложность: ${route.difficulty}`,
    `Точек: ${route.stops.length}`,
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

const getOrCreatePlayer = (players, chatId, username) => {
  if (!players.has(chatId)) {
    players.set(chatId, {
      chatId,
      username: username || 'guest',
      xp: 0,
      badges: [],
      activeRouteId: null,
      completedStops: [],
      waitingAnswerForStopId: null,
      finishedRoutes: [],
    })
  }

  const player = players.get(chatId)
  if (username) player.username = username
  return player
}

export const startTelegramBot = ({ routes }) => {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) {
    console.log('TELEGRAM_BOT_TOKEN не задан, Telegram-бот не запущен.')
    return
  }

  const players = new Map()
  let offset = 0

  const tgCall = async (method, payload = {}) => {
    const response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      throw new Error(`Telegram API ${method} failed: ${response.status}`)
    }

    const data = await response.json()
    if (!data.ok) {
      throw new Error(`Telegram API ${method} error: ${data.description}`)
    }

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

  const showRoutes = async (chatId) => {
    const inlineKeyboard = routes.map((route) => [
      { text: route.title, callback_data: `route:${route.id}` },
    ])

    await sendMessage(chatId, 'Выберите игровой маршрут по Красноярску:', {
      reply_markup: { inline_keyboard: inlineKeyboard },
    })
  }

  const showProfile = async (chatId, player) => {
    const badges = player.badges.length ? player.badges.join(', ') : 'Пока нет'
    const finishedCount = player.finishedRoutes.length

    await sendMessage(
      chatId,
      [`Профиль игрока`, `XP: *${player.xp}*`, `Пройдено маршрутов: *${finishedCount}*`, `Бейджи: ${badges}`].join(
        '\n',
      ),
      { reply_markup: createMainKeyboard() },
    )
  }

  const showCurrentStop = async (chatId, player) => {
    if (!player.activeRouteId) {
      await sendMessage(chatId, 'У вас нет активного маршрута. Нажмите «Маршруты».', {
        reply_markup: createMainKeyboard(),
      })
      return
    }

    const route = routes.find((item) => item.id === player.activeRouteId)
    if (!route) {
      player.activeRouteId = null
      player.completedStops = []
      await sendMessage(chatId, 'Маршрут больше не доступен. Выберите новый.')
      return
    }

    const nextStop = route.stops.find((stop) => !player.completedStops.includes(stop.id))
    if (!nextStop) {
      await finishRoute(chatId, player, route)
      return
    }

    const stopIndex = route.stops.findIndex((stop) => stop.id === nextStop.id)

    await sendMessage(chatId, toStopMessage(route, nextStop, stopIndex, route.stops.length), {
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Ответить на задание', callback_data: `answer:${nextStop.id}` }],
          [{ text: 'Подтвердить выполнение', callback_data: `checkin:${nextStop.id}` }],
        ],
      },
    })
  }

  const finishRoute = async (chatId, player, route) => {
    player.xp += route.reward.xp
    player.badges.push(route.title)
    player.finishedRoutes.push(route.id)
    player.activeRouteId = null
    player.completedStops = []
    player.waitingAnswerForStopId = null

    await sendMessage(
      chatId,
      [`Маршрут завершен: *${route.title}*`, `Награда: ${route.reward.summary}`, `+${route.reward.xp} XP`].join('\n'),
      { reply_markup: createMainKeyboard() },
    )
  }

  const startRoute = async (chatId, player, routeId) => {
    const route = routes.find((item) => item.id === routeId)
    if (!route) {
      await sendMessage(chatId, 'Маршрут не найден, выберите другой.')
      return
    }

    player.activeRouteId = route.id
    player.completedStops = []
    player.waitingAnswerForStopId = null

    await sendMessage(chatId, toRouteSummary(route), {
      reply_markup: {
        inline_keyboard: [[{ text: 'Начать маршрут', callback_data: `start:${route.id}` }]],
      },
    })
  }

  const completeStop = async (chatId, player, stopId) => {
    if (!player.activeRouteId) {
      await sendMessage(chatId, 'Сначала выберите и начните маршрут.')
      return
    }

    const route = routes.find((item) => item.id === player.activeRouteId)
    if (!route) return

    const stop = route.stops.find((item) => item.id === stopId)
    if (!stop) {
      await sendMessage(chatId, 'Эта точка не относится к вашему маршруту.')
      return
    }

    if (!player.completedStops.includes(stop.id)) {
      player.completedStops.push(stop.id)
      player.xp += stop.reward.xp
      await sendMessage(chatId, `Точка засчитана. +${stop.reward.xp} XP`) 
    }

    const isFinished = player.completedStops.length >= route.stops.length
    if (isFinished) {
      await finishRoute(chatId, player, route)
      return
    }

    await showCurrentStop(chatId, player)
  }

  const processAnswer = async (chatId, player, text) => {
    if (!player.waitingAnswerForStopId || !player.activeRouteId) return false

    const route = routes.find((item) => item.id === player.activeRouteId)
    const stop = route?.stops.find((item) => item.id === player.waitingAnswerForStopId)
    if (!route || !stop) {
      player.waitingAnswerForStopId = null
      return false
    }

    const expected = normalizeText(stop.task.expectedAnswer)
    const actual = normalizeText(text)

    const isCorrect = expected ? actual.includes(expected) : actual.length > 0

    if (!isCorrect) {
      await sendMessage(chatId, 'Ответ не засчитан. Попробуйте еще раз.')
      return true
    }

    player.waitingAnswerForStopId = null
    await sendMessage(chatId, 'Ответ принят. Теперь нажмите «Подтвердить выполнение».')
    return true
  }

  const handleMessage = async (message) => {
    if (!message?.chat?.id || !message.text) return

    const chatId = message.chat.id
    const player = getOrCreatePlayer(players, chatId, message.from?.username)

    const handledAnswer = await processAnswer(chatId, player, message.text)
    if (handledAnswer) return

    const text = message.text.trim()

    if (text === '/start') {
      await sendMessage(
        chatId,
        [
          'Привет! Это Telegram-квест по туристическим маршрутам Красноярска.',
          'Выбирайте маршрут, проходите точки, выполняйте задания и получайте XP.',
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
          '/start - запустить бота',
          '/help - помощь',
          'Маршруты - выбор маршрута',
          'Текущая точка - продолжить прохождение',
          'Мой профиль - прогресс и награды',
        ].join('\n'),
        { reply_markup: createMainKeyboard() },
      )
      return
    }

    if (text === 'Маршруты') {
      await showRoutes(chatId)
      return
    }

    if (text === 'Текущая точка') {
      await showCurrentStop(chatId, player)
      return
    }

    if (text === 'Мой профиль') {
      await showProfile(chatId, player)
      return
    }

    await sendMessage(chatId, 'Используйте кнопки меню: Маршруты, Текущая точка, Мой профиль.')
  }

  const handleCallback = async (callbackQuery) => {
    const chatId = callbackQuery?.message?.chat?.id
    const data = callbackQuery?.data
    if (!chatId || !data) return

    const player = getOrCreatePlayer(players, chatId, callbackQuery.from?.username)
    const [action, value] = data.split(':')

    if (action === 'route') {
      const route = routes.find((item) => item.id === value)
      if (route) {
        await sendMessage(chatId, toRouteSummary(route), {
          reply_markup: {
            inline_keyboard: [[{ text: 'Начать маршрут', callback_data: `start:${route.id}` }]],
          },
        })
      }
      await answerCallback(callbackQuery.id, 'Маршрут открыт')
      return
    }

    if (action === 'start') {
      await startRoute(chatId, player, value)
      await showCurrentStop(chatId, player)
      await answerCallback(callbackQuery.id, 'Маршрут начат')
      return
    }

    if (action === 'answer') {
      player.waitingAnswerForStopId = value
      await sendMessage(chatId, 'Отправьте ответ одним сообщением.')
      await answerCallback(callbackQuery.id, 'Жду ваш ответ')
      return
    }

    if (action === 'checkin') {
      await completeStop(chatId, player, value)
      await answerCallback(callbackQuery.id, 'Точка проверена')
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

        if (update.message) {
          await handleMessage(update.message)
        }

        if (update.callback_query) {
          await handleCallback(update.callback_query)
        }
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
