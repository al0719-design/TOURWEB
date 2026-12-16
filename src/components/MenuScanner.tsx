import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { compressImage } from '../lib/image'
import { fmtDay } from '../lib/util'
import { notifyQuotaChanged, useAiQuota } from '../lib/aiQuota'
import QuotaOut from './QuotaOut'

interface Scan { id: string; created_at: string; status: string; items: { zh: string }[] | null }

/** 菜單翻譯：拍照或選照片 → 壓縮上傳 → Gemini 辨識 → 結果頁；下方是歷史紀錄 */
export default function MenuScanner({ tripId, autoOpen = false }: { tripId: string; autoOpen?: boolean }) {
  const nav = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const { quota, refresh } = useAiQuota()
  const out = quota?.out ?? false
  const [retry, setRetry] = useState('')
  const [history, setHistory] = useState<Scan[]>([])
  const [q, setQ] = useState('')

  useEffect(() => {
    loadHistory()
    if (autoOpen) setTimeout(() => input.current?.click(), 300)
  }, [tripId])

  function loadHistory() {
    return supabase.from('menu_scans').select('id, created_at, status, items').eq('trip_id', tripId)
      .order('created_at', { ascending: false }).then(({ data }) => setHistory((data ?? []) as Scan[]))
  }

  /** 額度恢復後一鍵補翻譯：之前因額度用完沒翻的照片依序重送 */
  async function retryPending() {
    const pend = history.filter((h) => h.status === 'quota_exceeded' || h.status === 'failed')
    for (let i = 0; i < pend.length; i++) {
      setRetry(`補翻譯 ${i + 1}／${pend.length}…`)
      const { error: fnErr } = await supabase.functions.invoke('menu', { body: { scan_id: pend[i].id } })
      if (fnErr) {
        const body = await (fnErr as any).context?.json?.().catch(() => null)
        if (body?.error === 'quota_exceeded') { notifyQuotaChanged(); break }
      }
    }
    setRetry(''); refresh(); loadHistory()
  }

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
      setBusy(out ? '存照片中…' : '辨識中，約 10–20 秒…')
      const { error: fnErr } = await supabase.functions.invoke('menu', { body: { scan_id: scan.id } })
      if (fnErr) {
        let detail = fnErr.message
        try { detail = (await (fnErr as any).context?.json())?.error ?? detail } catch { /* 沒有內文 */ }
        sessionStorage.setItem(`menuErr:${scan.id}`, detail)
        if (/quota/.test(detail)) notifyQuotaChanged()
      }
      nav(`/trip/${tripId}/menu/${scan.id}`)
    } catch (e: any) {
      setError(e.message ?? String(e))
    } finally {
      setBusy('')
    }
  }

  const pending = history.filter((h) => h.status === 'quota_exceeded' || h.status === 'failed').length
  const filtered = history.filter((h) => !q || h.items?.some((i) => i.zh.includes(q)))

  return (
    <>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPick(e.target.files?.[0])} />
      <button className="btn primary big" disabled={!!busy} onClick={() => input.current?.click()}>
        {busy || (out ? '📷 先拍照存著（額度恢復後翻譯）' : '📷 拍菜單')}
      </button>
      {quota && !out && <p className="muted small center-text">今天還可以翻譯約 {quota.flash + quota.lite} 次</p>}
      {error && <p className="error">{error}</p>}
      {out && <QuotaOut feature="menu" />}
      {!out && pending > 0 && (
        <button className="btn big" disabled={!!retry} onClick={retryPending}>{retry || `🔁 補翻譯 ${pending} 張還沒翻的菜單`}</button>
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
