import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { daysBetween, fmtDay } from '../lib/util'

interface Entry { id?: string; day: string; body: string; mood: string | null; shared: boolean; user_id?: string }
const MOODS = ['😊', '🥰', '😆', '😌', '😴', '😵', '😢']

/** 日記：每天一篇，預設只有自己看得到；旅行結束後鎖住，但可一鍵匯出 */
export default function Diary() {
  const { tripId, date } = useParams()
  const nav = useNavigate()
  const { trip } = useTrip(tripId)
  const [me, setMe] = useState('')
  const [mine, setMine] = useState<Record<string, Entry>>({})
  const [others, setOthers] = useState<Entry[]>([])
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle')
  const timer = useRef<number>()
  const locked = trip?.status === 'ended'
  const days = trip ? daysBetween(trip.start_date, trip.end_date) : []
  const day = date || days[0]
  const cur: Entry = mine[day] ?? { day, body: '', mood: null, shared: false }

  useEffect(() => {
    ;(async () => {
      const { data: u } = await supabase.auth.getUser()
      setMe(u.user?.id ?? '')
      const { data } = await supabase.from('diary_entries').select('*').eq('trip_id', tripId)
      const m: Record<string, Entry> = {}
      const o: Entry[] = []
      for (const e of (data ?? []) as Entry[]) (e.user_id === u.user?.id ? (m[e.day] = e) : o.push(e))
      setMine(m); setOthers(o)
    })()
  }, [tripId])

  function change(patch: Partial<Entry>) {
    if (locked) return
    const next = { ...cur, ...patch }
    setMine((m) => ({ ...m, [day]: next }))
    setSaved('saving')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(async () => {
      await supabase.from('diary_entries').upsert(
        { trip_id: tripId, user_id: me, day, body: next.body, mood: next.mood, shared: next.shared, updated_at: new Date().toISOString() },
        { onConflict: 'trip_id,user_id,day' })
      setSaved('saved')
    }, 800)
  }

  function exportAll() {
    const text = [`${trip?.name ?? '旅行'} 日記`, '']
      .concat(days.filter((d) => mine[d]?.body).flatMap((d) => [`■ ${fmtDay(d)} ${mine[d].mood ?? ''}`, mine[d].body, '']))
      .join('\n')
    const file = new File([text], `${trip?.name ?? '旅行'}日記.txt`, { type: 'text/plain' })
    if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file] }).catch(() => {})
    else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click()
    }
  }

  const sharedToday = others.filter((e) => e.day === day && e.body)

  return (
    <div className="page">
      <header className="topbar">
        <Link to={`/trip/${tripId}/notes`} className="back">‹ 備忘錄</Link><h1>日記</h1>
        <button className="btn small push-right" onClick={exportAll}>匯出</button>
      </header>

      <div className="day-strip">
        {days.map((d, i) => (
          <button key={d} className={`chip ${d === day ? 'on' : ''}`} onClick={() => nav(`/trip/${tripId}/notes/diary/${d}`, { replace: true })}>
            Day {i + 1}{mine[d]?.body ? ' •' : ''}
          </button>
        ))}
      </div>

      <div className="card">
        <h3>{day && fmtDay(day)}</h3>
        {locked && <p className="muted small">旅行已結束，日記已鎖定，只能閱讀與匯出。</p>}
        <div className="moods">
          {MOODS.map((m) => <button key={m} className={cur.mood === m ? 'on' : ''} disabled={locked} onClick={() => change({ mood: cur.mood === m ? null : m })}>{m}</button>)}
        </div>
        <textarea className="diary-text" value={cur.body} readOnly={locked} onChange={(e) => change({ body: e.target.value })} placeholder="今天發生了什麼？" />
        <label className="toggle-row">
          <input type="checkbox" checked={cur.shared} disabled={locked} onChange={(e) => change({ shared: e.target.checked })} />
          <span>分享給同行成員看（預設不分享）</span>
        </label>
        <p className="muted small">{saved === 'saving' ? '儲存中…' : saved === 'saved' ? '已自動儲存' : '輸入後會自動儲存'}</p>
      </div>

      {sharedToday.map((e, i) => (
        <div key={i} className="card"><p className="muted small">同行成員分享的日記 {e.mood ?? ''}</p><div className="pre">{e.body}</div></div>
      ))}
    </div>
  )
}
