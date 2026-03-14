import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const dataDir = path.resolve(__dirname, '../data')
const stateFile = path.join(dataDir, 'state.json')

const initialState = {
  players: {},
  sessions: {},
  analytics: {
    events: [],
  },
}

let state = structuredClone(initialState)
let loadPromise
let writeQueue = Promise.resolve()

const clone = (value) => structuredClone(value)

const normalizeState = (value) => ({
  players: value?.players && typeof value.players === 'object' ? value.players : {},
  sessions: value?.sessions && typeof value.sessions === 'object' ? value.sessions : {},
  analytics: {
    events: Array.isArray(value?.analytics?.events) ? value.analytics.events : [],
  },
})

const createPlayerRecord = (userId, username = 'guest') => {
  const now = new Date().toISOString()

  return {
    id: String(userId),
    username: username || 'guest',
    xp: 0,
    coins: 0,
    badges: [],
    role: null,
    artifacts: [],
    finishedRoutes: [],
    routeProgress: {},
    activeRouteId: null,
    activeSessionId: null,
    createdAt: now,
    updatedAt: now,
  }
}

const persistState = async () => {
  const snapshot = JSON.stringify(state, null, 2)
  writeQueue = writeQueue.then(() => writeFile(stateFile, snapshot, 'utf8'))
  await writeQueue
}

const ensureLoaded = async () => {
  if (!loadPromise) {
    loadPromise = (async () => {
      await mkdir(dataDir, { recursive: true })

      try {
        const raw = await readFile(stateFile, 'utf8')
        state = normalizeState(JSON.parse(raw))
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        state = structuredClone(initialState)
        await persistState()
      }
    })()
  }

  await loadPromise
}

const getState = async () => {
  await ensureLoaded()
  return clone(state)
}

const mutateState = async (mutator) => {
  await ensureLoaded()
  await mutator(state)
  await persistState()
  return clone(state)
}

const getPlayer = async (userId) => {
  await ensureLoaded()
  const player = state.players[String(userId)]
  return player ? clone(player) : null
}

const getOrCreatePlayer = async (userId, username = 'guest') => {
  await ensureLoaded()

  const key = String(userId)
  if (!state.players[key]) {
    state.players[key] = createPlayerRecord(key, username)
    await persistState()
  } else if (username && state.players[key].username !== username) {
    state.players[key].username = username
    state.players[key].updatedAt = new Date().toISOString()
    await persistState()
  }

  return clone(state.players[key])
}

const savePlayer = async (player) => {
  await ensureLoaded()
  const nextPlayer = {
    ...player,
    id: String(player.id),
    updatedAt: new Date().toISOString(),
  }

  state.players[nextPlayer.id] = nextPlayer
  await persistState()
  return clone(nextPlayer)
}

const getSession = async (sessionId) => {
  await ensureLoaded()
  const session = state.sessions[String(sessionId)]
  return session ? clone(session) : null
}

const saveSession = async (session) => {
  await ensureLoaded()
  const nextSession = {
    ...session,
    id: String(session.id),
    updatedAt: new Date().toISOString(),
  }

  state.sessions[nextSession.id] = nextSession
  await persistState()
  return clone(nextSession)
}

const saveAnalyticsEvent = async (event) => {
  await ensureLoaded()
  const nextEvent = {
    ...event,
    id: event.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: event.at || new Date().toISOString(),
  }

  state.analytics.events.push(nextEvent)
  if (state.analytics.events.length > 20000) {
    state.analytics.events.splice(0, state.analytics.events.length - 20000)
  }

  await persistState()
  return clone(nextEvent)
}

const getAnalyticsEvents = async () => {
  await ensureLoaded()
  return clone(state.analytics.events)
}

export {
  getAnalyticsEvents,
  getOrCreatePlayer,
  getPlayer,
  getSession,
  getState,
  mutateState,
  saveAnalyticsEvent,
  savePlayer,
  saveSession,
}
