import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { WavRecorder } from '../lib/wavRecorder'
import { quotaResetLabel } from '../lib/image'

interface Result { source: 'zh' | 'ja'; transcript: string; translation: string; romaji: string; note: string; model?: string }
type Mode = 'zh2ja' | 'ja2zh'

function speak(text: string, lang: string) {
  const u = new SpeechSynthesisUtterance(text)
  u.lang = lang; u.rate = 0.95
  speechSynthesis.cancel(); speechSynthesis.speak(u)
}

/** 語音翻譯：按住說話，放開送出；結果只在這次畫面上，不存錄音也不存紀錄 */
export default function VoiceTranslator({ tripId }: { tripId: string }) {
  const [mode, setMode] = useState<Mode>('zh2ja')
  const [state, setState] = useState<'idle' | 'rec' | 'busy'>('idle')
  const [level, setLevel] = useState(0)
  const [results, setResults] = useState<Result[]>([])
  const [error, setError] = useState('')
  const [big, setBig] = useState<Result | null>(null)
  const rec = useRef<WavRecorder | null>(null)
  const startedAt = useRef(0)
  const timer = useRef<number>()

  async function begin() {
    if (state !== 'idle') return
    setError('')
    try {
      const r = new WavRecorder()
      r.onLevel = (v) => setLevel(v)
      await r.start()
      rec.current = r
      startedAt.current = Date.now()
      setState('rec')
      timer.current = window.setTimeout(() => end(), 60_000) // 最長 60 秒
    } catch {
      setError('沒有麥克風權限。請到手機設定允許這個 App（或 Safari）使用麥克風。')
    }
  }

  async function end() {
    clearTimeout(timer.current)
    const r = rec.current
    if (!r) return
    rec.current = null
    const { base64, seconds } = await r.stop()
    setLevel(0)
    if (seconds < 0.6) { setState('idle'); setError('太短了，請按住說完再放開。'); return }
    setState('busy')
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('voice', { body: { trip_id: tripId, audio: base64, mime: 'audio/wav', mode } })
      if (fnErr) {
        const body = await (fnErr as any).context?.json?.().catch(() => null)
        if (body?.error === 'quota_exceeded') throw new Error(`今天的免費額度用完了，${quotaResetLabel()} 會重置。可以先用 LINE 的翻譯。`)
        throw new Error(body?.error ?? fnErr.message)
      }
      const res = data as Result
      if (!res.transcript) throw new Error('沒聽清楚，請再說一次（靠近手機、環境安靜一點）。')
      setResults((l) => [res, ...l].slice(0, 20))
      if (res.source === 'zh') setBig(res) // 中文翻日文：直接放大給對方看
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setState('idle')
    }
  }

  return (
    <div>
      <div className="seg">
        <button className={mode === 'zh2ja' ? 'on' : ''} onClick={() => setMode('zh2ja')}>我說中文 → 日文</button>
        <button className={mode === 'ja2zh' ? 'on' : ''} onClick={() => setMode('ja2zh')}>對方說日文 → 中文</button>
      </div>

      <button
        className={`talk-btn ${state}`}
        onPointerDown={(e) => { e.preventDefault(); begin() }}
        onPointerUp={() => state === 'rec' && end()}
        onPointerLeave={() => state === 'rec' && end()}
        onContextMenu={(e) => e.preventDefault()}
        disabled={state === 'busy'}
        style={{ boxShadow: state === 'rec' ? `0 0 0 ${8 + level * 40}px rgba(231,76,60,.18)` : undefined }}
      >
        {state === 'rec' ? '放開送出' : state === 'busy' ? '翻譯中…' : '按住說話'}
      </button>
      <p className="muted small center">錄音只用來翻譯，不會存檔。最長 60 秒。</p>
      {error && <p className="error">{error}</p>}

      {results.map((r, i) => (
        <div key={i} className="card voice-res">
          <p className="muted small">{r.source === 'zh' ? '中文' : '日文'}：{r.transcript}</p>
          <p className="vr-tr" lang={r.source === 'zh' ? 'ja' : 'zh-Hant'}>{r.translation}</p>
          {r.romaji && <p className="ph-ro">{r.romaji}</p>}
          {r.note && <p className="small">💡 {r.note}</p>}
          <div className="ph-actions">
            <button onClick={() => speak(r.translation, r.source === 'zh' ? 'ja-JP' : 'zh-TW')} aria-label="播放">🔊</button>
            <button onClick={() => setBig(r)} aria-label="放大">⛶</button>
          </div>
        </div>
      ))}

      <div className="card muted small">
        額度用完或沒網路時可以改用：
        <a href="https://line.me/R/ti/p/@linetcnjp" target="_blank" rel="noreferrer"> LINE 中日翻譯</a>
      </div>

      {big && (
        <div className="fullscreen" onClick={() => setBig(null)}>
          <div className="fs-ja">{big.translation}</div>
          {big.romaji && <div className="fs-ro">{big.romaji}</div>}
          <div className="fs-zh">{big.transcript}</div>
          <button className="btn" onClick={(e) => { e.stopPropagation(); speak(big.translation, big.source === 'zh' ? 'ja-JP' : 'zh-TW') }}>🔊 播放</button>
          <p className="muted small">點任意處關閉</p>
        </div>
      )}
    </div>
  )
}
