import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ensureSession, supabase } from '../lib/supabase'
import type { ItineraryItem, Trip, TripTask } from '../lib/types'
import { daysBetween, fmtDay, hhmm, localDayOf, navUrl, todayIso } from '../lib/util'
import SwipeRow from '../components/SwipeRow'

const PRE = 'pre' // 「出發前」頁

const TILES: [string, string, string][] = [
  ['flights', '✈️', '機票飯店'], ['itinerary', '🗓', '行程表'], ['map', '🗺', '地圖'],
  ['expenses', '$', '記帳'], ['translate', '文', '翻譯'], ['guides', '📚', '旅遊資料'],
  ['docs', '🎫', '票券'], ['phrases', '💬', '常用語句'], ['notes', '📝', '備忘錄'],
]

export default function Home() {
  const { tripId } = useParams()
  const nav = useNavigate()
  const [trip, setTrip] = useState<Trip | null>(null)
  const [items, setItems] = useState<ItineraryItem[]>([])
  const [tasks, setTasks] = useState<TripTask[]>([])
  const [unread, setUnread] = useState(0)
  const [page, setPage] = useState<string | null>(null)
  const [openTask, setOpenTask] = useState<string | null>(null)
  const [loadError, setLoadError] = useState('')

  async function load() {
    try { await ensureSession() } catch (e: any) { return setLoadError(e.message ?? String(e)) }
    const [{ data: t, error: te }, { data: it }, { data: tk }, { count }] = await Promise.all([
      supabase.from('trips').select('*').eq('id', tripId).single(),
      supabase.from('itinerary_items').select('*').eq('trip_id', tripId),
      supabase.from('trip_tasks').select('*').eq('trip_id', tripId),
      supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('read', false),
    ])
    if (te || !t) {
      setLoadError(te?.code === 'PGRST116'
        ? '這支手機目前的身分不是這趟旅行的成員。iPhone 從主畫面圖示開啟時，和 Safari 是分開的身分，請在同一個地方建立或加入旅行。'
        : te?.message ?? '找不到這趟旅行')
      return
    }
    setLoadError('')
    setTrip(t as Trip)
    setItems((it ?? []) as ItineraryItem[])
    setTasks((tk ?? []) as TripTask[])
    setUnread(count ?? 0)
  }

  useEffect(() => {
    load()
    // 任何人改了行程，畫面即時更新
    const ch = supabase
      .channel(`home-${tripId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'itinerary_items', filter: `trip_id=eq.${tripId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_tasks', filter: `trip_id=eq.${tripId}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tripId])

  const pages = useMemo(() => (trip ? [PRE, ...daysBetween(trip.start_date, trip.end_date)] : []), [trip])

  // 預設停留頁：旅行期間停在今天；規劃中停在「出發前」
  useEffect(() => {
    if (!trip || page) return
    const today = todayIso()
    setPage(pages.includes(today) ? today : PRE)
  }, [trip, pages, page])

  if (loadError) return (
    <div className="page">
      <div className="card"><h2>打不開這趟旅行</h2><p>{loadError}</p>
        <Link to="/?list=1" className="btn">回到旅行列表</Link></div>
    </div>
  )
  if (!trip || !page) return <div className="page"><p className="muted">載入中…</p></div>

  const ended = trip.status === 'ended'
  const idx = pages.indexOf(page)
  const dayNo = idx // pages[0] 是出發前，所以 Day 編號剛好等於索引

  // 當天行程：未完成依時間與排序，已結束的移到最下方
  const dayItems = items
    .filter((i) => i.day === page)
    .sort((a, b) =>
      Number(a.done) - Number(b.done) ||
      (a.start_time ?? '99').localeCompare(b.start_time ?? '99') ||
      a.sort_order - b.sort_order)
  const dayTasks = tasks
    .filter((t) => (page === PRE ? !t.due_at || localDayOf(t.due_at) < trip.start_date : !!t.due_at && localDayOf(t.due_at) === page))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.due_at ?? '').localeCompare(b.due_at ?? ''))
  const scheduled = dayItems.filter((i) => i.is_scheduled && !i.done)

  async function toggleItem(i: ItineraryItem) {
    if (ended) return
    setItems((xs) => xs.map((x) => (x.id === i.id ? { ...x, done: !x.done } : x)))
    await supabase.from('itinerary_items')
      .update({ done: !i.done, done_at: i.done ? null : new Date().toISOString() }).eq('id', i.id)
  }
  async function toggleTask(t: TripTask) {
    if (ended) return
    setTasks((xs) => xs.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))
    await supabase.from('trip_tasks')
      .update({ done: !t.done, done_at: t.done ? null : new Date().toISOString() }).eq('id', t.id)
  }

  const daysLeft = Math.ceil((new Date(trip.start_date + 'T00:00:00').getTime() - Date.now()) / 86400000)

  return (
    <div className="page home">
      {ended && <div className="banner">已結束・唯讀</div>}

      <section className="day-block">
        <div className="day-head">
          <button className="arrow" disabled={idx === 0} onClick={() => setPage(pages[idx - 1])}>◀</button>
          <div className="day-center">
            <div className="day-title">
              {page === PRE ? <strong>出發前</strong> : <><strong>{fmtDay(page)}</strong> <span className="muted">Day {dayNo}</span></>}
            </div>
            {/* 已排定事項放在日期下方（字體放大時才不會把 ▶ 擠出畫面） */}
            <div className="day-scheduled">
              {page === PRE
                ? daysLeft > 0 && <span>倒數 {daysLeft} 天</span>
                : scheduled.slice(0, 3).map((s) => <span key={s.id}>⏰ {hhmm(s.start_time)} {s.title}</span>)}
              {page !== PRE && scheduled.length > 3 && <span>+{scheduled.length - 3} 項</span>}
            </div>
          </div>
          <button className="arrow" disabled={idx === pages.length - 1} onClick={() => setPage(pages[idx + 1])}>▶</button>
        </div>

        <div className="day-list">
          {dayTasks.map((t) => (
            <div key={t.id}>
              <SwipeRow done={t.done} onToggle={() => toggleTask(t)}
                onTap={() => (t.url ? window.open(t.url, '_blank') : setOpenTask(openTask === t.id ? null : t.id))}>
                <span className="task-icon">📋</span>
                <span className="item-title">{t.title}</span>
                <span className="go">{t.url ? '↗' : openTask === t.id ? '▴' : '▾'}</span>
              </SwipeRow>
              {openTask === t.id && t.kind === 'tax_refund' && <TaxRefundSteps />}
              {openTask === t.id && t.kind !== 'tax_refund' && <p className="task-detail pre">{t.note || '（沒有說明）'}</p>}
            </div>
          ))}
          {dayItems.map((i) => (
            <SwipeRow key={i.id} done={i.done} onToggle={() => toggleItem(i)}
              onTap={() => window.open(navUrl(i), '_blank')}
              onLongPress={() => nav(`/trip/${tripId}/itinerary/${i.id}`)}>
              <span className="time">{hhmm(i.start_time)}</span>
              <span className="item-title">{i.title}{i.is_scheduled && <em> 已排定</em>}</span>
              <span className="go">→</span>
            </SwipeRow>
          ))}
          {dayTasks.length + dayItems.length === 0 && <p className="muted empty">這天還沒有行程</p>}
        </div>
      </section>

      <div className="bars">
        <Link to={`/trip/${tripId}/settings`} className="bar">⚙ 設定 {unread > 0 && <span className="badge">✉ {unread}</span>}</Link>
        <Link to={`/trip/${tripId}/ai`} className="bar">✦ AI 問問題</Link>
      </div>

      <nav className="tiles">
        {TILES.map(([path, icon, label]) => (
          <Link key={path} to={`/trip/${tripId}/${path}`} className="tile">
            <span className="tile-icon">{icon}</span>{label}
          </Link>
        ))}
      </nav>

      {!ended && (
        <div className="quick">
          <Link to={`/trip/${tripId}/translate?camera=1`}>📷 拍菜單</Link>
          <Link to={`/trip/${tripId}/expenses/new`}>$ 記一筆</Link>
          <Link to={`/trip/${tripId}/checkin`}>📍 打卡</Link>
        </div>
      )}
    </div>
  )
}

/** 退稅新制（2026/11/1 起）機場步驟 */
function TaxRefundSteps() {
  return (
    <ol className="task-detail">
      <li>到機場後先別託運，帶護照和免稅商品到出發大廳的海關 KIOSK。</li>
      <li>掃描購物時使用的護照。綠燈：完成，可以去託運；紅燈：到海關檢查區給職員看商品。</li>
      <li>同一張收據的免稅商品要全部帶著，少一件整張收據都無法確認。</li>
      <li>行李一旦託運、或已通過出境審查，就無法再辦理確認。</li>
      <li>退款由購物商店或退稅業者之後處理，方式依購買時登記的為準。</li>
    </ol>
  )
}
