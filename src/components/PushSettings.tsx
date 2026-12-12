import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { currentSubscription, disablePush, enablePush, pushBlocker, testPush } from '../lib/push'

/** 設定頁：這台裝置的推播開關、這趟旅行要不要提醒、測試 */
export default function PushSettings({ tripId }: { tripId: string }) {
  const [on, setOn] = useState<boolean | null>(null)
  const [tripOn, setTripOn] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const blocker = pushBlocker()

  useEffect(() => {
    currentSubscription().then((s) => setOn(!!s))
    ;(async () => {
      const { data: u } = await supabase.auth.getUser()
      const { data } = await supabase.from('trip_members').select('push_enabled').eq('trip_id', tripId).eq('user_id', u.user?.id ?? '').maybeSingle()
      if (data) setTripOn(data.push_enabled)
    })()
  }, [tripId])

  async function toggle() {
    setBusy(true); setMsg('')
    try {
      if (on) { await disablePush(); setOn(false) } else { await enablePush(); setOn(true); setMsg('已開啟。可以按「傳一則測試」確認。') }
    } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  async function test() {
    setBusy(true); setMsg('')
    try { const n = await testPush(); setMsg(n ? '已送出，幾秒內會收到。' : '沒有送出：這台裝置還沒開啟通知。') }
    catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  async function setTrip(v: boolean) {
    setTripOn(v)
    await supabase.rpc('set_my_push', { p_trip: tripId, p_on: v })
  }

  return (
    <section className="card">
      <h3>通知提醒</h3>
      <ul className="plain-list small">
        <li>必辦事項：Visit Japan Web（出發前 3 天）、預辦登機開放、退稅海關確認</li>
        <li>班機起飛前 3 小時</li>
        <li>有訂位、車票的行程開始前 1 小時</li>
        <li>有人申請加入、加入申請的結果</li>
      </ul>
      {blocker && !on ? <p className="small warn-text">{blocker}</p> : (
        <>
          <label className="toggle-row"><input type="checkbox" checked={!!on} disabled={busy || on === null} onChange={toggle} /><span>這台裝置接收通知</span></label>
          <label className="toggle-row"><input type="checkbox" checked={tripOn} onChange={(e) => setTrip(e.target.checked)} /><span>這趟旅行要提醒我</span></label>
          {on && <button className="btn small" disabled={busy} onClick={test}>傳一則測試</button>}
        </>
      )}
      {msg && <p className="small">{msg}</p>}
      <p className="muted small">每台手機要各自開啟。提醒大約每 5 分鐘檢查一次，可能晚幾分鐘到。</p>
    </section>
  )
}
