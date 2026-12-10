import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ensureSession, getDisplayName, supabase } from '../lib/supabase'
import { fmtDay } from '../lib/util'

/** P3 加入專案：輸入 PIN → 確認旅行名稱與日期 → 送出申請 */
export default function JoinTrip() {
  const nav = useNavigate()
  const [pin, setPin] = useState('')
  const [found, setFound] = useState<{ trip_id: string; name: string; start_date: string; end_date: string } | null>(null)
  const [error, setError] = useState('')

  async function lookup() {
    setError('')
    await ensureSession()
    const { data, error } = await supabase.rpc('peek_trip', { p_pin: pin })
    if (error) return setError(error.message)
    if (!data?.length) return setError('找不到這個 PIN 碼，或旅行已結束')
    setFound(data[0])
  }

  async function join() {
    const { data, error } = await supabase.rpc('request_join', { p_pin: pin, p_display_name: getDisplayName() })
    if (error) return setError(error.message)
    nav(`/join/waiting?trip=${data}`)
  }

  return (
    <div className="page">
      <header className="topbar"><Link to="/" className="back">‹ 返回</Link><h1>加入旅遊專案</h1></header>
      <label className="field"><span>PIN 碼</span>
        <input inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></label>
      {!found ? (
        <button className="btn primary big" disabled={pin.length !== 6} onClick={lookup}>查詢</button>
      ) : (
        <div className="card">
          <strong>{found.name}</strong>
          <div className="muted">{fmtDay(found.start_date)} – {fmtDay(found.end_date)}</div>
          <button className="btn primary big" onClick={join}>送出加入申請</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
