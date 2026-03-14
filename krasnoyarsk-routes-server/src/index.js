import cors from 'cors'
import express from 'express'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nanoid } from 'nanoid'
import {
  ensureSequentialProgress,
  summarizeAnalytics,
  validateTaskSubmission,
} from './game-engine.js'
import { getRouteById, getRoutes, getRoutesData, saveRoutesData } from './routes-repository.js'
import {
  getAnalyticsEvents,
  getOrCreatePlayer,
  getPlayer,
  getState,
  getSession,
  saveAnalyticsEvent,
  savePlayer,
  saveSession,
} from './storage.js'
import { startTelegramBot } from './telegram-bot.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const uploadsDir = path.resolve(__dirname, '../data/uploads')
const publicDir = path.resolve(__dirname, '../public')

const app = express()
app.use(cors({ origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : true }))
app.use(express.json({ limit: '15mb' }))
app.use('/uploads', express.static(uploadsDir))
app.use('/admin', express.static(publicDir))

const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'dev-admin-token'

const requireAdmin = (req, res, next) => {
  const token = req.headers['x-admin-token'] || req.query.token
  if (token !== ADMIN_TOKEN) {
    return res.status(401).json({ error: 'Admin token is invalid' })
  }
  return next()
}

const toRouteProgress = (player, routeId) => player?.routeProgress?.[routeId] || { completedStopIds: [] }

const toPlayerProfile = (player) => ({
  id: player.id,
  username: player.username,
  role: player.role,
  xp: player.xp,
  coins: player.coins,
  badges: player.badges,
  artifacts: player.artifacts,
  finishedRoutes: player.finishedRoutes,
  routeProgress: player.routeProgress,
  activeRouteId: player.activeRouteId,
  activeSessionId: player.activeSessionId,
})

const sanitizeRouteForList = (route, player) => {
  const routeProgress = toRouteProgress(player, route.id)
  const finishedRoutes = player?.finishedRoutes || []
  const isLocked = Boolean(route.unlockAfterRouteId && !finishedRoutes.includes(route.unlockAfterRouteId))

  return {
    ...route,
    isLocked,
    isCompleted: finishedRoutes.includes(route.id),
    progressCount: routeProgress.completedStopIds.length,
    stopsCount: route.stops.length,
    stops: undefined,
  }
}

const appendTaskAttempt = (session, stopId, attempt) => {
  const attempts = session.taskAttempts || {}
  const history = Array.isArray(attempts[stopId]) ? attempts[stopId] : []
  return {
    ...attempts,
    [stopId]: [...history, attempt].slice(-10),
  }
}

const createRoleIfMissing = (player) => {
  if (player.role) return player
  return { ...player, role: 'researcher' }
}

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

app.get('/config', (_req, res) => {
  res.json({
    season: '400 лет Красноярска',
    uploadBaseUrl: '/uploads',
    telemetry: true,
  })
})

app.get('/players/:userId', async (req, res) => {
  const username = typeof req.query.username === 'string' ? req.query.username : 'guest'
  let player = await getOrCreatePlayer(req.params.userId, username)
  player = createRoleIfMissing(player)
  player = await savePlayer(player)
  res.json({ profile: toPlayerProfile(player) })
})

app.post('/players/:userId/role', async (req, res) => {
  const { role } = req.body || {}
  const allowedRoles = ['researcher', 'archivist', 'artifact-hunter', 'gastro-scout']
  if (!allowedRoles.includes(role)) {
    return res.status(400).json({ error: 'Role is invalid' })
  }

  const player = await getOrCreatePlayer(req.params.userId, req.body?.username || 'guest')
  const nextPlayer = await savePlayer({ ...player, role })
  res.json({ profile: toPlayerProfile(nextPlayer) })
})

app.get('/routes', async (req, res) => {
  const userId = typeof req.query.user === 'string' && req.query.user ? req.query.user : null
  const player = userId ? await getPlayer(userId) : null
  const routes = await getRoutes()
  const routesData = await getRoutesData()

  res.json({
    season: routesData.season,
    routes: routes.map((route) => sanitizeRouteForList(route, player)),
  })
})

