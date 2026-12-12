import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { compressImage } from '../lib/image'
import { fmtDay, localDayOf } from '../lib/util'

interface Photo { id: string; uploader_id: string; taken_at: string | null; day: string | null; caption: string | null; source: string; created_at: string }
interface Status { connected: boolean; email?: string; folder_id?: string; mine?: boolean }

const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/gdrive`

async function headers() {
  const { data } = await supabase.auth.getSession()
  return { Authorization: `Bearer ${data.session?.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string }
}
async function call(path: string, body: unknown) {
  const r = await fetch(`${FN}/${path}`, { method: 'POST', headers: { ...(await headers()), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error ?? r.statusText)
  return j
}
// 縮圖用 blob 網址快取，同一次開啟不重複下載
const blobCache = new Map<string, string>()
async function loadImage(id: string, size: 'thumb' | 'full') {
  const key = id + size
  if (blobCache.has(key)) return blobCache.get(key)!
  const r = await fetch(`${FN}/image?photo=${id}&size=${size}`, { headers: await headers() })
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? '讀取失敗')
  const u = URL.createObjectURL(await r.blob())
  blobCache.set(key, u)
  return u
}

function Thumb({ p, onOpen }: { p: Photo; onOpen: () => void }) {
  const [src, setSrc] = useState('')
  const [err, setErr] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { io.disconnect(); loadImage(p.id, 'thumb').then(setSrc).catch(() => setErr(true)) }
    }, { rootMargin: '200px' })
    if (ref.current) io.observe(ref.current)
    return () => io.disconnect()
  }, [p.id])
  return <button ref={ref} className="thumb" onClick={onOpen}>{src ? <img src={src} alt={p.caption ?? ''} /> : <span className="muted small">{err ? '讀取失敗' : '…'}</span>}</button>
}

