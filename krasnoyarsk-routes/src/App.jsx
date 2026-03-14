import { useCallback, useEffect, useMemo, useState } from 'react'
import WebApp from '@twa-dev/sdk'
import { CircleMarker, MapContainer, Marker, Popup, Polyline, TileLayer } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'

L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
})

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000'

const roleLabels = {
  researcher: 'Исследователь',
  archivist: 'Архивариус',
  'artifact-hunter': 'Охотник за артефактами',
  'gastro-scout': 'Гастро-скаут',
}

const posterCandidates = [
  '/images/kvest-krasnoyarsk-v2.png',
  '/images/kvest-krasnoyarsk.jpg',
  '/images/kvest-krasnoyarsk.png',
]

const formatDuration = (minutes) => {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m} мин`
  if (!m) return `${h} ч`
  return `${h} ч ${m} мин`
}

const buildCompletedMap = (completedStopIds = []) =>
  completedStopIds.reduce((acc, stopId) => {
    acc[stopId] = true
    return acc
  }, {})

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(file)
  })

function App() {
  const [season, setSeason] = useState(null)
  const [routes, setRoutes] = useState([])
  const [leaderboard, setLeaderboard] = useState([])
  const [playerProfile, setPlayerProfile] = useState(null)
  const [selectedRoute, setSelectedRoute] = useState(null)
  const [activeStopId, setActiveStopId] = useState(null)
  const [completedStops, setCompletedStops] = useState({})
  const [activityFeed, setActivityFeed] = useState([])
  const [sessionId, setSessionId] = useState(null)
  const [telegramUser, setTelegramUser] = useState(null)
  const [loading, setLoading] = useState(false)
  const [bootLoading, setBootLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeView, setActiveView] = useState('stops')
  const [isBriefingAccepted, setIsBriefingAccepted] = useState(false)
  const [chapterCompleted, setChapterCompleted] = useState(false)
  const [chapterReward, setChapterReward] = useState(null)
  const [posterIndex, setPosterIndex] = useState(0)
  const [taskInputs, setTaskInputs] = useState({})
  const [uploadingStopId, setUploadingStopId] = useState(null)

  const playerId = telegramUser ? String(telegramUser.id) : 'webapp-guest'
  const profileName = telegramUser?.username || telegramUser?.first_name || 'guest'

  const currentStop = useMemo(() => {
    if (!selectedRoute || !activeStopId) return null
    return selectedRoute.stops.find((stop) => stop.id === activeStopId) || null
  }, [activeStopId, selectedRoute])

  const completedCount = useMemo(() => Object.keys(completedStops).length, [completedStops])

  const progress = useMemo(() => {
    if (!selectedRoute || selectedRoute.stops.length === 0) return 0
    return Math.round((completedCount / selectedRoute.stops.length) * 100)
  }, [completedCount, selectedRoute])

  const earnedXp = useMemo(() => {
    if (!selectedRoute) return 0
    return selectedRoute.stops.reduce((sum, stop) => (completedStops[stop.id] ? sum + Number(stop.reward?.xp || 0) : sum), 0)
  }, [completedStops, selectedRoute])

  const nextUnlockedRoute = useMemo(() => {
    if (!chapterReward?.nextRouteId) return null
    return routes.find((route) => route.id === chapterReward.nextRouteId) || null
  }, [chapterReward, routes])

  useEffect(() => {
    WebApp.ready()
    WebApp.expand()

    const { user } = WebApp.initDataUnsafe || {}
    if (user) setTelegramUser(user)

    const root = document.documentElement
    const theme = WebApp.themeParams || {}
    root.style.setProperty('--tg-bg', theme.bg_color || '#f6efe5')
    root.style.setProperty('--tg-text', theme.text_color || '#1f2937')
    root.style.setProperty('--tg-hint', theme.hint_color || '#6b7280')
  }, [])

  const hydrateRouteState = useCallback((route, completedStopIds = []) => {
    const completedMap = buildCompletedMap(completedStopIds)
    const nextStop = route.stops.find((stop) => !completedMap[stop.id])
    setSelectedRoute(route)
    setCompletedStops(completedMap)
    setActiveStopId(nextStop ? nextStop.id : null)
    setActivityFeed([])
    setTaskInputs({})
    setActiveView('stops')
    setChapterCompleted(false)
    setChapterReward(null)
  }, [])

  const loadGameData = useCallback(async () => {
    const routesUrl = `${API_URL}/routes?user=${encodeURIComponent(playerId)}`
    const profileUrl = `${API_URL}/players/${encodeURIComponent(playerId)}?username=${encodeURIComponent(profileName)}`
    const leaderboardUrl = `${API_URL}/leaderboard`

    const [routesResponse, profileResponse, leaderboardResponse] = await Promise.all([
      fetch(routesUrl),
      fetch(profileUrl),
      fetch(leaderboardUrl),
    ])

    if (!routesResponse.ok || !profileResponse.ok) throw new Error('game-data')

    const routesData = await routesResponse.json()
    const profileData = await profileResponse.json()
    const leaderboardData = leaderboardResponse.ok ? await leaderboardResponse.json() : { leaderboard: [] }

    setSeason(routesData.season || null)
    setRoutes(routesData.routes || [])
    setPlayerProfile(profileData.profile || null)
    setLeaderboard(leaderboardData.leaderboard || [])

    return profileData.profile || null
  }, [playerId, profileName])

  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      setBootLoading(true)
      try {
        const profile = await loadGameData()
        if (cancelled) return

        if (profile?.activeRouteId && profile?.activeSessionId) {
          const response = await fetch(
            `${API_URL}/routes/${encodeURIComponent(profile.activeRouteId)}?user=${encodeURIComponent(playerId)}`,
          )
          if (response.ok) {
            const route = await response.json()
            hydrateRouteState(route, route.completedStopIds || [])
            setSessionId(profile.activeSessionId)
          }
        }
      } catch {
        if (!cancelled) {
          setError('Не удалось загрузить профиль и маршруты. Проверьте API.')
        }
      } finally {
        if (!cancelled) setBootLoading(false)
      }
    }

    boot()
    return () => {
      cancelled = true
    }
  }, [hydrateRouteState, loadGameData, playerId])

  const handleBackToRoutes = useCallback(() => {
    setSelectedRoute(null)
    setActiveStopId(null)
    setCompletedStops({})
    setActivityFeed([])
    setSessionId(null)
    setActiveView('stops')
    setTaskInputs({})
    setChapterCompleted(false)
    setChapterReward(null)
    setError('')
    loadGameData().catch(() => setError('Не удалось обновить список глав.'))
  }, [loadGameData])

  useEffect(() => {
    if (selectedRoute) {
      WebApp.BackButton.show()
      WebApp.BackButton.onClick(handleBackToRoutes)
    } else {
      WebApp.BackButton.hide()
      WebApp.BackButton.offClick(handleBackToRoutes)
    }

    return () => WebApp.BackButton.offClick(handleBackToRoutes)
  }, [handleBackToRoutes, selectedRoute])

  const setStopInput = (stopId, patch) => {
    setTaskInputs((prev) => ({
      ...prev,
      [stopId]: { ...(prev[stopId] || {}), ...patch },
    }))
  }

  const uploadMediaForStop = async (stop, file) => {
    if (!file) return
    setUploadingStopId(stop.id)
    try {
      const dataUrl = await fileToDataUrl(file)
      const mimeType = file.type || (stop.task.type === 'audio' ? 'audio/webm' : 'image/png')
      const response = await fetch(`${API_URL}/media/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataUrl,
          mimeType,
          purpose: stop.task.type,
          user: playerId,
        }),
      })
      if (!response.ok) throw new Error('upload')
      const uploaded = await response.json()
      setStopInput(stop.id, { mediaId: uploaded.mediaId, mediaUrl: uploaded.url })
    } catch {
      setError('Не удалось загрузить медиа. Попробуйте еще раз.')
    } finally {
      setUploadingStopId(null)
    }
  }

  const captureGeoForStop = (stopId) => {
    if (!navigator.geolocation) {
      setError('Геолокация не поддерживается этим устройством.')
      return
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setStopInput(stopId, {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        })
      },
      () => setError('Не удалось получить геолокацию. Разрешите доступ к местоположению.'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    )
  }

  const buildSubmission = (stop) => {
    const input = taskInputs[stop.id] || {}
    if (stop.task.type === 'quiz' || stop.task.type === 'question') return { answer: input.answer || '' }
    if (stop.task.type === 'qr') return { qrCode: input.qrCode || '' }
    if (stop.task.type === 'photo' || stop.task.type === 'audio') return { mediaId: input.mediaId || '' }
    if (stop.task.type === 'geo') return { lat: input.lat, lng: input.lng }
    return {}
  }

  const completeStop = async (stop) => {
    if (!sessionId || !selectedRoute || !stop || chapterCompleted) return

    setLoading(true)
    try {
      const response = await fetch(`${API_URL}/sessions/${sessionId}/checkin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stopId: stop.id,
          submission: buildSubmission(stop),
        }),
      })

      const payload = await response.json()
      if (!response.ok) {
        throw new Error(payload.error || 'Проверка не пройдена')
      }

      setPlayerProfile(payload.profile || null)
      setCompletedStops((prev) => {
        if (prev[stop.id]) return prev
        const next = { ...prev, [stop.id]: true }
        const nextStop = selectedRoute.stops.find((item) => !next[item.id])
        setActiveStopId(nextStop ? nextStop.id : null)
        return next
      })

      setActivityFeed((prev) => {
        const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
        return [{ stopName: stop.name, reward: payload.reward, timestamp: time }, ...prev]
      })

      setStopInput(stop.id, {})

      if (payload.finished) {
        setChapterCompleted(true)
        setChapterReward(payload.reward)
        await loadGameData()
      }
    } catch (err) {
      setError(err.message || 'Не удалось подтвердить точку.')
    } finally {
      setLoading(false)
    }
  }

  const createSession = async (routeId) => {
    const response = await fetch(`${API_URL}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        routeId,
        user: playerId,
        username: profileName,
      }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Не удалось создать сессию')
    return data
  }

  const handleSelectRoute = async (route) => {
    if (route.isLocked) return

    setLoading(true)
    setError('')
    try {
      const routeResponse = await fetch(`${API_URL}/routes/${route.id}?user=${encodeURIComponent(playerId)}`)
      const fullRoute = await routeResponse.json()
      if (!routeResponse.ok) throw new Error(fullRoute.error || 'Не удалось открыть главу')
      if (fullRoute.isLocked) throw new Error('Глава пока заблокирована.')

      const session = await createSession(route.id)
      setSessionId(session.sessionId)
      setPlayerProfile(session.profile || null)
      hydrateRouteState(fullRoute, session.completedStopIds || fullRoute.completedStopIds || [])
    } catch (err) {
      setError(err.message || 'Не удалось открыть главу.')
    } finally {
      setLoading(false)
    }
  }

  const setRole = async (role) => {
    try {
      const response = await fetch(`${API_URL}/players/${encodeURIComponent(playerId)}/role`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, username: profileName }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Не удалось выбрать роль')
      setPlayerProfile(data.profile)
    } catch (err) {
      setError(err.message || 'Не удалось выбрать роль')
    }
  }

  const renderTaskMeta = (task) => {
    if (!task) return null
    if (Array.isArray(task.options) && task.options.length > 0) {
      return (
        <ul className="options-list">
          {task.options.map((option) => (
            <li key={option}>{option}</li>
          ))}
        </ul>
      )
    }
    if (task.type === 'photo') return <p className="task-note">Тип: фото-квест</p>
    if (task.type === 'audio') return <p className="task-note">Тип: аудио-задание</p>
    if (task.type === 'geo') return <p className="task-note">Тип: геолокация</p>
    if (task.type === 'timed') return <p className="task-note">Тип: таймер (финальная проверка времени)</p>
    return null
  }

  const renderTaskInput = (stop) => {
    const input = taskInputs[stop.id] || {}
    const isUploading = uploadingStopId === stop.id
    if (stop.task.type === 'quiz' || stop.task.type === 'question') {
      return (
        <input
          className="task-input"
          placeholder="Введите ответ"
          value={input.answer || ''}
          onChange={(event) => setStopInput(stop.id, { answer: event.target.value })}
        />
      )
    }

    if (stop.task.type === 'qr') {
      return (
        <input
          className="task-input"
          placeholder="Введите QR-код"
          value={input.qrCode || ''}
          onChange={(event) => setStopInput(stop.id, { qrCode: event.target.value })}
        />
      )
    }

    if (stop.task.type === 'photo' || stop.task.type === 'audio') {
      return (
        <div className="task-upload">
          <input
            type="file"
            accept={stop.task.type === 'audio' ? 'audio/*' : 'image/*'}
            onChange={(event) => uploadMediaForStop(stop, event.target.files?.[0])}
          />
          <p className="task-note">{isUploading ? 'Загрузка...' : input.mediaId ? `Медиа загружено: ${input.mediaId}` : 'Медиа не загружено'}</p>
        </div>
      )
    }

    if (stop.task.type === 'geo') {
      return (
        <div className="task-geo">
          <button className="ghost small" onClick={() => captureGeoForStop(stop.id)} type="button">
            Получить геопозицию
          </button>
          <p className="task-note">
            {input.lat ? `Lat: ${input.lat.toFixed(5)}, Lng: ${input.lng.toFixed(5)}` : 'Геопозиция не получена'}
          </p>
        </div>
      )
    }

    return null
  }

  return (
    <div className={`app-shell ${!isBriefingAccepted ? 'intro-mode' : ''}`}>
      {isBriefingAccepted && (
        <header className="hero">
          <p className="eyebrow">{season?.title || 'Код Красноярска'}</p>
          <h1>Сюжетная хроника города в формате Telegram Mini App</h1>
          <p className="subtitle">Проходи главы, собирай артефакты, открывай эпохи Красноярска.</p>
          <div className="hero-meta">
            <span>Глав в сезоне: {routes.length || 0}</span>
            <span>XP: {playerProfile?.xp || 0}</span>
            <span>Coins: {playerProfile?.coins || 0}</span>
            <span>Артефакты: {playerProfile?.artifacts?.length || 0}</span>
          </div>
          {telegramUser && <p className="user-pill">Игрок: {telegramUser.first_name}</p>}
        </header>
      )}

      {error && <div className="error-banner">{error}</div>}
      {bootLoading && <div className="loading-banner">Загружаем профиль и сезон...</div>}

      {!isBriefingAccepted ? (
        <section className="poster-screen">
          <img
            className="poster-image"
            src={posterCandidates[posterIndex]}
            alt="Квест о Красноярске"
            onError={() => setPosterIndex((prev) => (prev < posterCandidates.length - 1 ? prev + 1 : prev))}
          />
          <div className="poster-overlay">
            <button className="poster-cta" onClick={() => setIsBriefingAccepted(true)}>
              Начать квест
            </button>
          </div>
        </section>
      ) : !playerProfile?.role ? (
        <main className="intro-card">
          <h2>Выбери роль в сезоне</h2>
          <p>Роль влияет на стиль заданий и будущие редкие события.</p>
          <div className="role-grid">
            {Object.entries(roleLabels).map(([role, label]) => (
              <button key={role} className="ghost" onClick={() => setRole(role)}>
                {label}
              </button>
            ))}
          </div>
        </main>
      ) : !selectedRoute ? (
        <>
          <main className="routes-grid">
            {routes.map((route) => (
              <article key={route.id} className={`route-card ${route.isLocked ? 'locked' : ''}`}>
                <div className="route-top">
                  <p className="route-level">Глава {route.chapter || '-'}</p>
                  <p className="route-km">{route.distanceKm} км</p>
                </div>
                <h2>{route.title}</h2>
                <p className="route-tagline">{route.era}</p>
                <p className="route-description">{route.description}</p>
                <div className="route-meta">
                  <span>{formatDuration(route.durationMinutes)}</span>
                  <span>
                    {route.progressCount || 0}/{route.stopsCount || 0} точек
                  </span>
                </div>
                <button className="primary" onClick={() => handleSelectRoute(route)} disabled={loading || route.isLocked}>
                  {route.isLocked
                    ? 'Заблокировано'
                    : route.isCompleted
                      ? 'Пройти снова'
                      : route.progressCount
                        ? 'Продолжить'
                        : 'Начать главу'}
                </button>
              </article>
            ))}
          </main>

          <section className="feed-card">
            <div className="feed-head">
              <p className="eyebrow">Лидерборд</p>
              <span>Топ игроков</span>
            </div>
            {leaderboard.length === 0 ? (
              <p className="empty">Пока нет данных.</p>
            ) : (
              <ul>
                {leaderboard.slice(0, 5).map((item) => (
                  <li key={item.userId}>
                    <div>
                      <strong>
                        #{item.rank} {item.username}
                      </strong>
                      <p>{roleLabels[item.role] || item.role}</p>
                    </div>
                    <span>{item.xp} XP</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : chapterCompleted ? (
        <main className="finale-card">
          <p className="eyebrow">Глава завершена</p>
          <h2>Фрагмент хроники найден</h2>
          <p>Прогресс сохранен в профиле. Ты можешь открыть следующую эпоху.</p>
          <div className="hero-meta">
            <span>Награда: +{chapterReward?.xp || 0} XP</span>
            <span>Общий XP: {playerProfile?.xp || 0}</span>
            <span>Артефакты: {playerProfile?.artifacts?.length || 0}</span>
          </div>
          <p className="subtitle">
            {nextUnlockedRoute ? `Новая доступная глава: ${nextUnlockedRoute.title}` : 'Следи за новыми событиями сезона.'}
          </p>
          <button className="ghost" onClick={handleBackToRoutes}>
            К выбору глав
          </button>
        </main>
      ) : (
        <main className="route-page">
          <section className="route-head-card">
            <div>
              <p className="eyebrow">Активная глава</p>
              <h2>{selectedRoute.title}</h2>
              <p>{selectedRoute.opening || selectedRoute.tagline}</p>
            </div>
            <div className="progress-wrap">
              <p>
                {completedCount}/{selectedRoute.stops.length} точек
              </p>
              <div className="progress-bar">
                <span style={{ width: `${progress}%` }} />
              </div>
              <p className="xp">XP в этой главе: {earnedXp}</p>
            </div>
          </section>

          <section className="switcher">
            <button className={activeView === 'stops' ? 'is-active' : ''} onClick={() => setActiveView('stops')}>
              Точки
            </button>
            <button className={activeView === 'map' ? 'is-active' : ''} onClick={() => setActiveView('map')}>
              Карта
            </button>
          </section>

          {activeView === 'map' ? (
            <section className="map-wrapper">
              <MapContainer
                center={selectedRoute.stops[0]?.coordinates || [56.01, 92.87]}
                zoom={13}
                scrollWheelZoom={false}
                className="map"
              >
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/">OpenStreetMap</a> contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <Polyline
                  positions={selectedRoute.stops.map((s) => [s.coordinates.lat, s.coordinates.lng])}
                  pathOptions={{ color: '#d95f32', weight: 4 }}
                />
                {selectedRoute.stops.map((stop) => (
                  <Marker
                    key={stop.id}
                    position={[stop.coordinates.lat, stop.coordinates.lng]}
                    eventHandlers={{ click: () => setActiveStopId(stop.id) }}
                  >
                    <Popup>
                      <strong>{stop.name}</strong>
                    </Popup>
                  </Marker>
                ))}
                {currentStop && (
                  <CircleMarker
                    center={[currentStop.coordinates.lat, currentStop.coordinates.lng]}
                    radius={16}
                    pathOptions={{ color: '#1f7a5b', weight: 3 }}
                  />
                )}
              </MapContainer>
            </section>
          ) : (
            <section className="stops-list">
              {selectedRoute.stops.map((stop) => {
                const isDone = Boolean(completedStops[stop.id])
                const isCurrent = stop.id === activeStopId
                return (
                  <article key={stop.id} className={`stop-card ${isDone ? 'done' : ''} ${isCurrent ? 'current' : ''}`}>
                    <div className="stop-head" onClick={() => setActiveStopId(stop.id)} role="button" tabIndex={0}>
                      <p className="stop-order">#{stop.order}</p>
                      <div>
                        <h3>{stop.name}</h3>
                        <p>{stop.story}</p>
                      </div>
                    </div>
                    <div className="task-box">
                      <p className="eyebrow">Задание</p>
                      <p>{stop.task.prompt}</p>
                      {renderTaskMeta(stop.task)}
                      {renderTaskInput(stop)}
                      <p className="reward">Награда: {stop.reward?.xp || 0} XP</p>
                      <button className="primary" disabled={loading || isDone} onClick={() => completeStop(stop)}>
                        {isDone ? 'Точка пройдена' : 'Подтвердить'}
                      </button>
                    </div>
                  </article>
                )
              })}
            </section>
          )}

          <section className="feed-card">
            <div className="feed-head">
              <p className="eyebrow">Лента активности</p>
              <span>{activityFeed.length} событий</span>
            </div>
            {activityFeed.length === 0 ? (
              <p className="empty">Пока пусто. Пройди первую точку.</p>
            ) : (
              <ul>
                {activityFeed.map((item, index) => (
                  <li key={`${item.stopName}-${index}`}>
                    <div>
                      <strong>{item.stopName}</strong>
                      <p>{item.reward?.xp ? `+${item.reward.xp} XP` : 'Зачтено'}</p>
                    </div>
                    <span>{item.timestamp}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <button className="ghost" onClick={handleBackToRoutes} disabled={loading}>
            К выбору глав
          </button>
        </main>
      )}
    </div>
  )
}

export default App