app.get('/routes/:id', async (req, res) => {
  const route = await getRouteById(req.params.id)
  if (!route) return res.status(404).json({ error: 'Route not found' })

  const userId = typeof req.query.user === 'string' && req.query.user ? req.query.user : null
  const player = userId ? await getPlayer(userId) : null
  const routeProgress = toRouteProgress(player, route.id)
  const finishedRoutes = player?.finishedRoutes || []
  const isLocked = Boolean(route.unlockAfterRouteId && !finishedRoutes.includes(route.unlockAfterRouteId))

  res.json({
    ...route,
    isLocked,
    isCompleted: finishedRoutes.includes(route.id),
    progressCount: routeProgress.completedStopIds.length,
    completedStopIds: routeProgress.completedStopIds,
  })
})

app.get('/leaderboard', async (_req, res) => {
  const events = await getAnalyticsEvents()
  const playersById = {}
  const allPlayers = Object.values((await getState()).players)
  for (const player of allPlayers) {
    playersById[player.id] = player
  }

  const leaderboard = Object.values(playersById)
    .sort((a, b) => b.xp - a.xp)
    .slice(0, 25)
    .map((player, index) => ({
      rank: index + 1,
      userId: player.id,
      username: player.username,
      role: player.role,
      xp: player.xp,
      coins: player.coins || 0,
      finishedRoutes: player.finishedRoutes.length,
      artifacts: (player.artifacts || []).length,
    }))

  res.json({ leaderboard, totalPlayers: Object.keys(playersById).length, events: events.length })
})

app.post('/sessions', async (req, res) => {
  const { routeId, user, username } = req.body || {}
  const route = await getRouteById(routeId)
  if (!route) return res.status(404).json({ error: 'Route not found' })

  const player = createRoleIfMissing(await getOrCreatePlayer(String(user || 'webapp-guest'), username || 'guest'))
  const routePreview = sanitizeRouteForList(route, player)
  if (routePreview.isLocked) return res.status(403).json({ error: 'Route is locked' })

  const routeProgress = toRouteProgress(player, routeId)
  const session = await saveSession({
    id: nanoid(10),
    routeId,
    user: player.id,
    username: player.username,
    completedStopIds: routeProgress.completedStopIds,
    taskAttempts: {},
    finished: false,
    startedAt: new Date().toISOString(),
  })

  const nextPlayer = await savePlayer({
    ...player,
    activeRouteId: routeId,
    activeSessionId: session.id,
    routeProgress: {
      ...player.routeProgress,
      [routeId]: {
        ...routeProgress,
        completedStopIds: routeProgress.completedStopIds,
        lastSessionId: session.id,
      },
    },
  })

  await saveAnalyticsEvent({
    type: 'route_started',
    userId: nextPlayer.id,
    routeId,
    sessionId: session.id,
  })

  res.status(201).json({
    sessionId: session.id,
    completedStopIds: session.completedStopIds,
    profile: toPlayerProfile(nextPlayer),
  })
})

