import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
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

  // 對照圖：原圖上在每個品項位置疊中文名與價格
  useEffect(() => {
    if (!img || !scan?.items || !canvas.current) return
    const im = new Image()
    im.onload = () => {
      const c = canvas.current!
      c.width = im.width; c.height = im.height
      const g = c.getContext('2d')!
      g.drawImage(im, 0, 0)
      const fs = Math.max(16, Math.round(im.width / 40))
      g.font = `bold ${fs}px -apple-system, "PingFang TC", "Noto Sans TC", sans-serif`
      g.textBaseline = 'top'
      for (const it of scan.items!) {
        if (!it.box || it.box.length !== 4) continue
        const [y0, x0, y1] = it.box
        const x = (x0 / 1000) * im.width, y = (y0 / 1000) * im.height, h = ((y1 - y0) / 1000) * im.height
        const label = `${it.zh}${it.price != null ? ` ¥${it.price}` : ''}`
        const w = g.measureText(label).width + fs * 0.6
        const ly = Math.max(0, y + h / 2 - fs * 0.7)
        g.fillStyle = 'rgba(31,111,139,0.88)'
        g.fillRect(x, ly, w, fs * 1.4)
        g.fillStyle = '#fff'
        g.fillText(label, x + fs * 0.3, ly + fs * 0.2)
      }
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

  const [callErr, setCallErr] = useState(sessionStorage.getItem(`menuErr:${scanId}`) ?? '')
  async function retry() {
    setRetrying(true)
    setCallErr('')
    const { error } = await supabase.functions.invoke('menu', { body: { scan_id: scanId } })
    if (error) {
      let detail = error.message
      try { detail = (await (error as any).context?.json())?.error ?? detail } catch { /* 沒有內文 */ }
      setCallErr(detail)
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
          <button className="btn" disabled={retrying} onClick={retry}>{retrying ? '辨識中…' : '重新辨識'}</button>
        </div>
      )}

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
          <div className="mi-zh">{it.confidence === '低' && <span className="maybe">可能是</span>}{it.zh}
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
