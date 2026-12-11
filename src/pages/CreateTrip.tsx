import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ensureSession, getDisplayName, supabase } from '../lib/supabase'
import type { Trip } from '../lib/types'

/** P2 創建專案：基本資料 → 匯入行程（Claude 或手動）→ PIN 碼 → 開始旅行 */
export default function CreateTrip() {
  const nav = useNavigate()
  const [name, setName] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [party, setParty] = useState(2)
  const [trip, setTrip] = useState<Trip | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function create() {
    if (!name || !start || !end) return setError('請填完專案名稱與日期')
    setBusy(true)
    setError('')
    try {
      await ensureSession()
      const { data, error } = await supabase.rpc('create_trip', {
        p_name: name, p_start: start, p_end: end, p_party: party, p_display_name: getDisplayName(),
      })
      if (error) throw error
      setTrip(data as Trip)
    } catch (e: any) {
      setError(e.message ?? String(e))
    } finally {
      setBusy(false)
    }
  }

  if (!trip) {
    return (
      <div className="page">
        <header className="topbar"><Link to="/" className="back">‹ 返回</Link><h1>創建旅遊專案</h1></header>
        <label className="field"><span>專案名稱</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：福岡跨年" /></label>
        <div className="row2">
          <label className="field"><span>出發</span><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="field"><span>回程</span><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
        <label className="field"><span>人數</span>
          <input type="number" min={1} value={party} onChange={(e) => setParty(+e.target.value)} /></label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary big" disabled={busy} onClick={create}>{busy ? '建立中…' : '下一步'}</button>
      </div>
    )
  }

  return (
    <div className="page">
      <header className="topbar"><h1>{trip.name}</h1></header>
      <div className="card">
        <h2>匯入行程</h2>
        <p className="muted">把行程計畫文件交給 Claude 解析，它會透過連接器直接寫入；不確定的地方會在對話中問你。</p>
        <a className="btn" target="_blank" rel="noreferrer"
          href={`https://claude.ai/new?q=${encodeURIComponent(`請用 TOURWEB 連接器，把我接下來上傳的行程文件匯入「${trip.name}」（${trip.start_date} 至 ${trip.end_date}）：每日行程、班機、飯店分別寫入，不確定的地方先問我。`)}`}>
          用 Claude 匯入行程</a>
        <p className="muted small">第一次使用前，先到「設定 → Claude 連接器」產生網址並加到 claude.ai。</p>
        <Link className="btn" to={`/trip/${trip.id}/itinerary`}>手動輸入</Link>
      </div>
      <div className="card pin">
        <span className="muted">專案 PIN 碼</span>
        <strong>{trip.pin}</strong>
        <button className="btn small" onClick={() => navigator.clipboard?.writeText(trip.pin)}>複製</button>
      </div>
      <button className="btn primary big" onClick={() => nav(`/trip/${trip.id}/setup`)}>開始旅行</button>
    </div>
  )
}
