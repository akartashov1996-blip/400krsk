import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const dataDir = path.resolve(__dirname, '../data')
const routesFile = path.join(dataDir, 'routes.json')

let cache = null

const normalizeRoutesData = (value) => ({
  season: value?.season && typeof value.season === 'object' ? value.season : { id: 'season-400', title: '400 лет Красноярска' },
  routes: Array.isArray(value?.routes) ? value.routes : [],
})

const ensureLoaded = async () => {
  if (cache) return cache

  await mkdir(dataDir, { recursive: true })
  const raw = await readFile(routesFile, 'utf8')
  cache = normalizeRoutesData(JSON.parse(raw))
  return cache
}

const getRoutesData = async () => {
  const data = await ensureLoaded()
  return structuredClone(data)
}

const saveRoutesData = async (nextData) => {
  const normalized = normalizeRoutesData(nextData)
  cache = structuredClone(normalized)
  await writeFile(routesFile, JSON.stringify(cache, null, 2), 'utf8')
  return structuredClone(cache)
}

const getRoutes = async () => {
  const data = await ensureLoaded()
  return structuredClone(data.routes)
}

const getRouteById = async (routeId) => {
  const routes = await getRoutes()
  return routes.find((route) => route.id === routeId) || null
}

export { getRouteById, getRoutes, getRoutesData, saveRoutesData }
