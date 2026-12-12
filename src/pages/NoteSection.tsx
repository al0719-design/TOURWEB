import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import Sheet from '../components/Sheet'
import ShopCoupons from './ShopCoupons'

interface Item {
  id: string; body: string; category: string | null; leg: string | null; checked: boolean
  qty: number | null; sort_order: number; created_by: string | null
}

const PACK_CATS = ['證件錢包', '衣物', '盥洗保養', '電子產品', '藥品', '其他']
const PACK_DEFAULTS: [string, string][] = [
  ['證件錢包', '護照'], ['證件錢包', '日圓現金'], ['證件錢包', '信用卡'], ['證件錢包', '西瓜卡／ICOCA'],
  ['衣物', '保暖外套'], ['衣物', '換洗衣物'], ['衣物', '泡湯後的替換衣物'],
  ['盥洗保養', '牙刷牙膏'], ['盥洗保養', '保養品'],
  ['電子產品', '手機充電線'], ['電子產品', '行動電源（放隨身行李）'], ['電子產品', '網卡／eSIM'],
  ['藥品', '常備藥'],
]
const CHECK_DEFAULTS = ['確認護照效期', '購買旅遊平安險', '換日圓', '開通網卡／eSIM', '通知銀行海外刷卡']

/** 行李整理／CHECK LIST／想法記錄 */
export default function NoteSection() {
  const { tripId, sectionId } = useParams()
  const { canEdit } = useTrip(tripId)
  const [kind, setKind] = useState('')
  const [title, setTitle] = useState('')
  const [items, setItems] = useState<Item[] | null>(null)
  const [leg, setLeg] = useState<'outbound' | 'return'>('outbound')
  const [draft, setDraft] = useState('')
  const [cat, setCat] = useState(PACK_CATS[0])
  const [edit, setEdit] = useState<Item | null>(null)

  async function load() {
    const [{ data: s }, { data }] = await Promise.all([
      supabase.from('note_sections').select('kind, title').eq('id', sectionId).single(),
      supabase.from('note_items').select('*').eq('section_id', sectionId).order('sort_order').order('id'),
    ])
    setKind(s?.kind ?? ''); setTitle(s?.title ?? '')
    setItems((data ?? []) as Item[])
  }
  useEffect(() => { load() }, [sectionId])

  // 第一次打開且是空的：放入預設清單
  useEffect(() => {
    if (!canEdit || !items || items.length > 0) return
    let rows: object[] = []
    if (kind === 'packing') rows = PACK_DEFAULTS.map(([category, body], i) => ({ trip_id: tripId, section_id: sectionId, category, body, sort_order: i }))
    if (kind === 'checklist') rows = CHECK_DEFAULTS.map((body, i) => ({ trip_id: tripId, section_id: sectionId, body, sort_order: i }))
    if (rows.length) supabase.from('note_items').insert(rows).then(() => load())
  }, [canEdit, items, kind])

  async function add() {
    const body = draft.trim()
    if (!body) return
    const { data: u } = await supabase.auth.getUser()
    await supabase.from('note_items').insert({
      trip_id: tripId, section_id: sectionId, body, created_by: u.user?.id,
      category: kind === 'packing' ? cat : null,
      sort_order: kind === 'ideas' ? -Date.now() / 1000 | 0 : (items?.length ?? 0) + 1,
    })
    setDraft(''); load()
  }

  // 行李：去程、回程分開勾。去程勾選存在 checked，回程存在 leg = 'return-checked'
  const isChecked = (it: Item) => (kind === 'packing' && leg === 'return' ? it.leg === 'return-checked' : it.checked)
  async function toggle(it: Item) {
    if (!canEdit) return
    const patch = kind === 'packing' && leg === 'return'
      ? { leg: it.leg === 'return-checked' ? null : 'return-checked' }
      : { checked: !it.checked }
    setItems((l) => l!.map((x) => (x.id === it.id ? { ...x, ...patch } : x)))
    await supabase.from('note_items').update(patch).eq('id', it.id)
  }
  async function saveEdit() {
    if (!edit) return
    await supabase.from('note_items').update({ body: edit.body, category: edit.category, qty: edit.qty }).eq('id', edit.id)
    setEdit(null); load()
  }
  async function removeEdit() {
    if (!edit || !confirm('刪除這一項？')) return
    await supabase.from('note_items').delete().eq('id', edit.id)
    setEdit(null); load()
  }

  const row = (it: Item) => (
    <div key={it.id} className={`note-row ${kind !== 'ideas' && isChecked(it) ? 'done' : ''}`}>
      {kind !== 'ideas' && (
        <button className={`check ${isChecked(it) ? 'on' : ''}`} onClick={() => toggle(it)} aria-label="勾選">{isChecked(it) ? '✓' : ''}</button>
      )}
      <span className="note-body" onClick={() => canEdit && setEdit(it)}>
        {it.body}{it.qty ? <span className="muted"> ×{it.qty}</span> : null}
      </span>
    </div>
  )

  const done = items?.filter(isChecked).length ?? 0

  if (kind === 'shopping' || kind === 'coupons') return <ShopCoupons kind={kind} sectionId={sectionId!} title={title} />

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}/notes`} className="back">‹ 備忘錄</Link><h1>{title}</h1></header>

      {kind === 'packing' && (
        <div className="seg">
          <button className={leg === 'outbound' ? 'on' : ''} onClick={() => setLeg('outbound')}>去程打包</button>
          <button className={leg === 'return' ? 'on' : ''} onClick={() => setLeg('return')}>回程打包</button>
        </div>
      )}
      {kind !== 'ideas' && items && items.length > 0 && <p className="muted small">已完成 {done}/{items.length}，點文字可以編輯</p>}

      {canEdit && (
        <div className="card">
          {kind === 'packing' && (
            <div className="chips">{PACK_CATS.map((c) => <button key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}</div>
          )}
          {kind === 'ideas' ? (
            <textarea className="note-input" rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="想到什麼就記下來…" />
          ) : (
            <input className="note-input" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder={kind === 'packing' ? `加到「${cat}」` : '新增一項'} />
          )}
          <button className="btn primary" onClick={add}>新增</button>
        </div>
      )}

      {kind === 'packing'
        ? PACK_CATS.concat([...new Set(items?.map((i) => i.category ?? '其他'))].filter((c) => !PACK_CATS.includes(c))).map((c) => {
            const list = items?.filter((i) => (i.category ?? '其他') === c) ?? []
            if (!list.length) return null
            return <div key={c} className="card"><h3>{c}</h3>{[...list.filter((i) => !isChecked(i)), ...list.filter(isChecked)].map(row)}</div>
          })
        : kind === 'ideas'
          ? items?.map((it) => <div key={it.id} className="card idea" onClick={() => canEdit && setEdit(it)}>{it.body}</div>)
          : <div className="card">{items && [...items.filter((i) => !i.checked), ...items.filter((i) => i.checked)].map(row)}</div>}

      {items?.length === 0 && !canEdit && <p className="muted empty">還沒有內容</p>}

      {edit && (
        <Sheet title="編輯" onClose={() => setEdit(null)}>
          <label className="field"><span>內容</span>
            {kind === 'ideas'
              ? <textarea className="note-input" rows={4} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
              : <input value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />}
          </label>
          {kind === 'packing' && (
            <>
              <div className="chips">{PACK_CATS.map((c) => <button key={c} className={`chip ${edit.category === c ? 'on' : ''}`} onClick={() => setEdit({ ...edit, category: c })}>{c}</button>)}</div>
              <label className="field"><span>數量（可空）</span><input inputMode="numeric" value={edit.qty ?? ''} onChange={(e) => setEdit({ ...edit, qty: Number(e.target.value) || null })} /></label>
            </>
          )}
          <button className="btn primary big" onClick={saveEdit}>儲存</button>
          <button className="btn ghost danger" onClick={removeEdit}>刪除</button>
        </Sheet>
      )}
    </div>
  )
}
