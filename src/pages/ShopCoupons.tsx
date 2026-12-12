import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { removeNoteImage, uploadNoteImage, useNoteImages } from '../lib/noteImages'
import { fmtDay, todayIso } from '../lib/util'
import Sheet from '../components/Sheet'

interface Item {
  id: string; body: string; category: string | null; checked: boolean; qty: number | null
  memo: string | null; photo_path: string | null; valid_until: string | null; sort_order: number
}
type Kind = 'shopping' | 'coupons'

const SHOP_CATS = ['藥妝', '伴手禮', '零食', '電器', '服飾', '其他']
const COUPON_CATS = ['藥妝店', '百貨', '電器行', '餐廳', '交通', '其他']

/** 購物清單／優惠券：圖片＋文字、打勾、數量、備註 */
export default function ShopCoupons({ kind, sectionId, title }: { kind: Kind; sectionId: string; title: string }) {
  const { tripId } = useParams()
  const { canEdit } = useTrip(tripId)
  const shop = kind === 'shopping'
  const CATS = shop ? SHOP_CATS : COUPON_CATS
  const [items, setItems] = useState<Item[] | null>(null)
  const [cat, setCat] = useState('全部')
  const [hideDone, setHideDone] = useState(false)
  const [edit, setEdit] = useState<Partial<Item> | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState<Item | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  async function load() {
    const { data } = await supabase.from('note_items').select('*').eq('section_id', sectionId).order('sort_order').order('id')
    setItems((data ?? []) as Item[])
  }
  useEffect(() => { load() }, [sectionId])
  const urls = useNoteImages(items?.map((i) => i.photo_path) ?? [])

  const cats = [...new Set([...CATS, ...(items ?? []).map((i) => i.category).filter((c): c is string => !!c)])]
  const today = todayIso()
  const expired = (i: Item) => !!i.valid_until && i.valid_until < today
  const soon = (i: Item) => !!i.valid_until && !expired(i) && (new Date(i.valid_until).getTime() - new Date(today).getTime()) / 86400000 <= 2

  const shown = (items ?? [])
    .filter((i) => cat === '全部' || (i.category ?? '其他') === cat)
    .filter((i) => !hideDone || !i.checked)
    .sort((a, b) => Number(a.checked) - Number(b.checked)
      || (shop ? 0 : Number(expired(a)) - Number(expired(b)) || (a.valid_until ?? '9999').localeCompare(b.valid_until ?? '9999'))
      || a.sort_order - b.sort_order)

  async function toggle(it: Item) {
    if (!canEdit) return
    setItems((l) => l!.map((x) => (x.id === it.id ? { ...x, checked: !x.checked } : x)))
    await supabase.from('note_items').update({ checked: !it.checked }).eq('id', it.id)
  }
  async function bumpQty(it: Item, d: number) {
    if (!canEdit) return
    const qty = Math.max(1, (it.qty ?? 1) + d)
    setItems((l) => l!.map((x) => (x.id === it.id ? { ...x, qty } : x)))
    await supabase.from('note_items').update({ qty }).eq('id', it.id)
  }

  function openEdit(it?: Item) {
    setFile(null); setPreview(it?.photo_path ? urls[it.photo_path] ?? '' : '')
    setEdit(it ?? { category: cat !== '全部' ? cat : CATS[0], qty: shop ? 1 : null })
  }
  function pickFile(f: File | null) {
    setFile(f); if (f) setPreview(URL.createObjectURL(f))
  }

  async function save() {
    if (!edit) return
    const name = edit.body?.trim()
    if (!name && !file && !edit.photo_path) return alert(shop ? '請填品名或附一張照片' : '請填優惠名稱或附一張照片')
    setBusy(true)
    try {
      let photo_path = edit.photo_path ?? null
      if (file) {
        const p = await uploadNoteImage(tripId!, file)
        if (photo_path) await removeNoteImage(photo_path)
        photo_path = p
      }
      const { data: u } = await supabase.auth.getUser()
      const row = {
        body: name || (shop ? '（看照片）' : '（看圖片）'), category: edit.category || null, qty: shop ? edit.qty ?? 1 : null,
        memo: edit.memo?.trim() || null, valid_until: shop ? null : edit.valid_until || null, photo_path,
      }
      const r = edit.id
        ? await supabase.from('note_items').update(row).eq('id', edit.id)
        : await supabase.from('note_items').insert({ ...row, trip_id: tripId, section_id: sectionId, created_by: u.user?.id, sort_order: (items?.length ?? 0) + 1 })
      if (r.error) throw r.error
      setEdit(null); load()
    } catch (e) {
      alert('儲存失敗：' + (e as Error).message)
    } finally { setBusy(false) }
  }
  async function remove() {
    if (!edit?.id || !confirm('刪除這一項？')) return
    await removeNoteImage(edit.photo_path ?? null)
    await supabase.from('note_items').delete().eq('id', edit.id)
    setEdit(null); load()
  }

  const done = items?.filter((i) => i.checked).length ?? 0

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}/notes`} className="back">‹ 備忘錄</Link><h1>{title}</h1></header>

      {canEdit && <button className="btn primary big" onClick={() => openEdit()}>＋ {shop ? '新增想買的東西' : '新增優惠券'}</button>}

      <div className="chips">
        {['全部', ...cats].map((c) => <button key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}
      </div>
      {items && items.length > 0 && (
        <p className="muted small row-between">
          <span>{shop ? `已買 ${done}/${items.length}` : `已使用 ${done}/${items.length}`}</span>
          <label><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> 隱藏{shop ? '已買' : '已使用'}</label>
        </p>
      )}
      {items?.length === 0 && (
        <p className="muted empty">{shop
          ? '把想買的東西加進來，可以附商品照片（截圖也可以），到店裡直接拿照片問店員。'
          : '把優惠券的截圖、條碼或折扣碼存進來，結帳時點開就能給店員看。'}</p>
      )}

      {shop ? (
        <div className="shop-list">
          {shown.map((it) => (
            <div key={it.id} className={`card shop-item ${it.checked ? 'done' : ''}`}>
              <button className={`check ${it.checked ? 'on' : ''}`} onClick={() => toggle(it)} aria-label="已買">{it.checked ? '✓' : ''}</button>
              <button className="shop-img" onClick={() => setShow(it)} aria-label="放大">
                {it.photo_path ? (urls[it.photo_path] ? <img src={urls[it.photo_path]} alt="" /> : <span>…</span>) : <span>🛍️</span>}
              </button>
              <div className="shop-main" onClick={() => canEdit ? openEdit(it) : setShow(it)}>
                <strong>{it.body}</strong>
                <span className="muted small">{it.category ?? ''}</span>
                {it.memo && <span className="shop-memo">{it.memo}</span>}
              </div>
              <div className="qty">
                {canEdit && <button onClick={() => bumpQty(it, 1)} aria-label="加一">＋</button>}
                <span>×{it.qty ?? 1}</span>
                {canEdit && <button onClick={() => bumpQty(it, -1)} aria-label="減一">－</button>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="coupon-grid">
          {shown.map((it) => (
            <div key={it.id} className={`card coupon ${it.checked ? 'done' : ''} ${expired(it) ? 'expired' : ''}`}>
              <button className="coupon-img" onClick={() => setShow(it)}>
                {it.photo_path ? (urls[it.photo_path] ? <img src={urls[it.photo_path]} alt="" /> : <span>…</span>) : <span className="coupon-text">{it.memo ?? it.body}</span>}
              </button>
              <div className="coupon-body" onClick={() => canEdit && openEdit(it)}>
                <strong>{it.body}</strong>
                <span className="muted small">{it.category ?? ''}</span>
                {it.valid_until && (
                  <span className={`small ${expired(it) ? 'warn-text' : soon(it) ? 'soon-text' : 'muted'}`}>
                    {expired(it) ? '已過期' : soon(it) ? '快到期 ' : '期限 '}{fmtDay(it.valid_until)}
                  </span>
                )}
                {it.photo_path && it.memo && <span className="shop-memo">{it.memo}</span>}
              </div>
              <label className="coupon-used"><input type="checkbox" checked={it.checked} disabled={!canEdit} onChange={() => toggle(it)} /> 已使用</label>
            </div>
          ))}
        </div>
      )}

      {show && (
        <div className="fullscreen show-view" onClick={() => setShow(null)}>
          {show.photo_path && urls[show.photo_path] && <img src={urls[show.photo_path]} alt="" />}
          <div className="sv-title">{show.body}{shop && show.qty ? `  ×${show.qty}` : ''}</div>
          {show.memo && <div className="pre sv-memo" onClick={(e) => e.stopPropagation()}>{show.memo}</div>}
          {!shop && show.memo && (
            <button className="btn" onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(show.memo!); }}>複製內容（折扣碼）</button>
          )}
          {shop && <p className="sv-ja">これはありますか？（請問有這個嗎？）</p>}
          <p className="muted small">{shop ? '可以直接拿給店員看。' : '給店員掃條碼時，記得把螢幕亮度調高。'}點任意處關閉</p>
        </div>
      )}

      {edit && (
        <Sheet title={edit.id ? '編輯' : shop ? '新增想買的東西' : '新增優惠券'} onClose={() => setEdit(null)}>
          <div className="img-pick" onClick={() => fileInput.current?.click()}>
            {preview ? <img src={preview} alt="" /> : <span>📷 {shop ? '拍照或選商品圖片' : '拍照或選優惠券截圖'}（可空）</span>}
          </div>
          <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
          <label className="field"><span>{shop ? '品名' : '優惠名稱'}</span>
            <input value={edit.body ?? ''} onChange={(e) => setEdit({ ...edit, body: e.target.value })} placeholder={shop ? '例如：合利他命 EX Plus' : '例如：松本清 免稅＋7% 折價券'} />
          </label>
          <div className="chips">
            {cats.map((c) => <button key={c} className={`chip ${edit.category === c ? 'on' : ''}`} onClick={() => setEdit({ ...edit, category: c })}>{c}</button>)}
          </div>
          <label className="field"><span>{shop ? '分類（可打新的）' : '店家（可打新的）'}</span>
            <input value={edit.category ?? ''} onChange={(e) => setEdit({ ...edit, category: e.target.value })} />
          </label>
          {shop ? (
            <div className="field"><span>數量</span>
              <div className="qty big-qty">
                <button onClick={() => setEdit({ ...edit, qty: Math.max(1, (edit.qty ?? 1) - 1) })}>－</button>
                <span>{edit.qty ?? 1}</span>
                <button onClick={() => setEdit({ ...edit, qty: (edit.qty ?? 1) + 1 })}>＋</button>
              </div>
            </div>
          ) : (
            <label className="field"><span>使用期限（可空）</span><input type="date" value={edit.valid_until ?? ''} onChange={(e) => setEdit({ ...edit, valid_until: e.target.value })} /></label>
          )}
          <label className="field"><span>{shop ? '備註（規格、幫誰買、預算、哪家比較便宜）' : '優惠內容（折扣碼、條碼號碼、使用條件）'}</span>
            <textarea className="note-input" rows={3} value={edit.memo ?? ''} onChange={(e) => setEdit({ ...edit, memo: e.target.value })} />
          </label>
          <button className="btn primary big" disabled={busy} onClick={save}>{busy ? '儲存中…' : '儲存'}</button>
          {edit.id && <button className="btn ghost danger" onClick={remove}>刪除</button>}
        </Sheet>
      )}
    </div>
  )
}
