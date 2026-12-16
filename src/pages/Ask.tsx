import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { notifyQuotaChanged, useAiQuota } from '../lib/aiQuota'
import QuotaOut from '../components/QuotaOut'
import { quotaResetLabel } from '../lib/image'

interface Msg { id: string; role: 'user' | 'model'; content: string; sources?: { title: string; url: string }[] | null }

const QUICK = [
  '今天的行程怎麼走最順？',
  '明天要注意什麼？',
  '附近有什麼好吃的？',
  '退稅要怎麼辦？',
  '下雨的話有什麼室內行程？',
]

/** 把 AI 回答裡的 **粗體** 與條列轉成畫面元素（不解析 HTML，避免注入） */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split('\n').map((line, i) => {
        const bullet = /^\s*([-*•]|\d+\.)\s+/.test(line)
        const body = line.replace(/^\s*[-*•]\s+/, '')
        const parts = body.split(/(\*\*[^*]+\*\*)/g).map((p, j) =>
          p.startsWith('**') && p.endsWith('**') ? <strong key={j}>{p.slice(2, -2)}</strong> : <span key={j}>{p.replace(/^#+\s*/, '')}</span>)
        return line.trim() === '' ? <div key={i} className="ai-gap" /> : <div key={i} className={bullet ? 'ai-li' : ''}>{parts}</div>
      })}
    </>
  )
}

/** 站內 AI 問答：根據這趟旅行的資料回答；對話只有自己看得到 */
export default function Ask() {
  const { quota } = useAiQuota()
  const out = quota?.out ?? false
  const { tripId } = useParams()
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [useLoc, setUseLoc] = useState(false)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    supabase.from('ai_messages').select('id, role, content, sources').eq('trip_id', tripId).order('created_at')
      .then(({ data }) => setMsgs((data ?? []) as Msg[]))
  }, [tripId])
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs, busy])

  const position = () => new Promise<GeolocationPosition | null>((res) =>
    navigator.geolocation ? navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: 8000, maximumAge: 60000 }) : res(null))

  async function ask(text: string) {
    const question = text.trim()
    if (!question || busy) return
    setBusy(true); setError(''); setQ('')
    setMsgs((m) => [...m, { id: 'tmp' + Date.now(), role: 'user', content: question }])
    try {
      const needLoc = useLoc || /附近|這裡|走過去|最近的/.test(question)
      const pos = needLoc ? await position() : null
      const { data, error: fnErr } = await supabase.functions.invoke('ask', {
        body: { trip_id: tripId, question, ...(pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : {}) },
      })
      if (fnErr) {
        const body = await (fnErr as any).context?.json?.().catch(() => null)
        if (body?.error === 'quota_exceeded') { notifyQuotaChanged(); throw new Error(`今天的免費額度用完了，${quotaResetLabel()} 重置。可以先在 Claude App 問。`) }
        throw new Error(body?.error ?? fnErr.message)
      }
      setMsgs((m) => [...m, { id: data.id, role: 'model', content: data.answer, sources: data.sources }])
    } catch (e) {
      setError((e as Error).message)
      setMsgs((m) => m.slice(0, -1)); setQ(question)
    } finally { setBusy(false) }
  }

  async function clear() {
    if (!confirm('清除你和 AI 的所有對話？')) return
    await supabase.from('ai_messages').delete().eq('trip_id', tripId)
    setMsgs([])
  }

  return (
    <div className="page ai-page">
      <header className="topbar">
        <Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>AI 問問題</h1>
        {msgs.length > 0 && <button className="btn small push-right" onClick={clear}>清除</button>}
      </header>

      {msgs.length === 0 && (
        <div className="card">
          <p className="small">我看得到這趟旅行的行程、班機、飯店、必辦事項和旅遊資料，可以問我怎麼走、吃什麼、要注意什麼。</p>
          <p className="muted small">用 Gemini 免費額度，對話只有你自己看得到。它不能上網查即時資訊（營業時間、票價請再確認）。要修改行程請到 Claude 用 TOURWEB 連接器。</p>
        </div>
      )}

      <div className="ai-list">
        {msgs.map((m) => (
          <div key={m.id} className={`ai-msg ${m.role}`}>
            {m.role === 'model' ? <Rich text={m.content} /> : m.content}
            {m.sources && m.sources.length > 0 && (
              <div className="ai-src">參考：{m.sources.map((s, i) => <a key={i} href={s.url} target="_blank" rel="noreferrer">{s.title || '來源'}</a>)}</div>
            )}
          </div>
        ))}
        {busy && <div className="ai-msg model muted">想一下…</div>}
        <div ref={end} />
      </div>
      {error && !out && <p className="error">{error}</p>}
      {out && <QuotaOut feature="ask" />}

      <div className="ai-input">
        <div className="chips">{QUICK.map((t) => <button key={t} className="chip" disabled={busy || out} onClick={() => ask(t)}>{t}</button>)}</div>
        <div className="ai-row">
          <textarea rows={2} disabled={out} value={q} onChange={(e) => setQ(e.target.value)} placeholder={out ? '今日免費額度已用完' : '輸入問題…'}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(q) } }} />
          <button className={`btn primary ${out ? 'ai-off' : ''}`} disabled={busy || out || !q.trim()} onClick={() => ask(q)}>送出</button>
        </div>
        <label className="toggle-row small"><input type="checkbox" checked={useLoc} onChange={(e) => setUseLoc(e.target.checked)} /> 附上我現在的位置（問「附近」時會自動附上）</label>
      </div>
    </div>
  )
}
