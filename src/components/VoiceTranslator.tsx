import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { WavRecorder } from '../lib/wavRecorder'
import { speak } from '../lib/speak'
import { useTrip } from '../lib/useTrip'
import { km } from '../lib/geocode'
import { fmtDay, localDayOf, todayIso } from '../lib/util'
import { notifyQuotaChanged, useAiQuota } from '../lib/aiQuota'
import QuotaOut from './QuotaOut'

interface Result { source: 'zh' | 'ja'; transcript: string; translation: string; romaji: string; note: string; model?: string }
interface Rec { id: string; at: string; source_lang: 'zh' | 'ja'; source_text: string; translated_text: string; romaji: string | null; note: string | null; place: string | null }
type Mode = 'zh2ja' | 'ja2zh'
const FLIP_KEY = 'tourweb.voiceFlip'

/** 目前位置（不等太久，抓不到就算了） */
function here(): Promise<{ lat: number; lng: number } | null> {
  if (!navigator.geolocation) return Promise.resolve(null)
  return new Promise((ok) => navigator.geolocation.getCurrentPosition(
    (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null),
    { maximumAge: 5 * 60000, timeout: 4000, enableHighAccuracy: false }))
}

/**
 * 語音翻譯：上半給對方（日文）、下半給自己（中文），按住對應那一半說話，放開後翻譯並自動唸出。
 * 每句只把文字存進資料庫（時間、地點、原文、譯文），錄音翻譯完即丟棄。紀錄只有自己看得到。
 */
