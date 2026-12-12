import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { fmtDay, localDayOf } from '../lib/util'

interface Checkin { id: string; user_id: string; at: string; lat: number; lng: number; place: string | null; note: string | null }

/** 打卡：記下現在的位置、地點名稱與一句話；之後會顯示在地圖上 */
export default function CheckinPage() {
  const { tripId } = useParams()
  const { trip } = useTrip(tripId)
  const [me, setMe] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [list, setList] = useState<Checkin[]>([])
  const [pos, setPos] = useState<GeolocationPosition | null>(null)
  const [geoErr, setGeoErr] = useState('')
  const [place, setPlace] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function load() {
    const { data } = await supabase.from('checkins').select('*').eq('trip_id', tripId).order('at', { ascending: false })
    setList((data ?? []) as Checkin[])
  }
  useEffect(() => {
    ;(async () => {
      const { data: u } = await supabase.auth.getUser()
      setMe(u.user?.id ?? '')
      const { data: m } = await supabase.from('trip_members').select('user_id, display_name').eq('trip_id', tripId).eq('status', 'approved')
      setNames(Object.fromEntries((m ?? []).map((x) => [x.user_id, x.display_name])))
    })()
    load()
    locate()
  }, [tripId])

  function locate() {
    setGeoErr('')
    if (!navigator.geolocation) return setGeoErr('這支手機不支援定位')
    navigator.geolocation.getCurrentPosition(setPos, (e) => setGeoErr(
      e.code === 1 ? '沒有定位權限。請到手機設定 → 隱私 → 定位服務，允許這個 App（或 Safari）使用位置。' : '暫時抓不到位置，請到戶外或稍後再試。',
    ), { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 })
  }

  async function save() {
    if (!pos) return
    setBusy(true)
    const { error } = await supabase.from('checkins').insert({
      trip_id: tripId, user_id: me, lat: pos.coords.latitude, lng: pos.coords.longitude,
      place: place.trim() || null, note: note.trim() || null,
    })
    setBusy(false)
    if (error) return alert('打卡失敗：' + error.message)
    setPlace(''); setNote(''); load()
  }
  async function remove(c: Checkin) {
    if (!confirm('刪除這筆打卡？')) return
    await supabase.from('checkins').delete().eq('id', c.id)
    load()
  }

  const ended = trip?.status === 'ended'
  const byDay = list.reduce<Record<string, Checkin[]>>((acc, c) => ((acc[localDayOf(c.at)] ??= []).push(c), acc), {})

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>打卡</h1></header>

      {!ended && (
        <div className="card">
          {pos ? (
            <p className="small">📍 已取得位置（誤差約 {Math.round(pos.coords.accuracy)} 公尺）
              <a className="muted" href={`https://www.google.com/maps?q=${pos.coords.latitude},${pos.coords.longitude}`} target="_blank" rel="noreferrer"> 在地圖上看</a></p>
          ) : geoErr ? <p className="small warn-text">{geoErr}</p> : <p className="muted small">正在取得位置…</p>}
          <input className="note-input" value={place} onChange={(e) => setPlace(e.target.value)} placeholder="地點名稱（可空），例如：太宰府天滿宮" />
          <input className="note-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="說一句話（可空）" />
          {pos ? <button className="btn primary big" disabled={busy} onClick={save}>{busy ? '打卡中…' : '打卡'}</button>
            : <button className="btn big" onClick={locate}>重新取得位置</button>}
        </div>
      )}

      {Object.entries(byDay).map(([day, cs]) => (
        <div key={day} className="card">
          <h3>{fmtDay(day)}</h3>
          {cs.map((c) => (
            <div key={c.id} className="doc-row">
              <a className="doc-main" href={`https://www.google.com/maps?q=${c.lat},${c.lng}`} target="_blank" rel="noreferrer">
                <strong>{c.place ?? '（未命名地點）'}</strong>
                <span className="muted small">
                  {new Date(c.at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })} · {names[c.user_id] ?? '成員'}
                  {c.note ? ` · ${c.note}` : ''}
                </span>
              </a>
              {c.user_id === me && !ended && <button className="icon-btn" onClick={() => remove(c)} aria-label="刪除">✕</button>}
            </div>
          ))}
        </div>
      ))}
      {list.length === 0 && <p className="muted empty">還沒有打卡紀錄</p>}
    </div>
  )
}
