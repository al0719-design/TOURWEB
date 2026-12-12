import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { todayIso } from '../lib/util'

interface Section { id: string; kind: string; title: string; sort_order: number }

const ICON: Record<string, string> = { packing: '🧳', checklist: '☑️', ideas: '💡', diary: '📔', album: '🖼️', shopping: '🛍️', coupons: '🎫', custom: '📝' }
const DESC: Record<string, string> = {
  packing: '分類打包、去程回程分開勾', checklist: '出發前要辦的事', ideas: '臨時想到的點子、想去的店',
  diary: '每天一篇，預設只有自己看得到', album: '大家的照片集中存到 Google 雲端',
  shopping: '想買的東西，附照片、數量、備註', coupons: '優惠券截圖、折扣碼、期限', custom: '',
}

/** 備忘錄首頁：列出各區塊與完成進度 */
export default function Notes() {
  const { tripId } = useParams()
  const { trip } = useTrip(tripId)
  const [sections, setSections] = useState<Section[]>([])
  const [progress, setProgress] = useState<Record<string, [number, number]>>({})

  useEffect(() => {
    ;(async () => {
      const [{ data: s }, { data: items }] = await Promise.all([
        supabase.from('note_sections').select('*').eq('trip_id', tripId).eq('hidden', false).order('sort_order'),
        supabase.from('note_items').select('section_id, checked').eq('trip_id', tripId),
      ])
      setSections((s ?? []) as Section[])
      const p: Record<string, [number, number]> = {}
      for (const it of items ?? []) {
        const cur = p[it.section_id] ?? [0, 0]
        p[it.section_id] = [cur[0] + (it.checked ? 1 : 0), cur[1] + 1]
      }
      setProgress(p)
    })()
  }, [tripId])

  // 日記預設開今天；不在旅行期間就開第一天
  const diaryDay = trip && todayIso() >= trip.start_date && todayIso() <= trip.end_date ? todayIso() : trip?.start_date

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>備忘錄</h1></header>
      {sections.map((s) => {
        const to = s.kind === 'diary' ? `/trip/${tripId}/notes/diary/${diaryDay ?? ''}` : s.kind === 'album' ? `/trip/${tripId}/notes/album` : `/trip/${tripId}/notes/${s.id}`
        const pr = progress[s.id]
        const body = (
          <>
            <span className="ns-icon">{ICON[s.kind] ?? '📝'}</span>
            <span className="ns-main">
              <strong>{s.title}</strong>
              <span className="muted small">{DESC[s.kind]}</span>
            </span>
            {pr && ['packing', 'checklist', 'shopping', 'coupons'].includes(s.kind) && <span className="ns-count">{pr[0]}/{pr[1]}</span>}
            {pr && s.kind === 'ideas' && <span className="ns-count">{pr[1]}</span>}
          </>
        )
        return <Link key={s.id} to={to} className="card note-sec">{body}</Link>
      })}
    </div>
  )
}
