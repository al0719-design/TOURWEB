import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import './styles.css'
import Entry from './pages/Entry'
import CreateTrip from './pages/CreateTrip'
import JoinTrip from './pages/JoinTrip'
import Waiting from './pages/Waiting'
import Setup from './pages/Setup'
import Home from './pages/Home'
import ComingSoon from './pages/ComingSoon'
import Itinerary from './pages/Itinerary'
import Settings from './pages/Settings'
import Inbox from './pages/Inbox'
import Expenses from './pages/Expenses'
import Translate from './pages/Translate'
import MenuResult from './pages/MenuResult'
import { applyFontSize } from './lib/fontSize'
import { registerSW } from 'virtual:pwa-register'

// 有新版就自動更新並重新載入；每次回到 App 時檢查一次
const updateSW = registerSW({ immediate: true })
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') navigator.serviceWorker?.getRegistration().then((r) => r?.update())
})
void updateSW

applyFontSize()

/** 沒網路時在畫面上方提示：顯示的是最後一次讀到的內容 */
function OfflineBar() {
  const [off, setOff] = React.useState(!navigator.onLine)
  React.useEffect(() => {
    const on = () => setOff(false), offl = () => setOff(true)
    addEventListener('online', on); addEventListener('offline', offl)
    return () => { removeEventListener('online', on); removeEventListener('offline', offl) }
  }, [])
  return off ? <div className="offline-bar">目前離線，顯示的是最後一次載入的內容；修改會失敗</div> : null
}
import Flights from './pages/Flights'
import Phrases from './pages/Phrases'
import Notes from './pages/Notes'
import NoteSection from './pages/NoteSection'
import Diary from './pages/Diary'
import Docs from './pages/Docs'
import Guides from './pages/Guides'
import Checkin from './pages/Checkin'
import Emergency from './pages/Emergency'
import Album from './pages/Album'
import Privacy from './pages/Privacy'
import MapPage from './pages/MapPage'
import Ask from './pages/Ask'
import TrackRecorder from './components/TrackRecorder'
import Templates from './pages/Templates'
import ExportData from './pages/ExportData'

// 尚未完成的頁面先用「建置中」頁面佔位，路徑與規格文件一致
const pending: [string, string][] = [

]

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <div className="safe-top" />
      <OfflineBar />
      <TrackRecorder />
      <Routes>
        <Route path="/" element={<Entry />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/create" element={<CreateTrip />} />
        <Route path="/join" element={<JoinTrip />} />
        <Route path="/join/waiting" element={<Waiting />} />
        <Route path="/trip/:tripId" element={<Home />} />
        <Route path="/trip/:tripId/setup" element={<Setup />} />
        <Route path="/trip/:tripId/flights" element={<Flights />} />
        <Route path="/trip/:tripId/itinerary" element={<Itinerary />} />
        <Route path="/trip/:tripId/expenses" element={<Expenses />} />
        <Route path="/trip/:tripId/expenses/new" element={<Expenses openNew />} />
        <Route path="/trip/:tripId/translate" element={<Translate />} />
        <Route path="/trip/:tripId/menu" element={<Translate />} />
        <Route path="/trip/:tripId/voice" element={<Translate />} />
        <Route path="/trip/:tripId/menu/:scanId" element={<MenuResult />} />
        <Route path="/trip/:tripId/settings" element={<Settings />} />
        <Route path="/trip/:tripId/settings/inbox" element={<Inbox />} />
        <Route path="/trip/:tripId/settings/templates" element={<Templates />} />
        <Route path="/trip/:tripId/settings/export" element={<ExportData />} />
        <Route path="/trip/:tripId/itinerary/:itemId" element={<Itinerary />} />
        <Route path="/trip/:tripId/phrases" element={<Phrases />} />
        <Route path="/trip/:tripId/docs" element={<Docs />} />
        <Route path="/trip/:tripId/guides" element={<Guides />} />
        <Route path="/trip/:tripId/guides/:itemId" element={<Guides />} />
        <Route path="/trip/:tripId/checkin" element={<Checkin />} />
        <Route path="/trip/:tripId/map" element={<MapPage />} />
        <Route path="/trip/:tripId/ai" element={<Ask />} />
        <Route path="/trip/:tripId/emergency" element={<Emergency />} />
        <Route path="/trip/:tripId/notes" element={<Notes />} />
        <Route path="/trip/:tripId/notes/diary/:date?" element={<Diary />} />
        <Route path="/trip/:tripId/notes/album" element={<Album />} />
        <Route path="/trip/:tripId/notes/:sectionId" element={<NoteSection />} />
        {pending.map(([p, title]) => (
          <Route key={p} path={`/trip/:tripId/${p}`} element={<ComingSoon title={title} />} />
        ))}
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
)