app.post('/sessions/:sessionId/checkin', async (req, res) => {
  const session = await getSession(req.params.sessionId)
  if (!session) return res.status(404).json({ error: 'Session not found' })

  const player = await getPlayer(session.user)
  if (!player) return res.status(404).json({ error: 'Player not found' })

  const route = await getRouteById(session.routeId)
  if (!route) return res.status(404).json({ error: 'Route not found' })

  const { stopId, submission } = req.body || {}
  const stop = route.stops.find((item) => item.id === stopId)
  if (!stop) return res.status(400).json({ error: 'Stop not found in route' })

  const routeProgress = toRouteProgress(player, route.id)
  const completedStopIds = Array.from(new Set(routeProgress.completedStopIds || []))

  const sequenceCheck = ensureSequentialProgress(route, completedStopIds, stopId)
  if (!sequenceCheck.ok) {
    await saveAnalyticsEvent({
      type: 'task_rejected',
      userId: player.id,
      routeId: route.id,
      stopId,
      reason: sequenceCheck.reason,
    })
    return res.status(409).json({ error: sequenceCheck.reason, code: 'SEQUENCE_BLOCK' })
  }

  const validation = validateTaskSubmission({ route, stop, session, submission })
  await saveAnalyticsEvent({
    type: validation.accepted ? 'task_submitted' : 'task_rejected',
    userId: player.id,
    routeId: route.id,
    stopId,
    accepted: validation.accepted,
    reason: validation.reason || null,
  })

  const nextSession = await saveSession({
    ...session,
    taskAttempts: appendTaskAttempt(session, stopId, {
      at: new Date().toISOString(),
      accepted: validation.accepted,
      reason: validation.reason || null,
    }),
  })

  if (!validation.accepted) {
    return res.status(422).json({ error: validation.reason, code: 'TASK_VALIDATION_FAILED' })
  }

  const completedSet = new Set(completedStopIds)
  const isNewStop = !completedSet.has(stopId)
  if (isNewStop) completedSet.add(stopId)

  const completedList = [...completedSet]
  const completedCount = completedList.length
  const totalStops = route.stops.length
  const finished = completedCount >= totalStops
  const alreadyFinished = player.finishedRoutes.includes(route.id)

  const nextPlayer = {
    ...player,
    xp: player.xp + (isNewStop ? Number(stop.reward?.xp || 0) : 0),
    coins: (player.coins || 0) + (isNewStop ? Number(stop.reward?.coins || 0) : 0),
    activeRouteId: finished ? null : route.id,
    activeSessionId: finished ? null : nextSession.id,
    routeProgress: {
      ...player.routeProgress,
      [route.id]: {
        ...routeProgress,
        completedStopIds: completedList,
        lastSessionId: nextSession.id,
        completedAt: finished ? new Date().toISOString() : null,
      },
    },
  }

  if (finished && !alreadyFinished) {
    nextPlayer.xp += Number(route.reward?.xp || 0)
    nextPlayer.coins += Number(route.reward?.coins || 0)
    nextPlayer.finishedRoutes = [...player.finishedRoutes, route.id]
    if (route.reward?.badge) nextPlayer.badges = [...(player.badges || []), route.reward.badge]
    if (route.reward?.artifact) nextPlayer.artifacts = [...(player.artifacts || []), route.reward.artifact]
  }

  const savedPlayer = await savePlayer(nextPlayer)
  await saveSession({
    ...nextSession,
    completedStopIds: completedList,
    finished,
    finishedAt: finished ? new Date().toISOString() : null,
  })

  await saveAnalyticsEvent({
    type: 'stop_completed',
    userId: savedPlayer.id,
    routeId: route.id,
    stopId,
  })
  if (finished) {
    await saveAnalyticsEvent({
      type: 'route_finished',
      userId: savedPlayer.id,
      routeId: route.id,
      sessionId: nextSession.id,
    })
  }

  res.json({
    completedCount,
    totalStops,
    finished,
    reward: finished ? route.reward : stop.reward,
    profile: toPlayerProfile(savedPlayer),
  })
})

app.post('/media/upload', async (req, res) => {
  const { dataUrl, mimeType = 'image/png', user = 'anonymous', purpose = 'task' } = req.body || {}
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return res.status(400).json({ error: 'dataUrl is required' })
  }

  const match = dataUrl.match(/^data:(.+);base64,(.+)$/)
  if (!match) return res.status(400).json({ error: 'Invalid dataUrl format' })

  await mkdir(uploadsDir, { recursive: true })
  const ext = mimeType.includes('audio') ? 'webm' : mimeType.includes('jpeg') ? 'jpg' : 'png'
  const mediaId = `${Date.now()}-${nanoid(6)}`
  const fileName = `${mediaId}.${ext}`
  const target = path.join(uploadsDir, fileName)
  const buffer = Buffer.from(match[2], 'base64')
  await writeFile(target, buffer)

  await saveAnalyticsEvent({
    type: 'media_uploaded',
    userId: String(user),
    mediaId,
    purpose,
    mimeType,
    size: buffer.length,
  })

  res.status(201).json({
    mediaId,
    url: `/uploads/${fileName}`,
    mimeType,
    size: buffer.length,
  })
})

app.get('/analytics/summary', requireAdmin, async (req, res) => {
  const days = Number(req.query.days || 30)
  const events = await getAnalyticsEvents()
  res.json(summarizeAnalytics(events, days))
})

app.get('/admin/routes', requireAdmin, async (_req, res) => {
  const routesData = await getRoutesData()
  res.json(routesData)
})

app.post('/admin/routes', requireAdmin, async (req, res) => {
  const nextData = req.body
  if (!nextData || !Array.isArray(nextData.routes)) {
    return res.status(400).json({ error: 'routes array is required' })
  }

  const saved = await saveRoutesData(nextData)
  await saveAnalyticsEvent({ type: 'routes_updated', userId: 'admin' })
  res.json(saved)
})

const PORT = process.env.PORT || 4000
app.listen(PORT, async () => {
  await mkdir(uploadsDir, { recursive: true })
  console.log(`API running on http://localhost:${PORT}`)
  startTelegramBot()
})