/** 相簿：大家的照片集中存到創建者的 Google 雲端資料夾 */
export default function Album() {
  const { tripId } = useParams()
  const [sp, setSp] = useSearchParams()
  const { trip, role, canEdit } = useTrip(tripId)
  const [me, setMe] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<Status | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [progress, setProgress] = useState('')
  const [view, setView] = useState<{ p: Photo; src: string } | null>(null)
  const msg = sp.get('drive')

  async function load() {
    const [{ data: st }, { data }] = await Promise.all([
      supabase.rpc('drive_status', { p_trip: tripId }),
      supabase.from('photos').select('*').eq('trip_id', tripId).order('taken_at', { ascending: true, nullsFirst: false }),
    ])
    setStatus((st ?? { connected: false }) as Status)
    setPhotos((data ?? []) as Photo[])
  }
  useEffect(() => {
    load()
    supabase.auth.getUser().then(({ data }) => setMe(data.user?.id ?? ''))
    supabase.from('trip_members').select('user_id, display_name').eq('trip_id', tripId)
      .then(({ data }) => setNames(Object.fromEntries((data ?? []).map((m) => [m.user_id, m.display_name]))))
  }, [tripId])

  async function connect() {
    try { location.href = (await call('auth-url', { trip_id: tripId })).url } catch (e) { alert((e as Error).message) }
  }
  async function disconnect() {
    if (!confirm('中斷 Google 雲端連結？雲端上已存的照片會保留，但網站上就看不到了，直到重新連結。')) return
    await call('disconnect', { trip_id: tripId }); load()
  }

  async function upload(files: FileList | null) {
    if (!files?.length || !trip) return
    const list = [...files]
    let fail = 0
    for (let i = 0; i < list.length; i++) {
      setProgress(`上傳中 ${i + 1}/${list.length}…`)
      const f = list[i]
      try {
        const taken = new Date(f.lastModified || Date.now())
        const day = localDayOf(taken.toISOString())
        const form = new FormData()
        form.append('trip_id', tripId!)
        form.append('file', new File([await compressImage(f, 2400, 0.88)], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }))
        form.append('taken_at', taken.toISOString())
        if (day >= trip.start_date && day <= trip.end_date) form.append('day', day)
        const r = await fetch(`${FN}/upload`, { method: 'POST', headers: await headers(), body: form })
        if (!r.ok) throw new Error((await r.json()).error)
      } catch (e) {
        fail++
        if (fail === 1) alert('有照片上傳失敗：' + (e as Error).message)
      }
    }
    setProgress(fail ? `完成，${fail} 張失敗` : `已上傳 ${list.length} 張`)
    load()
  }

  async function open(p: Photo) {
    setView({ p, src: blobCache.get(p.id + 'thumb') ?? '' })
    try { const src = await loadImage(p.id, 'full'); setView((v) => (v?.p.id === p.id ? { p, src } : v)) } catch { /* 留著縮圖 */ }
  }
  async function saveToPhone() {
    if (!view) return
    const blob = await (await fetch(view.src)).blob()
    const file = new File([blob], `${trip?.name ?? 'photo'}.jpg`, { type: blob.type })
    if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file] }).catch(() => {})
    else { const a = document.createElement('a'); a.href = view.src; a.download = file.name; a.click() }
  }
  async function del() {
    if (!view || !confirm('刪除這張照片？Google 雲端上的檔案也會刪除。')) return
    try { await call('delete', { photo_id: view.p.id }); setView(null); load() } catch (e) { alert((e as Error).message) }
  }

  const ended = trip?.status === 'ended'
  const groups = photos.reduce<Record<string, Photo[]>>((acc, p) => ((acc[p.day ?? '其他'] ??= []).push(p), acc), {})

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}/notes`} className="back">‹ 備忘錄</Link><h1>相簿</h1></header>

      {msg && (
        <div className={`card ${msg === 'ok' ? 'notice' : ''}`} onClick={() => { sp.delete('drive'); setSp(sp, { replace: true }) }}>
          {msg === 'ok' ? '已連結 Google 雲端，可以開始上傳照片。' : msg}
        </div>
      )}

      {status && !status.connected && (
        <div className="card">
          <h3>還沒連結 Google 雲端</h3>
          <p className="muted small">照片會存到創建者 Google 雲端裡的一個新資料夾「TOURWEB 相簿－{trip?.name}」。網站只能存取這個資料夾裡由本網站上傳的照片，碰不到你雲端裡其他檔案。照片會佔用創建者的雲端空間。</p>
          {role === 'owner' ? <button className="btn primary big" onClick={connect}>連結 Google 雲端</button>
            : <p className="small">請創建者打開這一頁連結 Google 雲端。</p>}
        </div>
      )}

      {status?.connected && (
        <>
          {!ended && (
            <label className="btn primary big upload-btn">
              ＋ 上傳照片
              <input type="file" accept="image/*" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = '' }} />
            </label>
          )}
          {progress && <p className="muted small">{progress}</p>}
          {photos.length === 0 && <p className="muted empty">還沒有照片。可以一次選很多張，會依拍攝日期分到每一天。</p>}
          {Object.entries(groups).map(([day, ps]) => (
            <div key={day}>
              <h3 className="section-title">{day === '其他' ? '其他日期' : fmtDay(day)} <span className="muted small">{ps.length} 張</span></h3>
              <div className="thumbs">{ps.map((p) => <Thumb key={p.id} p={p} onOpen={() => open(p)} />)}</div>
            </div>
          ))}
          <p className="muted small">
            存在 {status.email ?? '創建者'} 的 Google 雲端。
            {status.mine && status.folder_id && <> <a href={`https://drive.google.com/drive/folders/${status.folder_id}`} target="_blank" rel="noreferrer">在 Google 雲端開啟 ↗</a> · <button className="linkish" onClick={disconnect}>中斷連結</button></>}
          </p>
        </>
      )}

      {view && (
        <div className="fullscreen photo-view" onClick={() => setView(null)}>
          {view.src ? <img src={view.src} alt="" /> : <p>載入中…</p>}
          <p className="small">{names[view.p.uploader_id] ?? '成員'}{view.p.taken_at ? ' · ' + new Date(view.p.taken_at).toLocaleString('zh-TW', { hour12: false }) : ''}</p>
          <div className="row2" onClick={(e) => e.stopPropagation()}>
            <button className="btn" onClick={saveToPhone}>存到手機</button>
            {(view.p.uploader_id === me || canEdit) && <button className="btn danger" onClick={del}>刪除</button>}
          </div>
        </div>
      )}
    </div>
  )
}
