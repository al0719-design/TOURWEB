import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ensureSession, getDisplayName, setDisplayName, supabase } from '../lib/supabase'
import type { MyTrip } from '../lib/types'
import { fmtDay } from '../lib/util'
import { claimTransfer } from '../lib/transfer'

/** P1 入口：輸入名稱、創建或加入；下方列出進行中與過去的旅行 */
export default function Entry() {
  const nav = useNavigate()
  const [name, setName] = useState(getDisplayName())
  const [trips, setTrips] = useState<MyTrip[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    ;(async () => {
      try {
        const session = await ensureSession()
        const { data, error } = await supabase
          .from('trip_members')
          .select('role, trips(*)')
          .eq('user_id', session!.user.id)
          .eq('status', 'approved')
        if (error) throw error
        const list = (data ?? []).map((r: any) => ({ ...r.trips, role: r.role })) as MyTrip[]
        // 有旅行中的專案就直接進去（從設定「切換旅行」回來時帶 ?list=1 不跳轉）
        const traveling = list.find((t) => t.status === 'traveling')
        if (traveling && !location.search.includes('list=1')) {
          nav(`/trip/${traveling.id}`, { replace: true })
          return
        }
        setTrips(list)
      } catch (e: any) {
        setError(e.message ?? String(e))
        setTrips([])
      }
    })()
  }, [nav])

  const [code, setCode] = useState('')
  const [claiming, setClaiming] = useState(false)
  async function claim() {
    setClaiming(true); setError('')
    try {
      await claimTransfer(code)
      location.href = '/?list=1'
    } catch (e) {
      setError((e as Error).message)
      setClaiming(false)
    }
  }

  const go = (path: string) => {
    if (!name.trim()) return setError('請先輸入名稱')
    setDisplayName(name.trim())
    nav(path)
  }

  const active = (trips ?? []).filter((t) => t.status !== 'ended')
  const past = (trips ?? []).filter((t) => t.status === 'ended').sort((a, b) => b.start_date.localeCompare(a.start_date))

  return (
    <div className="page">
      <h1 className="brand">TOURWEB</h1>
      {/iphone|ipad|ipod/i.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches && (
        <div className="card notice">
          <strong>iPhone 請先加入主畫面</strong>
          <p>按 Safari 下方「分享」→「加入主畫面」，之後都從主畫面圖示開啟再建立或加入旅行。iPhone 的主畫面 App 和 Safari 是分開的，在 Safari 建的旅行不會出現在主畫面 App 裡。</p>
        </div>
      )}
      <label className="field">
        <span>你的名稱</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：詠晴" />
      </label>
      <div className="row2">
        <button className="btn primary big" onClick={() => go('/create')}>創建旅遊專案</button>
        <button className="btn big" onClick={() => go('/join')}>加入旅遊專案</button>
      </div>
      {error && <p className="error">{error}</p>}

      <details className="card xfer">
        <summary>換手機？用轉移碼接回原本的身分</summary>
        <p className="muted small">在舊手機（或 Safari）打開任一趟旅行的「設定 → 換手機」產生 8 碼轉移碼，輸入到這裡。</p>
        <input className="note-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="例如 ABCD 2345" autoCapitalize="characters" />
        <button className="btn primary" disabled={claiming || code.replace(/\s/g, '').length < 8} onClick={claim}>{claiming ? '接回中…' : '接回'}</button>
      </details>

      {trips === null ? (
        <p className="muted">載入中…</p>
      ) : (
        <>
          {active.length > 0 && <h2 className="section">進行中</h2>}
          {active.map((t) => <TripCard key={t.id} t={t} />)}
          {past.length > 0 && <h2 className="section">過去的旅行</h2>}
          {past.map((t) => <TripCard key={t.id} t={t} />)}
        </>
      )}
    </div>
  )
}

function TripCard({ t }: { t: MyTrip }) {
  const label = { planning: '規劃中', traveling: '旅行中', ended: '已結束' }[t.status]
  return (
    <Link to={`/trip/${t.id}`} className={`card trip ${t.status === 'ended' ? 'faded' : ''}`}>
      <div>
        <strong>{t.name}</strong>
        <div className="muted">{fmtDay(t.start_date)} – {fmtDay(t.end_date)}</div>
      </div>
      <span className="pill">{label}</span>
    </Link>
  )
}
