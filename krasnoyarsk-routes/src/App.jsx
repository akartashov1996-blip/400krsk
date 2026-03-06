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

const formatDuration = (minutes) => {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m} мин`
  if (!m) return `${h} ч`
  return `${h} ч ${m} мин`
}

function App() {
  const [routes, setRoutes] = useState([])
  const [selectedRoute, setSelectedRoute] = useState(null)
  const [activeStopId, setActiveStopId] = useState(null)
  const [completedStops, setCompletedStops] = useState({})
  const [activityFeed, setActivityFeed] = useState([])
  const [sessionId, setSessionId] = useState(null)
  const [telegramUser, setTelegramUser] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [activeView, setActiveView] = useState('stops')
  const [isBriefingAccepted, setIsBriefingAccepted] = useState(false)
  const [chapterCompleted, setChapterCompleted] = useState(false)
  const [chapterReward, setChapterReward] = useState(null)

    const posterCandidates = [
        '/images/   kvest - krasnoyarsk - v2.png'
    '/images/kvest-krasnoyarsk.jpg',
    '/images/kvest-krasnoyarsk.png',
    '/images/kvest-krasnoyarsk.jpeg',
    '/images/kvest-krasnoyarsk.webp',
  ]
  const [posterIndex, setPosterIndex] = useState(0)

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

    return () => {
      WebApp.MainButton.hide()
      WebApp.BackButton.hide()
      WebApp.MainButton.offClick()
      WebApp.BackButton.offClick()
    }
  }, [])

  useEffect(() => {
    const loadRoutes = async () => {
      try {
        const response = await fetch(`${API_URL}/routes`)
        if (!response.ok) throw new Error('routes')
        const data = await response.json()
        setRoutes(data.routes || [])
      } catch {
        setError('Не удалось загрузить маршруты. Проверьте сервер.')
      }
    }

    loadRoutes()
  }, [])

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
    return selectedRoute.stops.reduce((sum, stop) => (completedStops[stop.id] ? sum + stop.reward.xp : sum), 0)
  }, [completedStops, selectedRoute])

  const handleBackToRoutes = useCallback(() => {
    setSelectedRoute(null)
    setActiveStopId(null)
    setCompletedStops({})
    setActivityFeed([])
    setSessionId(null)
    setActiveView('stops')
    setChapterCompleted(false)
    setChapterReward(null)
    setError('')
  }, [])

  useEffect(() => {
    if (selectedRoute) {
      WebApp.BackButton.show()
      WebApp.BackButton.onClick(handleBackToRoutes)
    } else {
      WebApp.BackButton.offClick(handleBackToRoutes)
      WebApp.BackButton.hide()
    }

    return () => WebApp.BackButton.offClick(handleBackToRoutes)
  }, [handleBackToRoutes, selectedRoute])

  const completeStop = useCallback(
    async (stop) => {
      if (!sessionId || !selectedRoute || !stop || chapterCompleted) return

      setLoading(true)
      try {
        const response = await fetch(`${API_URL}/sessions/${sessionId}/checkin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stopId: stop.id }),
        })

        if (!response.ok) throw new Error('checkin')
        const data = await response.json()

        setCompletedStops((prev) => {
          if (prev[stop.id]) return prev
          const next = { ...prev, [stop.id]: true }
          const nextStop = selectedRoute.stops.find((item) => !next[item.id])
          setActiveStopId(nextStop ? nextStop.id : null)
          return next
        })

        setActivityFeed((prev) => {
          const time = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
          return [{ stopName: stop.name, reward: data.reward, timestamp: time }, ...prev]
        })

        if (data.finished) {
          setChapterCompleted(true)
          setChapterReward(data.reward)
        }
      } catch {
        setError('Не удалось подтвердить точку. Попробуйте еще раз.')
      } finally {
        setLoading(false)
      }
    },
    [chapterCompleted, selectedRoute, sessionId],
  )

  const createSession = async (routeId) => {
    const response = await fetch(`${API_URL}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ routeId, user: telegramUser ? telegramUser.id : 'webapp-guest' }),
    })
    if (!response.ok) throw new Error('session')
    const data = await response.json()
    setSessionId(data.sessionId)
  }

  const handleSelectRoute = async (route) => {
    if (route.isLocked) return

    setLoading(true)
    setError('')
    try {
      const response = await fetch(`${API_URL}/routes/${route.id}`)
      if (!response.ok) throw new Error('route')
      const fullRoute = await response.json()

      setSelectedRoute(fullRoute)
      setCompletedStops({})
      setActivityFeed([])
      setActiveStopId(fullRoute.stops[0]?.id || null)
      setActiveView('stops')
      setChapterCompleted(false)
      setChapterReward(null)

      await createSession(route.id)
    } catch {
      setError('Не удалось открыть маршрут. Проверьте API и попробуйте снова.')
    } finally {
      setLoading(false)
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
    if (task.type === 'final') return <p className="task-note">Тип: финал главы</p>
    return null
  }

  return (
    <div className={`app-shell ${!isBriefingAccepted ? 'intro-mode' : ''}`}>
      {isBriefingAccepted && (
        <header className="hero">
          <p className="eyebrow">Код Красноярска: 400 лет истории</p>
          <h1>Хроника города в формате игрового маршрута</h1>
          <p className="subtitle">В 2028 году Красноярску исполнится 400 лет. Пройди точки и восстанови хронику.</p>
          <div className="hero-meta">
            <span>Маршрутов в сезоне: 7+</span>
            <span>Стартовая эпоха: 1628</span>
            <span>Формат: квест по городу</span>
          </div>
          {telegramUser && <p className="user-pill">Исследователь: {telegramUser.first_name}</p>}
        </header>
      )}

      {error && <div className="error-banner">{error}</div>}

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
      ) : !selectedRoute ? (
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
                <span>{route.stopsCount || route.stops?.length || 0} точек</span>
              </div>
              <button className="primary" onClick={() => handleSelectRoute(route)} disabled={loading || route.isLocked}>
                {route.isLocked ? 'Откроется позже' : 'Открыть главу'}
              </button>
            </article>
          ))}
        </main>
      ) : chapterCompleted ? (
        <main className="finale-card">
          <p className="eyebrow">Глава 1 завершена</p>
          <h2>Первые фрагменты хроники восстановлены</h2>
          <p>Теперь мы знаем, как начинался Красноярск. Открывается следующая эпоха.</p>
          <div className="hero-meta">
            <span>Бейдж: {chapterReward?.badge || 'Первопроходец'}</span>
            <span>+{chapterReward?.xp || 100} XP</span>
            <span>+{chapterReward?.coins || 20} coins</span>
          </div>
          <p className="subtitle">Открывается эпоха: «Сибирский торговый центр».</p>
          <button className="ghost" onClick={handleBackToRoutes}>К выбору глав</button>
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
              <p>{completedCount}/{selectedRoute.stops.length} точек</p>
              <div className="progress-bar"><span style={{ width: `${progress}%` }} /></div>
              <p className="xp">Собрано XP: {earnedXp}</p>
            </div>
          </section>

          <section className="switcher">
            <button className={activeView === 'stops' ? 'is-active' : ''} onClick={() => setActiveView('stops')}>Точки</button>
            <button className={activeView === 'map' ? 'is-active' : ''} onClick={() => setActiveView('map')}>Карта</button>
          </section>

          {activeView === 'map' ? (
            <section className="map-wrapper">
              <MapContainer center={selectedRoute.stops[0]?.coordinates || [56.01, 92.87]} zoom={13} scrollWheelZoom={false} className="map">
                <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                <Polyline positions={selectedRoute.stops.map((s) => [s.coordinates.lat, s.coordinates.lng])} pathOptions={{ color: '#d95f32', weight: 4 }} />
                {selectedRoute.stops.map((stop) => (
                  <Marker key={stop.id} position={[stop.coordinates.lat, stop.coordinates.lng]} eventHandlers={{ click: () => setActiveStopId(stop.id) }}>
                    <Popup><strong>{stop.name}</strong></Popup>
                  </Marker>
                ))}
                {currentStop && <CircleMarker center={[currentStop.coordinates.lat, currentStop.coordinates.lng]} radius={16} pathOptions={{ color: '#1f7a5b', weight: 3 }} />}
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
                      <div><h3>{stop.name}</h3><p>{stop.story}</p></div>
                    </div>
                    <div className="task-box">
                      <p className="eyebrow">Задание</p>
                      <p>{stop.task.prompt}</p>
                      {renderTaskMeta(stop.task)}
                      <p className="reward">Награда: {stop.reward.xp} XP</p>
                      <button className="primary" disabled={loading || isDone} onClick={() => completeStop(stop)}>{isDone ? 'Точка пройдена' : 'Подтвердить'}</button>
                    </div>
                  </article>
                )
              })}
            </section>
          )}

          <section className="feed-card">
            <div className="feed-head"><p className="eyebrow">Лента активности</p><span>{activityFeed.length} событий</span></div>
            {activityFeed.length === 0 ? (
              <p className="empty">Пока пусто. Пройдите первую точку.</p>
            ) : (
              <ul>
                {activityFeed.map((item, index) => (
                  <li key={`${item.stopName}-${index}`}>
                    <div><strong>{item.stopName}</strong><p>{item.reward?.xp ? `+${item.reward.xp} XP` : 'Зачтено'}</p></div>
                    <span>{item.timestamp}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <button className="ghost" onClick={handleBackToRoutes} disabled={loading}>К выбору глав</button>
        </main>
      )}
    </div>
  )
}

export default App
