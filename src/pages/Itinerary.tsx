import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import type { ItineraryItem } from '../lib/types'
import { useTrip } from '../lib/useTrip'
import { daysBetween, fmtDay, hhmm, navUrl } from '../lib/util'
import Sheet from '../components/Sheet'

export const CATEGORIES: [string, string][] = [
  ['spot', '📍 景點'], ['food', '🍽 餐廳'], ['transport', '🚄 交通'],
  ['lodging', '🏨 住宿'], ['shopping', '🛍 購物'], ['other', '• 其他'],
]
const icon = (c: string) => (CATEGORIES.find(([k]) => k === c)?.[1] ?? '•').split(' ')[0]

type Draft = Partial<ItineraryItem> & { day: string; title: string }

/** 行程表：所有天數展開，可新增、編輯、刪除、上下移動排序 */
export default function Itinerary() {
  const { tripId, itemId } = useParams()
  const nav = useNavigate()
  const { trip, canEdit } = useTrip(tripId)
  const [items, setItems] = useState<ItineraryItem[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')

  async function load() {
    const { data } = await supabase.from('itinerary_items').select('*').eq('trip_id', tripId)
    setItems((data ?? []) as ItineraryItem[])
  }
  useEffect(() => {
    load()
    const ch = supabase.channel(`itin-${tripId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'itinerary_items', filter: `trip_id=eq.${tripId}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tripId])

  // 從主畫面長按進來：直接打開該項目
  useEffect(() => {
    if (itemId && items.length) {
      const it = items.find((i) => i.id === itemId)
      if (it) setDraft(it)
    }
  }, [itemId, items])

  if (!trip) return <div className="page"><p className="muted">載入中…</p></div>
  const days = daysBetween(trip.start_date, trip.end_date)
  const byDay = (d: string) =>
    items.filter((i) => i.day === d).sort((a, b) =>
      (a.start_time ?? '99').localeCompare(b.start_time ?? '99') || a.sort_order - b.sort_order)

  async function save() {
    if (!draft?.title.trim()) return setError('請填名稱')
    setError('')
    const row = {
      trip_id: tripId, day: draft.day, title: draft.title.trim(),
      start_time: draft.start_time || null, category: draft.category ?? 'spot',
      is_scheduled: !!draft.is_scheduled, place_name: draft.place_name || null,
      address: draft.address || null, note: draft.note || null,
      // 換了地點就清掉舊座標，地圖會重新定位
      ...(draft.id && (draft.place_name !== items.find((i) => i.id === draft.id)?.place_name
        || draft.address !== items.find((i) => i.id === draft.id)?.address) ? { lat: null, lng: null } : {}),
      sort_order: draft.sort_order ?? byDay(draft.day).length,
    }
    const { error } = draft.id
      ? await supabase.from('itinerary_items').update(row).eq('id', draft.id)
      : await supabase.from('itinerary_items').insert(row)
    if (error) return setError(error.message)
    close()
    load()
  }
  async function remove() {
    if (!draft?.id || !confirm(`刪除「${draft.title}」？`)) return
    await supabase.from('itinerary_items').delete().eq('id', draft.id)
    close()
    load()
  }
  function close() {
    setDraft(null)
    if (itemId) nav(`/trip/${tripId}/itinerary`, { replace: true })
  }
  /** 同一天內與上一項或下一項交換順序 */
  async function move(it: ItineraryItem, dir: -1 | 1) {
    const list = byDay(it.day)
    const j = list.findIndex((x) => x.id === it.id) + dir
    if (j < 0 || j >= list.length) return
    const reordered = [...list]
    ;[reordered[j - dir], reordered[j]] = [reordered[j], reordered[j - dir]]
    await Promise.all(reordered.map((x, n) => supabase.from('itinerary_items').update({ sort_order: n }).eq('id', x.id)))
    load()
  }

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>行程表</h1></header>

      {days.map((d, n) => (
        <section key={d} className="card day-card">
          <div className="day-card-head">
            <strong>Day {n + 1}・{fmtDay(d)}</strong>
            {canEdit && <button className="btn small" onClick={() => setDraft({ day: d, title: '', category: 'spot' })}>＋ 新增</button>}
          </div>
          {byDay(d).map((it) => (
            <div key={it.id} className={`itin-row ${it.done ? 'faded' : ''}`}>
              <span className="time">{hhmm(it.start_time)}</span>
              <button className="itin-main" onClick={() => setDraft(it)}>
                <span>{icon(it.category)} {it.title}{it.is_scheduled && <em> 已排定</em>}</span>
                {it.note && <small className="muted">{it.note}</small>}
              </button>
              {canEdit && !it.start_time && (
                <span className="order">
                  <button onClick={() => move(it, -1)} aria-label="上移">▲</button>
                  <button onClick={() => move(it, 1)} aria-label="下移">▼</button>
                </span>
              )}
            </div>
          ))}
          {byDay(d).length === 0 && <p className="muted small">還沒有行程</p>}
        </section>
      ))}

      {draft && (
        <Sheet title={draft.id ? (canEdit ? '編輯行程' : draft.title) : '新增行程'} onClose={close}>
          <fieldset disabled={!canEdit} className="plain">
            <label className="field"><span>名稱</span>
              <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="例如：太宰府天滿宮" /></label>
            <div className="row2">
              <label className="field"><span>日期</span>
                <select value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })}>
                  {days.map((d, n) => <option key={d} value={d}>Day {n + 1} {fmtDay(d)}</option>)}
                </select></label>
              <label className="field"><span>時間（可空）</span>
                <input type="time" value={hhmm(draft.start_time ?? null)} onChange={(e) => setDraft({ ...draft, start_time: e.target.value })} /></label>
            </div>
            <div className="chips">
              {CATEGORIES.map(([k, label]) => (
                <button key={k} type="button" className={`chip ${draft.category === k ? 'on' : ''}`}
                  onClick={() => setDraft({ ...draft, category: k })}>{label}</button>
              ))}
            </div>
            <label className="check"><input type="checkbox" checked={!!draft.is_scheduled}
              onChange={(e) => setDraft({ ...draft, is_scheduled: e.target.checked })} /> 已排定時間（訂位、車票），會顯示在主畫面日期下方</label>
            <label className="field"><span>地點名稱（導航用）</span>
              <input value={draft.place_name ?? ''} onChange={(e) => setDraft({ ...draft, place_name: e.target.value })} placeholder="例如：一蘭 天神西通り店" /></label>
            <label className="field"><span>地址（可空）</span>
              <input value={draft.address ?? ''} onChange={(e) => setDraft({ ...draft, address: e.target.value })} /></label>
            <label className="field"><span>備註</span>
              <textarea rows={3} value={draft.note ?? ''} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></label>
          </fieldset>
          {error && <p className="error">{error}</p>}
          {draft.id && <a className="btn big" href={navUrl(draft)} target="_blank" rel="noreferrer">開始導航</a>}
          {draft.id && canEdit && (
            <a className="btn big" target="_blank" rel="noreferrer"
               href={`https://claude.ai/new?q=${encodeURIComponent(`請用 TOURWEB 連接器調整「${trip.name}」${fmtDay(draft.day)} 的行程「${draft.title}」：`)}`}>
              在 Claude 調整
            </a>
          )}
          {canEdit && <button className="btn primary big" onClick={save}>儲存</button>}
          {canEdit && draft.id && <button className="btn ghost danger" onClick={remove}>刪除這項</button>}
        </Sheet>
      )}
    </div>
  )
}
