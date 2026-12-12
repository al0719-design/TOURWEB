import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { navUrl } from '../lib/util'
import Sheet from '../components/Sheet'

interface Cat { id: string; name: string; sort_order: number }
interface Guide {
  id: string; category_id: string | null; title: string; body: string | null; url: string | null
  tags: string[]; place_name: string | null; updated_at: string
}

/** 旅遊資料：美食整理、退稅新制、藥妝資訊等攻略；可在 Claude 用連接器存進來，也可手動新增 */
export default function Guides() {
  const { tripId, itemId } = useParams()
  const nav = useNavigate()
  const { canEdit } = useTrip(tripId)
  const [cats, setCats] = useState<Cat[]>([])
  const [list, setList] = useState<Guide[] | null>(null)
  const [cat, setCat] = useState<string>('all')
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState<(Partial<Guide> & { catName?: string }) | null>(null)

  async function load() {
    const [{ data: c }, { data: g }] = await Promise.all([
      supabase.from('guide_categories').select('*').eq('trip_id', tripId).order('sort_order').order('name'),
      supabase.from('guide_items').select('*').eq('trip_id', tripId).order('updated_at', { ascending: false }),
    ])
    setCats((c ?? []) as Cat[]); setList((g ?? []) as Guide[])
  }
  useEffect(() => { load() }, [tripId])

  const catName = (id: string | null) => cats.find((c) => c.id === id)?.name ?? '未分類'
  const shown = list?.filter((g) => (cat === 'all' || g.category_id === cat)
    && (!q || [g.title, g.body, g.place_name, ...g.tags].some((s) => s?.includes(q))))
  const detail = itemId ? list?.find((g) => g.id === itemId) : null

  async function save() {
    if (!edit?.title?.trim()) return alert('請填標題')
    let category_id = edit.category_id ?? null
    const name = edit.catName?.trim()
    if (name) {
      const found = cats.find((c) => c.name === name)
      if (found) category_id = found.id
      else {
        const { data } = await supabase.from('guide_categories').insert({ trip_id: tripId, name, sort_order: 99 }).select('id').single()
        category_id = data?.id ?? null
      }
    }
    const { data: u } = await supabase.auth.getUser()
    const row = {
      trip_id: tripId, category_id, title: edit.title.trim(), body: edit.body?.trim() || null, url: edit.url?.trim() || null,
      place_name: edit.place_name?.trim() || null, tags: edit.tags ?? [], updated_at: new Date().toISOString(),
    }
    const r = edit.id ? await supabase.from('guide_items').update(row).eq('id', edit.id)
      : await supabase.from('guide_items').insert({ ...row, created_by: u.user?.id })
    if (r.error) return alert('儲存失敗：' + r.error.message)
    setEdit(null); load()
  }
  async function remove() {
    if (!edit?.id || !confirm('刪除這則資料？')) return
    await supabase.from('guide_items').delete().eq('id', edit.id)
    setEdit(null); nav(`/trip/${tripId}/guides`, { replace: true }); load()
  }

  if (itemId) {
    return (
      <div className="page">
        <header className="topbar">
          <Link to={`/trip/${tripId}/guides`} className="back">‹ 旅遊資料</Link><h1>{detail?.title ?? ''}</h1>
          {canEdit && detail && <button className="btn small push-right" onClick={() => setEdit({ ...detail, catName: catName(detail.category_id) })}>編輯</button>}
        </header>
        {detail && (
          <div className="card">
            <p className="muted small">{catName(detail.category_id)}{detail.tags.length ? ' · ' + detail.tags.join('、') : ''}</p>
            {detail.body && <div className="pre">{detail.body}</div>}
            {detail.place_name && <a className="btn" href={navUrl({ place_name: detail.place_name })} target="_blank" rel="noreferrer">📍 導航到 {detail.place_name}</a>}
            {detail.url && <a className="btn" href={detail.url} target="_blank" rel="noreferrer">🔗 開啟原始連結</a>}
          </div>
        )}
        {edit && editor()}
      </div>
    )
  }

  function editor() {
    return (
      <Sheet title={edit!.id ? '編輯資料' : '新增資料'} onClose={() => setEdit(null)}>
        <label className="field"><span>分類（可選現有或打新的）</span><input list="guide-cats" value={edit!.catName ?? ''} onChange={(e) => setEdit({ ...edit!, catName: e.target.value })} placeholder="例如：美食、退稅、藥妝" /></label>
        <datalist id="guide-cats">{cats.map((c) => <option key={c.id} value={c.name} />)}</datalist>
        <label className="field"><span>標題</span><input value={edit!.title ?? ''} onChange={(e) => setEdit({ ...edit!, title: e.target.value })} /></label>
        <label className="field"><span>內容</span><textarea className="note-input" rows={8} value={edit!.body ?? ''} onChange={(e) => setEdit({ ...edit!, body: e.target.value })} /></label>
        <label className="field"><span>地點（可空，用來導航）</span><input value={edit!.place_name ?? ''} onChange={(e) => setEdit({ ...edit!, place_name: e.target.value })} /></label>
        <label className="field"><span>連結（可空）</span><input value={edit!.url ?? ''} onChange={(e) => setEdit({ ...edit!, url: e.target.value })} inputMode="url" /></label>
        <label className="field"><span>標籤（用逗號分開）</span><input value={(edit!.tags ?? []).join('、')} onChange={(e) => setEdit({ ...edit!, tags: e.target.value.split(/[,，、]/).map((s) => s.trim()).filter(Boolean) })} /></label>
        <button className="btn primary big" onClick={save}>儲存</button>
        {edit!.id && <button className="btn ghost danger" onClick={remove}>刪除</button>}
      </Sheet>
    )
  }

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>旅遊資料</h1></header>
      <input className="note-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋標題、內容、地點、標籤" />
      <div className="chips">
        <button className={`chip ${cat === 'all' ? 'on' : ''}`} onClick={() => setCat('all')}>全部</button>
        {cats.map((c) => <button key={c.id} className={`chip ${cat === c.id ? 'on' : ''}`} onClick={() => setCat(c.id)}>{c.name}</button>)}
      </div>
      {canEdit && <button className="btn primary big" onClick={() => setEdit({ catName: cats.find((c) => c.id === cat)?.name ?? '' })}>＋ 新增資料</button>}
      {list?.length === 0 && (
        <p className="muted empty">還沒有資料。在 Claude 跟它說「把這些美食整理存到 TOURWEB 的旅遊資料」，它就會分類存進來；也可以手動新增。</p>
      )}
      {shown?.map((g) => (
        <Link key={g.id} to={`/trip/${tripId}/guides/${g.id}`} className="card guide-card">
          <span className="muted small">{catName(g.category_id)}</span>
          <strong>{g.title}</strong>
          {g.body && <span className="guide-snip">{g.body}</span>}
        </Link>
      ))}
      {edit && editor()}
    </div>
  )
}
