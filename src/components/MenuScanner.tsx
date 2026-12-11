import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { compressImage, pacificToday, quotaResetLabel } from '../lib/image'
import { fmtDay } from '../lib/util'

const LIMITS = { flash: 18, lite: 480 }
const LINE_BACKUPS: [string, string][] = [
  ['LINE 生活放大鏡', 'https://line.me/R/ti/p/@068chodg'],
  ['LINE 中日翻譯', 'https://line.me/R/ti/p/@linetcnjp'],
]

interface Scan { id: string; created_at: string; status: string; items: { zh: string }[] | null }

/** 菜單翻譯：拍照或選照片 → 壓縮上傳 → Gemini 辨識 → 結果頁；下方是歷史紀錄 */
export default function MenuScanner({ tripId, autoOpen = false }: { tripId: string; autoOpen?: boolean }) {
  const nav = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [left, setLeft] = useState<number | null>(null)
  const [history, setHistory] = useState<Scan[]>([])
  const [q, setQ] = useState('')

  useEffect(() => {
    supabase.from('ai_usage').select('model, count').eq('usage_day', pacificToday()).then(({ data }) => {
      const used = (k: string) => data?.find((r) => r.model.includes(k === 'lite' ? 'lite' : 'flash') && (k === 'lite') === r.model.includes('lite'))?.count ?? 0
      setLeft(LIMITS.flash - used('flash') + (LIMITS.lite - used('lite')))
    })
    supabase.from('menu_scans').select('id, created_at, status, items').eq('trip_id', tripId)
      .order('created_at', { ascending: false }).then(({ data }) => setHistory((data ?? []) as Scan[]))
    if (autoOpen) setTimeout(() => input.current?.click(), 300)
  }, [tripId])

  async function onPick(file: File | undefined) {
    if (!file) return
    setError('')
    try {
      setBusy('壓縮照片…')
      const blob = await compressImage(file)
      const { data: u } = await supabase.auth.getUser()
      const path = `${tripId}/${crypto.randomUUID()}.jpg`
      setBusy('上傳中…')
      const up = await supabase.storage.from('menus').upload(path, blob, { contentType: 'image/jpeg' })
      if (up.error) throw up.error
      const { data: scan, error } = await supabase.from('menu_scans')
        .insert({ trip_id: tripId, user_id: u.user!.id, image_path: path }).select('id').single()
      if (error) throw error
      setBusy('辨識中，約 10–20 秒…')
      const { error: fnErr } = await supabase.functions.invoke('menu', { body: { scan_id: scan.id } })
      if (fnErr) {
        let detail = fnErr.message
        try { detail = (await (fnErr as any).context?.json())?.error ?? detail } catch { /* 沒有內文 */ }
        sessionStorage.setItem(`menuErr:${scan.id}`, detail)
      }
      nav(`/trip/${tripId}/menu/${scan.id}`)
    } catch (e: any) {
      setError(e.message ?? String(e))
    } finally {
      setBusy('')
    }
  }

  const filtered = history.filter((h) => !q || h.items?.some((i) => i.zh.includes(q)))

  return (
    <>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPick(e.target.files?.[0])} />
      <button className="btn primary big" disabled={!!busy} onClick={() => input.current?.click()}>
        {busy || '📷 拍菜單'}
      </button>
      {left !== null && (
        <p className="muted small center-text">
          {left > 0 ? `今天還可以翻譯約 ${left} 次` : `今天的免費額度用完了，${quotaResetLabel()} 恢復`}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {left === 0 && (
        <div className="card">
          <p className="small">額度用完時可以先用這些（結果留在 LINE，不會存進網站）：</p>
          {LINE_BACKUPS.map(([n, u]) => <a key={n} className="btn" href={u} target="_blank" rel="noreferrer">用 {n} 開啟</a>)}
        </div>
      )}

      {history.length > 0 && (
        <>
          <h2 className="section">翻譯紀錄</h2>
          <input className="search" placeholder="搜尋品項，例如：雞皮" value={q} onChange={(e) => setQ(e.target.value)} />
          {filtered.map((h) => (
            <Link key={h.id} to={`/trip/${tripId}/menu/${h.id}`} className="card link-row">
              <span>{fmtDay(h.created_at.slice(0, 10))} {new Date(h.created_at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}</span>
              <span className="muted small">{h.status === 'done' ? `${h.items?.length ?? 0} 道` : h.status === 'quota_exceeded' ? '額度用完，待補翻譯' : h.status === 'failed' ? '失敗' : '處理中'}</span>
              <span className="go">›</span>
            </Link>
          ))}
        </>
      )}
    </>
  )
}
