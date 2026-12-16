import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { notifyQuotaChanged, useAiQuota } from '../lib/aiQuota'
import QuotaOut from '../components/QuotaOut'
import { quotaResetLabel } from '../lib/image'

interface Item {
  zh: string; ja: string; price: number | null; price_text?: string; unit: string
  tax: '含稅' | '未稅' | '未標示'; confidence: '高' | '中' | '低'; flags?: string[]; box?: number[]
}
interface Scan { id: string; trip_id: string; image_path: string; items: Item[] | null; notices: string[] | null; status: string; model: string | null }

/** 菜單翻譯結果：提醒、品項長條卡（中文／原文／價格），可切換對照圖並存到相簿 */
export default function MenuResult() {
  const { tripId, scanId } = useParams()
  const [scan, setScan] = useState<Scan | null>(null)
  const [img, setImg] = useState<string>('')
  const [view, setView] = useState<'list' | 'overlay'>('list')
  const [overlay, setOverlay] = useState<Blob | null>(null)
  const [retrying, setRetrying] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)

  async function load() {
    const { data } = await supabase.from('menu_scans').select('*').eq('id', scanId).single()
    setScan(data as Scan)
    if (data) {
      const { data: f } = await supabase.storage.from('menus').download(data.image_path)
      if (f) setImg(URL.createObjectURL(f))
    }
  }
  useEffect(() => { load() }, [scanId])

  // 對照圖：原圖上在每個品項位置標號碼，圖片下方附號碼對照表（直式、密集的菜單也不會重疊）
  useEffect(() => {
    if (!img || !scan?.items || !canvas.current) return
    const im = new Image()
    im.onload = () => {
      const items = scan.items!
      const c = canvas.current!
      const W = im.width
      const fs = Math.max(18, Math.round(W / 34))   // 對照表字級
      const r = Math.max(14, Math.round(W / 60))    // 號碼圓圈半徑
      const lineH = fs * 1.6
      const cols = W > 900 ? 2 : 1
      const legendH = Math.ceil(items.length / cols) * lineH + fs * 1.2
      c.width = W; c.height = im.height + legendH
      const g = c.getContext('2d')!
      g.drawImage(im, 0, 0)
      const font = (px: number) => `bold ${px}px -apple-system, "PingFang TC", "Noto Sans TC", sans-serif`

      // 圖上的號碼
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = font(Math.round(r * 1.1))
      items.forEach((it, i) => {
        if (!it.box || it.box.length !== 4) return
        const [y0, x0, , x1] = it.box
        const cx = ((x0 + x1) / 2 / 1000) * W
        const cy = Math.max(r, (y0 / 1000) * im.height - r * 0.2)
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2)
        g.fillStyle = 'rgba(31,111,139,0.92)'; g.fill()
        g.lineWidth = Math.max(2, r / 6); g.strokeStyle = '#fff'; g.stroke()
        g.fillStyle = '#fff'; g.fillText(String(i + 1), cx, cy + 1)
      })

      // 下方對照表
      g.fillStyle = '#ffffff'; g.fillRect(0, im.height, W, legendH)
      g.textAlign = 'left'; g.textBaseline = 'top'; g.font = font(fs)
      const colW = W / cols
      items.forEach((it, i) => {
        const x = (i % cols) * colW + fs * 0.6
        const y = im.height + fs * 0.6 + Math.floor(i / cols) * lineH
        const price = it.price != null ? `¥${it.price.toLocaleString()}` : it.price_text || '未標價'
        let label = `${i + 1}. ${it.zh}  ${price}`
        while (g.measureText(label).width > colW - fs && label.length > 4) label = label.slice(0, -2) + '…'
        g.fillStyle = '#1d2329'; g.fillText(label, x, y)
      })
      c.toBlob((b) => setOverlay(b), 'image/jpeg', 0.9)
    }
    im.src = img
  }, [img, scan])

  async function saveToPhotos() {
    const orig = await (await fetch(img)).blob()
    const files = [new File([orig], 'menu.jpg', { type: 'image/jpeg' })]
    if (overlay) files.push(new File([overlay], 'menu-zh.jpg', { type: 'image/jpeg' }))
    if (navigator.canShare?.({ files })) {
      try { await navigator.share({ files }) } catch { /* 使用者取消 */ }
    } else {
      for (const f of files) {
        const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click()
      }
    }
  }

  const { quota } = useAiQuota()
  const out = quota?.out ?? false
  const [callErr, setCallErr] = useState(sessionStorage.getItem(`menuErr:${scanId}`) ?? '')
  async function retry() {
    setRetrying(true)
    setCallErr('')
    const { error } = await supabase.functions.invoke('menu', { body: { scan_id: scanId } })
    if (error) {
      let detail = error.message
      try { detail = (await (error as any).context?.json())?.error ?? detail } catch { /* 沒有內文 */ }
      setCallErr(detail)
      if (/quota/.test(detail)) notifyQuotaChanged()
    }
    setRetrying(false)
    load()
  }

  if (!scan) return <div className="page"><p className="muted">載入中…</p></div>
  const items = scan.items ?? []
  const otoshiLikely = items.length > 0 && !(scan.notices ?? []).some((n) => n.includes('お通し'))

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}/translate`} className="back">‹ 翻譯</Link><h1>菜單翻譯</h1></header>

      {scan.status !== 'done' && (
        <div className="card notice">
          <strong>{scan.status === 'quota_exceeded' ? `今天的免費額度用完了，${quotaResetLabel()} 恢復` : scan.status === 'failed' ? '這次辨識失敗' : '還在辨識中'}</strong>
          <p>照片已經存下來了，可以稍後再試。</p>
          {callErr && <p className="small">錯誤原因：{callErr}</p>}
          {!out && <button className="btn" disabled={retrying} onClick={retry}>{retrying ? '辨識中…' : '重新辨識'}</button>}
        </div>
      )}
      {scan.status !== 'done' && out && <QuotaOut feature="menu" />}

      {(scan.notices?.length || otoshiLikely) ? (
        <div className="card notice">
          {(scan.notices ?? []).map((n, i) => <p key={i}>• {n}</p>)}
          {otoshiLikely && <p>• 居酒屋通常會收お通し（入座小菜費，約 300 円），菜單上不一定寫。</p>}
        </div>
      ) : null}

      {items.length > 0 && (
        <div className="seg">
          <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>清單</button>
          <button className={view === 'overlay' ? 'on' : ''} onClick={() => setView('overlay')}>對照圖</button>
        </div>
      )}

      <canvas ref={canvas} className="overlay-img" style={{ display: view === 'overlay' ? 'block' : 'none' }} />
      {view === 'list' && items.map((it, i) => (
        <div key={i} className={`card menu-item ${it.confidence === '低' ? 'low' : ''}`}>
          <div className="mi-zh"><span className="mi-no">{i + 1}</span>{it.confidence === '低' && <span className="maybe">可能是</span>}{it.zh}
            {it.flags?.map((f) => <span key={f} className="flag">{f}</span>)}</div>
          <div className="mi-ja">{it.ja}</div>
          <div className="mi-price">
            {it.price != null ? `¥${it.price.toLocaleString()}` : it.price_text || '未標價'}
            <span className="muted small"> {it.unit}・{it.tax}{it.price != null && it.price_text ? `・${it.price_text}` : ''}</span>
          </div>
        </div>
      ))}
      {view === 'list' && img && items.length === 0 && scan.status === 'done' && <p className="muted">這張照片沒有辨識到菜單品項。</p>}

      {img && <button className="btn big" onClick={saveToPhotos}>存到相簿（原圖{overlay ? '＋對照圖' : ''}）</button>}
      {scan.model && <p className="muted small center-text">由 {scan.model} 辨識，僅供參考</p>}
    </div>
  )
}
