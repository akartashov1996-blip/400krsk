const normalizeText = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')

const toRadians = (deg) => (deg * Math.PI) / 180

const distanceMeters = (lat1, lon1, lat2, lon2) => {
  const earthRadius = 6371000
  const dLat = toRadians(lat2 - lat1)
  const dLon = toRadians(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2)

  return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

const ensureSequentialProgress = (route, completedStopIds, stopId) => {
  const stopIndex = route.stops.findIndex((stop) => stop.id === stopId)
  if (stopIndex < 0) {
    return { ok: false, reason: 'Точка не найдена в маршруте.' }
  }

  for (let i = 0; i < stopIndex; i += 1) {
    if (!completedStopIds.includes(route.stops[i].id)) {
      return {
        ok: false,
        reason: `Сначала нужно пройти предыдущую точку: ${route.stops[i].name}`,
      }
    }
  }

  return { ok: true }
}

const validateTaskSubmission = ({ route, stop, session, submission }) => {
  const task = stop.task || {}
  const type = task.type || 'final'
  const payload = submission || {}

  if (type === 'quiz' || type === 'question') {
    const expected = normalizeText(task.expectedAnswer)
    const actual = normalizeText(payload.answer)

    if (!actual) {
      return { accepted: false, reason: 'Нужно ввести ответ на вопрос.' }
    }

    if (expected && !actual.includes(expected)) {
      return { accepted: false, reason: 'Ответ не засчитан. Попробуйте еще раз.' }
    }

    return { accepted: true, details: { answer: payload.answer } }
  }

  if (type === 'qr') {
    const expectedQr = normalizeText(task.expectedQr)
    const actualQr = normalizeText(payload.qrCode)

    if (!actualQr) {
      return { accepted: false, reason: 'Нужно отсканировать и отправить QR-код.' }
    }

    if (expectedQr && actualQr !== expectedQr) {
      return { accepted: false, reason: 'QR-код не совпадает с ожидаемым.' }
    }

    return { accepted: true, details: { qrCode: payload.qrCode } }
  }

  if (type === 'photo' || type === 'audio') {
    if (!payload.mediaId) {
      return { accepted: false, reason: 'Нужно прикрепить медиафайл для этого задания.' }
    }

    return { accepted: true, details: { mediaId: payload.mediaId } }
  }

  if (type === 'geo') {
    const lat = Number(payload.lat)
    const lng = Number(payload.lng)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { accepted: false, reason: 'Нужно отправить текущую геопозицию.' }
    }

    const maxDistance = Number(task.maxDistanceMeters || 250)
    const meters = distanceMeters(lat, lng, Number(stop.coordinates.lat), Number(stop.coordinates.lng))
    if (meters > maxDistance) {
      return {
        accepted: false,
        reason: `Вы слишком далеко от точки. Сейчас ~${Math.round(meters)} м.`,
      }
    }

    return { accepted: true, details: { lat, lng, meters } }
  }

  if (type === 'timed') {
    const minElapsed = Number(task.minElapsedSeconds || 0)
    const startedAt = new Date(session.startedAt).getTime()
    const elapsedSeconds = Math.floor((Date.now() - startedAt) / 1000)

    if (minElapsed > 0 && elapsedSeconds < minElapsed) {
      return {
        accepted: false,
        reason: `Слишком рано для финала. Нужна пауза минимум ${minElapsed} сек.`,
      }
    }

    return { accepted: true, details: { elapsedSeconds } }
  }

  return { accepted: true, details: {} }
}

const summarizeAnalytics = (events, days = 30) => {
  const fromTime = Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000
  const filtered = events.filter((event) => new Date(event.at).getTime() >= fromTime)

  const byType = {}
  const routeStarts = {}
  const routeFinishes = {}
  const stopAttempts = {}
  const stopFailures = {}

  for (const event of filtered) {
    byType[event.type] = (byType[event.type] || 0) + 1

    if (event.type === 'route_started') {
      routeStarts[event.routeId] = (routeStarts[event.routeId] || 0) + 1
    }
    if (event.type === 'route_finished') {
      routeFinishes[event.routeId] = (routeFinishes[event.routeId] || 0) + 1
    }
    if (event.type === 'task_submitted') {
      stopAttempts[event.stopId] = (stopAttempts[event.stopId] || 0) + 1
    }
    if (event.type === 'task_rejected') {
      stopFailures[event.stopId] = (stopFailures[event.stopId] || 0) + 1
    }
  }

  return {
    days,
    totals: {
      events: filtered.length,
      byType,
    },
    funnels: {
      routeStarts,
      routeFinishes,
    },
    stops: {
      attempts: stopAttempts,
      failures: stopFailures,
    },
  }
}

export { ensureSequentialProgress, normalizeText, summarizeAnalytics, validateTaskSubmission }