export default function VoiceTranslator({ tripId }: { tripId: string }) {
  const { trip, canEdit } = useTrip(tripId)
  const { quota } = useAiQuota()
  const [busyMode, setBusyMode] = useState<Mode | null>(null)
  const [recMode, setRecMode] = useState<Mode | null>(null)
  const [level, setLevel] = useState(0)
  const [last, setLast] = useState<Result | null>(null)
  const [history, setHistory] = useState<Rec[]>([])
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [big, setBig] = useState<{ text: string; romaji?: string | null; sub: string; lang: string } | null>(null)
  const [flip, setFlip] = useState(() => localStorage.getItem(FLIP_KEY) === '1')
  const [places, setPlaces] = useState<{ name: string; lat: number; lng: number; day?: string }[]>([])
  const rec = useRef<WavRecorder | null>(null)
  const pos = useRef<Promise<{ lat: number; lng: number } | null> | null>(null)
  const timer = useRef<number>()
  const out = quota?.out ?? false
  const ended = trip?.status === 'ended'

  async function loadHistory(limit = 50) {
    const { data: u } = await supabase.auth.getUser()
    const { data } = await supabase.from('voice_translations').select('id, at, source_lang, source_text, translated_text, romaji, note, place')
      .eq('trip_id', tripId).eq('user_id', u.user?.id).order('at', { ascending: false }).limit(limit + 1)
    setMore((data ?? []).length > limit)
    setHistory(((data ?? []) as Rec[]).slice(0, limit))
  }
  useEffect(() => {
    loadHistory()
    // 用來幫每句標上「在哪裡說的」：行程點與飯店
    Promise.all([
      supabase.from('itinerary_items').select('title, place_name, lat, lng, day').eq('trip_id', tripId).not('lat', 'is', null),
      supabase.from('lodgings').select('name, lat, lng').eq('trip_id', tripId).not('lat', 'is', null),
    ]).then(([a, b]) => setPlaces([
      ...(a.data ?? []).map((i: any) => ({ name: i.place_name || i.title, lat: i.lat, lng: i.lng, day: i.day })),
      ...(b.data ?? []).map((l: any) => ({ name: String(l.name).replace(/（.*?）/g, ''), lat: l.lat, lng: l.lng })),
    ]))
  }, [tripId])

  /** 500 公尺內最近的行程或飯店（今天的行程優先） */
  function placeNear(p: { lat: number; lng: number } | null) {
    if (!p) return null
    const today = todayIso()
    const c = places.map((x) => ({ x, d: km(p, x) - (x.day === today ? 0.2 : 0) })).filter((c) => c.d < 0.5).sort((a, b) => a.d - b.d)[0]
    return c?.x.name ?? null
  }

  async function begin(mode: Mode) {
    if (recMode || busyMode || out) return
    setError('')
    try {
      const r = new WavRecorder()
      r.onLevel = (v) => setLevel(v)
      await r.start()
      rec.current = r
      pos.current = here() // 邊錄邊抓位置
      setRecMode(mode)
      timer.current = window.setTimeout(() => end(mode), 60_000) // 最長 60 秒
    } catch {
      setError('沒有麥克風權限。請到手機設定允許這個 App（或 Safari）使用麥克風。')
    }
  }

  async function end(mode: Mode) {
    clearTimeout(timer.current)
    const r = rec.current
    if (!r) return
    rec.current = null
    setRecMode(null)
    const { base64, seconds } = await r.stop()
    setLevel(0)
    if (seconds < 0.6) { setError(mode === 'ja2zh' ? '短すぎます。押したまま話してください。（太短了）' : '太短了，請按住說完再放開。'); return }
    setBusyMode(mode)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('voice', { body: { trip_id: tripId, audio: base64, mime: 'audio/wav', mode } })
      if (fnErr) {
        const body = await (fnErr as any).context?.json?.().catch(() => null)
        if (body?.error === 'quota_exceeded') { notifyQuotaChanged(); return }
        throw new Error(body?.error ?? fnErr.message)
      }
      const res = data as Result
      if (!res.transcript) throw new Error(mode === 'ja2zh' ? 'もう一度お願いします。（沒聽清楚，請對方再說一次）' : '沒聽清楚，請再說一次（靠近手機、環境安靜一點）。')
      setLast(res)
      speak(res.translation, res.source === 'zh' ? 'ja-JP' : 'zh-TW')
      // 只存文字
      const p = await pos.current
      const { data: saved } = await supabase.from('voice_translations').insert({
        trip_id: tripId, source_lang: res.source, source_text: res.transcript, translated_text: res.translation,
        romaji: res.romaji || null, note: res.note || null, lat: p?.lat ?? null, lng: p?.lng ?? null, place: placeNear(p),
      }).select('id, at, source_lang, source_text, translated_text, romaji, note, place').single()
      if (saved) setHistory((h) => [saved as Rec, ...h])
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusyMode(null)
    }
  }

  async function addPhrase(r: Rec) {
    const zh = r.source_lang === 'zh' ? r.source_text : r.translated_text
    const ja = r.source_lang === 'zh' ? r.translated_text : r.source_text
    const { error } = await supabase.from('phrases').insert({ trip_id: tripId, category: '語音翻譯', zh, ja, romaji: r.romaji, sort_order: -1000 })
    alert(error ? '加入失敗：' + error.message : '已加入常用語句（在最上面，可以再編輯）')
  }
  async function remove(r: Rec) {
    if (!confirm('刪除這句紀錄？')) return
    await supabase.from('voice_translations').delete().eq('id', r.id)
    setHistory((h) => h.filter((x) => x.id !== r.id))
  }

  // 兩半各自顯示最後一句在「自己語言」的那一面
  const jaSide = last ? (last.source === 'ja' ? { main: last.transcript, sub: last.translation } : { main: last.translation, sub: last.transcript, romaji: last.romaji }) : null
  const zhSide = last ? (last.source === 'zh' ? { main: last.transcript, sub: last.translation } : { main: last.translation, sub: last.transcript }) : null

  const talk = (mode: Mode, label: string, active: string) => {
    const state = recMode === mode ? 'rec' : busyMode === mode ? 'busy' : 'idle'
    return (
      <button
        className={`talk-btn half ${state} ${out ? 'ai-off' : ''}`}
        onPointerDown={(e) => { e.preventDefault(); begin(mode) }}
        onPointerUp={() => recMode === mode && end(mode)}
        onPointerLeave={() => recMode === mode && end(mode)}
        onContextMenu={(e) => e.preventDefault()}
        disabled={out || (!!busyMode && busyMode !== mode) || (!!recMode && recMode !== mode)}
        style={{ boxShadow: state === 'rec' ? `0 0 0 ${6 + level * 30}px rgba(231,76,60,.18)` : undefined }}
      >
        {state === 'rec' ? active : state === 'busy' ? (mode === 'ja2zh' ? '翻訳中…' : '翻譯中…') : label}
      </button>
    )
  }

  const days = [...new Set(history.map((h) => localDayOf(h.at)))]

  return (
    <div>
      {out && <QuotaOut feature="voice" />}

      <div className="voice-split">
        <section className={`vs-half vs-ja ${flip ? 'flipped' : ''}`} lang="ja">
          <div className="vs-who">相手の方（日本語）</div>
          <button className="vs-text" disabled={!jaSide} onClick={() => jaSide && setBig({ text: jaSide.main, romaji: jaSide.romaji, sub: jaSide.sub, lang: 'ja-JP' })}>
            {jaSide ? <><span className="vs-main">{jaSide.main}</span>{jaSide.romaji && <span className="ph-ro">{jaSide.romaji}</span>}</>
              : <span className="muted">ボタンを押したまま日本語で話してください。離すと中国語に翻訳されます。</span>}
          </button>
          {talk('ja2zh', '押したまま話す', '離すと翻訳')}
        </section>
        <section className="vs-half vs-zh">
          <div className="vs-who">我（中文）</div>
          <button className="vs-text" disabled={!zhSide} onClick={() => zhSide && setBig({ text: zhSide.main, sub: zhSide.sub, lang: 'zh-TW' })}>
            {zhSide ? <span className="vs-main">{zhSide.main}</span>
              : <span className="muted">按住下面的按鈕說中文，放開後翻成日文並唸出來；對方說日文就請他按上半部。</span>}
          </button>
          {last?.note && <span className="small">💡 {last.note}</span>}
          {talk('zh2ja', '按住說中文', '放開送出')}
        </section>
      </div>

      {error && <p className="error">{error}</p>}
      <div className="row2 small">
        <label className="check"><input type="checkbox" checked={flip} onChange={(e) => { setFlip(e.target.checked); localStorage.setItem(FLIP_KEY, e.target.checked ? '1' : '0') }} /> 上半部倒過來（面對面時給對方看）</label>
      </div>
      <p className="muted small center">錄音只用來翻譯，不會存檔；每句的文字、時間和地點會存在下方紀錄，只有你看得到。最長 60 秒。🔊 沒聲音請關掉 iPhone 靜音模式。</p>
      {ended && <p className="muted small center">旅行已結束，新的翻譯不會再存紀錄。</p>}

      {history.length > 0 && <h2 className="section">翻譯紀錄</h2>}
      {days.map((d) => (
        <div key={d}>
          <p className="muted small">{fmtDay(d)}</p>
          {history.filter((h) => localDayOf(h.at) === d).map((r) => (
            <div key={r.id} className="card voice-res">
              <p className="muted small">
                {new Date(r.at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}
                {r.place ? ` · ${r.place}` : ''} · {r.source_lang === 'zh' ? '中文 → 日文' : '日文 → 中文'}
              </p>
              <p className="small">{r.source_text}</p>
              <p className="vr-tr" lang={r.source_lang === 'zh' ? 'ja' : 'zh-Hant'}>{r.translated_text}</p>
              {r.romaji && <p className="ph-ro">{r.romaji}</p>}
              {r.note && <p className="small">💡 {r.note}</p>}
              <div className="ph-actions">
                <button onClick={() => speak(r.translated_text, r.source_lang === 'zh' ? 'ja-JP' : 'zh-TW')} aria-label="播放">🔊</button>
                <button onClick={() => setBig(r.source_lang === 'zh'
                  ? { text: r.translated_text, romaji: r.romaji, sub: r.source_text, lang: 'ja-JP' }
                  : { text: r.translated_text, sub: r.source_text, lang: 'zh-TW' })} aria-label="放大">⛶</button>
                {canEdit && <button onClick={() => addPhrase(r)} aria-label="加入常用語句">＋常用</button>}
                <button onClick={() => remove(r)} aria-label="刪除">🗑</button>
              </div>
            </div>
          ))}
        </div>
      ))}
      {more && <button className="btn ghost" onClick={() => loadHistory(history.length + 100)}>看更早的紀錄</button>}

      {!out && (
        <div className="card muted small">
          沒網路時可以改用：<a href="https://line.me/R/ti/p/@linetcnjp" target="_blank" rel="noreferrer">LINE 中日翻譯</a>
        </div>
      )}

      {big && (
        <div className="fullscreen" onClick={() => setBig(null)}>
          <div className="fs-ja" lang={big.lang === 'ja-JP' ? 'ja' : 'zh-Hant'}>{big.text}</div>
          {big.romaji && <div className="fs-ro">{big.romaji}</div>}
          <div className="fs-zh">{big.sub}</div>
          <button className="btn" onClick={(e) => { e.stopPropagation(); speak(big.text, big.lang) }}>🔊 播放</button>
          <p className="muted small">點任意處關閉</p>
        </div>
      )}
    </div>
  )
}
