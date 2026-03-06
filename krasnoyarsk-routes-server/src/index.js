import express from 'express'
import cors from 'cors'
import { nanoid } from 'nanoid'
import routes from './game-routes.js'
import { startTelegramBot } from './telegram-bot.js'

const app = express()
app.use(cors())
app.use(express.json())

const sessions = new Map()

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

app.get('/routes', (_req, res) => {
  res.json({ routes: routes.map(({ stops, ...rest }) => ({ ...rest, stopsCount: stops.length })) })
})

app.get('/routes/:id', (req, res) => {
  const route = routes.find((r) => r.id === req.params.id)
  if (!route) {
    return res.status(404).json({ error: 'Route not found' })
  }
  res.json(route)
})

app.post('/sessions', (req, res) => {
  const { routeId, user } = req.body
  const route = routes.find((r) => r.id === routeId)
  if (!route) return res.status(404).json({ error: 'Route not found' })

  const id = nanoid(10)
  sessions.set(id, {
    id,
    routeId,
    user: user || 'anonymous',
    completedStopIds: [],
    startedAt: Date.now(),
  })

  res.status(201).json({ sessionId: id })
})

app.post('/sessions/:sessionId/checkin', (req, res) => {
  const session = sessions.get(req.params.sessionId)
  if (!session) return res.status(404).json({ error: 'Session not found' })

  const { stopId } = req.body
  const route = routes.find((r) => r.id === session.routeId)
  const stop = route?.stops.find((s) => s.id === stopId)
  if (!stop) return res.status(400).json({ error: 'Stop not found in route' })

  if (!session.completedStopIds.includes(stopId)) {
    session.completedStopIds.push(stopId)
  }

  const completedCount = session.completedStopIds.length
  const totalStops = route.stops.length
  const finished = completedCount >= totalStops

  res.json({
    completedCount,
    totalStops,
    finished,
    reward: finished ? route.reward : stop.reward,
  })
})

const PORT = process.env.PORT || 4000
app.listen(PORT, () => {
  console.log(`API running on http://localhost:${PORT}`)
  startTelegramBot({ routes })
})
