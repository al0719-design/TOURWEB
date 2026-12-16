import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { notifyQuotaChanged, useAiQuota } from '../lib/aiQuota'
import QuotaOut from '../components/QuotaOut'
import { useTrip } from '../lib/useTrip'
import { compressImage, quotaResetLabel, toB64 } from '../lib/image'
import { fmtDay } from '../lib/util'
import Sheet from '../components/Sheet'

interface Doc {
  id: string; doc_type: string; title: string; valid_on: string | null
  itinerary_item_id: string | null; file_path: string | null; note: string | null
}
export const TYPES: [string, string][] = [
  ['flight', '✈️ 機票'], ['train', '🚄 車票'], ['ticket', '🎟️ 門票'], ['reservation', '🍽️ 訂位'],
  ['insurance', '🛡️ 保險'], ['id_copy', '🪪 證件影本'], ['other', '📄 其他'],
]
const DOC_CACHE = 'tourweb-docs'
const offlineKey = (path: string) => `https://offline.tourweb/${path}`
const label = (t: string) => TYPES.find(([k]) => k === t)?.[1] ?? '📄 其他'

/** 票券與文件：手動新增，附照片或 PDF；點開可全螢幕顯示 QR Code */
export default function Docs() {
  const { tripId } = useParams()
  const { canEdit } = useTrip(tripId)
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [items, setItems] = useState<{ id: string; day: string; title: string }[]>([])
  const [edit, setEdit] = useState<Partial<Doc> | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<{ doc: Doc; url: string; isPdf: boolean } | null>(null)
  // AI 歸檔：一次可選多個檔案，逐張辨識後打開編輯畫面讓使用者確認
  const [queue, setQueue] = useState<File[]>([])
  const [aiBusy, setAiBusy] = useState(false)
  const { quota } = useAiQuota()
  const out = quota?.out ?? false
  const [aiInfo, setAiInfo] = useState<{ warnings: string[]; confidence: string; error?: string } | null>(null)

  async function load() {
    const [{ data }, { data: it }] = await Promise.all([
      supabase.from('documents').select('*').eq('trip_id', tripId).order('valid_on', { nullsFirst: false }),
      supabase.from('itinerary_items').select('id, day, title').eq('trip_id', tripId).order('day').order('sort_order'),
    ])
    setDocs((data ?? []) as Doc[]); setItems(it ?? [])
    if (data) saveOffline(data as Doc[])
  }
  useEffect(() => { load() }, [tripId])

  // 票券檔案下載一份存在手機，沒訊號時也打得開
  async function saveOffline(list: Doc[]) {
    if (!('caches' in window) || !navigator.onLine) return
    const c = await caches.open(DOC_CACHE)
    for (const d of list) {
      if (!d.file_path || await c.match(offlineKey(d.file_path))) continue
      const { data } = await supabase.storage.from('docs').download(d.file_path)
      if (data) await c.put(offlineKey(d.file_path), new Response(data, { headers: { 'Content-Type': data.type } }))
    }
  }

  async function open(d: Doc) {
    if (!d.file_path) return setEdit(d)
    const isPdf = d.file_path.endsWith('.pdf')
    const hit = 'caches' in window ? await (await caches.open(DOC_CACHE)).match(offlineKey(d.file_path)) : undefined
    if (hit) return setView({ doc: d, url: URL.createObjectURL(await hit.blob()), isPdf })
    const { data } = await supabase.storage.from('docs').createSignedUrl(d.file_path, 600)
    if (data) setView({ doc: d, url: data.signedUrl, isPdf })
    else alert('目前沒有網路，這張票券還沒存到手機。下次有網路時打開票券頁就會自動存下來。')
  }

  /** 準備上傳用的檔案：照片壓縮成 JPEG，PDF 原樣 */
  const prepare = async (f: File) => (f.type === 'application/pdf' ? f : compressImage(f, 2000))

  async function aiNext(list: File[]) {
    setQueue(list)
    const f = list[0]
    if (!f) return
    setAiBusy(true); setAiInfo(null)
    try {
      const isPdf = f.type === 'application/pdf'
      if (isPdf && f.size > 6_000_000) throw new Error('PDF 超過 6 MB，請手動填寫')
      const blob = await prepare(f)
      const { data, error } = await supabase.functions.invoke('ticket', {
        body: { trip_id: tripId, file: await toB64(blob), mime: isPdf ? 'application/pdf' : 'image/jpeg' },
      })
      if (error) {
        const body = await (error as any).context?.json?.().catch(() => null)
        if (body?.error === 'quota_exceeded') notifyQuotaChanged()
        throw new Error(body?.error === 'quota_exceeded' ? `今天的免費額度用完了（${quotaResetLabel()} 重置），請手動填寫` : (body?.error ?? error.message))
      }
      const r = data as { doc_type: string; title: string; valid_on: string; itinerary_item_id: string; note: string; has_code: boolean; confidence: string; warnings: string[] }
      setFile(f)
      setEdit({
        doc_type: TYPES.some(([k]) => k === r.doc_type) ? r.doc_type : 'other', title: r.title,
        valid_on: r.valid_on || null, itinerary_item_id: r.itinerary_item_id || null, note: r.note || null,
      })
      setAiInfo({ confidence: r.confidence, warnings: [...(r.warnings ?? []), ...(r.has_code ? ['票上有 QR Code／條碼，使用時點開給人掃'] : [])] })
    } catch (e) {
      setFile(f)
      setEdit({ doc_type: f.type === 'application/pdf' ? 'other' : 'ticket', title: f.name.replace(/\.[^.]+$/, '') })
      setAiInfo({ confidence: 'low', warnings: [], error: (e as Error).message })
    } finally { setAiBusy(false) }
  }
  /** 關閉編輯畫面；AI 歸檔還有下一張就接著辨識 */
  function closeEdit(saved: boolean) {
    setEdit(null); setFile(null); setAiInfo(null)
    if (queue.length) aiNext(saved ? queue.slice(1) : [])
  }

  async function save() {
    if (!edit?.title?.trim()) return alert('請填名稱')
    setBusy(true)
    try {
      let file_path = edit.file_path ?? null
      if (file) {
        const isPdf = file.type === 'application/pdf'
        const blob = await prepare(file)
        file_path = `${tripId}/${crypto.randomUUID()}.${isPdf ? 'pdf' : 'jpg'}`
        const up = await supabase.storage.from('docs').upload(file_path, blob, { contentType: isPdf ? 'application/pdf' : 'image/jpeg' })
        if (up.error) throw up.error
        if (edit.file_path) await supabase.storage.from('docs').remove([edit.file_path])
      }
      const row = {
        trip_id: tripId, doc_type: edit.doc_type ?? 'other', title: edit.title.trim(), valid_on: edit.valid_on || null,
        itinerary_item_id: edit.itinerary_item_id || null, note: edit.note?.trim() || null, file_path,
      }
      const r = edit.id ? await supabase.from('documents').update(row).eq('id', edit.id) : await supabase.from('documents').insert(row)
      if (r.error) throw r.error
      closeEdit(true); load()
    } catch (e) {
      alert('儲存失敗：' + (e as Error).message)
    } finally { setBusy(false) }
  }
  async function remove() {
    if (!edit?.id || !confirm('刪除這張票券？')) return
    if (edit.file_path) await supabase.storage.from('docs').remove([edit.file_path])
    await supabase.from('documents').delete().eq('id', edit.id)
    closeEdit(false); load()
  }

  const groups = TYPES.map(([k]) => [k, docs?.filter((d) => (TYPES.some(([t]) => t === d.doc_type) ? d.doc_type : 'other') === k) ?? []] as const)

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>票券與文件</h1></header>
      {canEdit && (
        <div className="row2">
          <label className={`btn primary big ${aiBusy || out ? 'disabled ai-off' : ''}`}>
            {aiBusy ? `AI 辨識中…${queue.length > 1 ? `（剩 ${queue.length} 張）` : ''}` : '✨ AI 歸檔'}
            <input type="file" accept="image/*,application/pdf" multiple hidden disabled={aiBusy || out}
              onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) aiNext(fs) }} />
          </label>
          <button className="btn big" onClick={() => { setFile(null); setAiInfo(null); setEdit({ doc_type: 'ticket' }) }}>＋ 手動新增</button>
        </div>
      )}
      {canEdit && out && <QuotaOut feature="ticket" />}
      {canEdit && !out && <p className="muted small">AI 歸檔：選一張或多張票券照片、截圖或 PDF，會自動判斷類型、日期、對應行程和訂位代號，確認後再存。</p>}
      {!!docs?.some((d) => d.file_path) && <p className="muted small">有附檔的票券會自動存一份在這支手機，沒訊號也打得開。</p>}
      {docs?.length === 0 && <p className="muted empty">還沒有票券。可以拍照或上傳 PDF（例如 JR 車票、門票 QR Code、保險單）。</p>}

      {groups.map(([k, list]) => list.length > 0 && (
        <div key={k} className="card">
          <h3>{label(k)}</h3>
          {list.map((d) => (
            <div key={d.id} className="doc-row">
              <button className="doc-main" onClick={() => open(d)}>
                <strong>{d.title}</strong>
                <span className="muted small">
                  {d.valid_on ? fmtDay(d.valid_on) : '未指定日期'}
                  {d.itinerary_item_id && ` · ${items.find((i) => i.id === d.itinerary_item_id)?.title ?? ''}`}
                  {d.file_path ? (d.file_path.endsWith('.pdf') ? ' · PDF' : ' · 圖片') : ''}
                </span>
              </button>
              {canEdit && <button className="icon-btn" onClick={() => { setFile(null); setEdit(d) }} aria-label="編輯">✎</button>}
            </div>
          ))}
        </div>
      ))}

      {view && (
        <div className="fullscreen doc-view" onClick={() => setView(null)}>
          <strong>{view.doc.title}</strong>
          {view.isPdf
            ? <a className="btn primary big" href={view.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>開啟 PDF</a>
            : <img src={view.url} alt={view.doc.title} />}
          {view.doc.note && <p className="pre">{view.doc.note}</p>}
          <p className="muted small">給驗票人員看時，記得把螢幕亮度調高。點任意處關閉。</p>
        </div>
      )}

      {edit && (
        <Sheet title={edit.id ? '編輯票券' : aiInfo ? `確認 AI 歸檔${queue.length > 1 ? `（還有 ${queue.length - 1} 張）` : ''}` : '新增票券'} onClose={() => closeEdit(false)}>
          {aiInfo?.error && <p className="error">AI 沒辦法辨識：{aiInfo.error}</p>}
          {aiInfo && !aiInfo.error && (
            <div className={`ai-hint ${aiInfo.confidence === 'low' ? 'warn' : ''}`}>
              <strong>{aiInfo.confidence === 'high' ? '✨ AI 已填好，請確認' : aiInfo.confidence === 'medium' ? '✨ AI 已填好，有些地方不太確定，請檢查' : '⚠ AI 看不太清楚，請仔細檢查'}</strong>
              {aiInfo.warnings.map((w) => <span key={w}>・{w}</span>)}
            </div>
          )}
          <div className="chips">
            {TYPES.map(([k, l]) => <button key={k} className={`chip ${edit.doc_type === k ? 'on' : ''}`} onClick={() => setEdit({ ...edit, doc_type: k })}>{l}</button>)}
          </div>
          <label className="field"><span>名稱</span><input value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="例如：SONIC 博多→別府" /></label>
          <label className="field"><span>使用日期（可空）</span><input type="date" value={edit.valid_on ?? ''} onChange={(e) => setEdit({ ...edit, valid_on: e.target.value })} /></label>
          <label className="field"><span>對應行程（可空）</span>
            <select value={edit.itinerary_item_id ?? ''} onChange={(e) => setEdit({ ...edit, itinerary_item_id: e.target.value })}>
              <option value="">不指定</option>
              {items.map((i) => <option key={i.id} value={i.id}>{fmtDay(i.day)} {i.title}</option>)}
            </select>
          </label>
          <label className="field"><span>照片或 PDF{file && aiInfo ? `（已選：${file.name}）` : edit.file_path ? '（已上傳，重新選擇會取代）' : ''}</span>
            <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <label className="field"><span>備註（訂位代號、座位等）</span><textarea className="note-input" rows={3} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></label>
          <button className="btn primary big" disabled={busy} onClick={save}>{busy ? '儲存中…' : '儲存'}</button>
          {edit.id && <button className="btn ghost danger" onClick={remove}>刪除</button>}
          {!edit.id && queue.length > 1 && <button className="btn ghost" onClick={() => { setEdit(null); setFile(null); aiNext(queue.slice(1)) }}>略過這張，看下一張</button>}
        </Sheet>
      )}
    </div>
  )
}
