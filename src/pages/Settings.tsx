import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import PushSettings from '../components/PushSettings'
import { cancelTransfer, forgetLocalSession, startTransfer, transferStatus } from '../lib/transfer'
import { applyFontSize, FONT_SIZES, getFontSize } from '../lib/fontSize'
import { getTrackCfg, setTrackCfg, trackActive } from '../lib/tracker'
import AiQuota from '../components/AiQuota'
import { fmtDay } from '../lib/util'

interface Member { user_id: string; display_name: string; role: string; status: string }

const ROLE_LABEL: Record<string, string> = { owner: '創建者', editor: '可編輯', viewer: '僅檢視' }

/** 設定：字體、訊息、成員管理、緊急資訊、權限、切換旅行、結束旅行 */
export default function Settings() {
  const { tripId } = useParams()
  const nav = useNavigate()
  const { trip, role } = useTrip(tripId)
  const [font, setFont] = useState(getFontSize())
  const [unread, setUnread] = useState(0)
  const [members, setMembers] = useState<Member[]>([])
  const [perms, setPerms] = useState<Record<string, string>>({})
  const [connector, setConnector] = useState('')
  const isOwner = role === 'owner'
  const [xfer, setXfer] = useState('')
  const [xferState, setXferState] = useState('')
  const [track, setTrack] = useState(() => !!getTrackCfg(tripId!)?.on)

  function toggleTrack(on: boolean) {
    if (!trip) return
    if (!on) { setTrackCfg(tripId!, { on: false, start: trip.start_date, end: trip.end_date }); return setTrack(false) }
    if (!navigator.geolocation) return alert('這支手機不支援定位')
    // 先要一次定位權限，允許了才打開
    navigator.geolocation.getCurrentPosition(() => {
      setTrackCfg(tripId!, { on: true, start: trip.start_date, end: trip.end_date }); setTrack(true)
    }, (e) => alert(e.code === 1 ? '沒有定位權限。請到手機設定 → 隱私權與安全性 → 定位服務，允許這個 App（或 Safari）使用位置。' : '暫時抓不到位置，等一下再試。'),
    { enableHighAccuracy: true, timeout: 15000 })
  }

  async function beginXfer() {
    try { setXfer(await startTransfer()); setXferState('pending') } catch (e) { alert('產生失敗：' + (e as Error).message) }
  }
  async function stopXfer() { await cancelTransfer(); setXfer(''); setXferState('') }
  // 每 3 秒查一次是否已被新手機接走
  useEffect(() => {
    if (!xfer || xferState !== 'pending') return
    const t = setInterval(async () => {
      const st = await transferStatus(xfer)
      if (st === 'claimed') {
        clearInterval(t)
        forgetLocalSession()
        alert('已轉移到新手機，這邊會登出。')
        location.href = '/'
      } else if (st !== 'pending') { setXferState(st); clearInterval(t); cancelTransfer() }
    }, 3000)
    return () => clearInterval(t)
  }, [xfer, xferState])

  async function loadMembers() {
    const { data } = await supabase.from('trip_members').select('user_id, display_name, role, status')
      .eq('trip_id', tripId).in('status', ['approved', 'pending'])
    setMembers((data ?? []) as Member[])
  }
  useEffect(() => {
    loadMembers()
    supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('read', false)
      .then(({ count }) => setUnread(count ?? 0))
    // 權限狀態（瀏覽器支援才查得到）
    ;(async () => {
      const out: Record<string, string> = {}
      for (const [k, name] of [['geolocation', '定位'], ['camera', '相機'], ['microphone', '麥克風']] as const) {
        try { out[name] = (await navigator.permissions.query({ name: k as PermissionName })).state } catch { out[name] = 'unknown' }
      }
      out['通知'] = 'Notification' in window ? Notification.permission : 'unsupported'
      setPerms(out)
    })()
  }, [tripId])

  async function changeRole(m: Member, r: 'editor' | 'viewer') {
    await supabase.from('trip_members').update({ role: r }).eq('trip_id', tripId).eq('user_id', m.user_id)
    loadMembers()
  }
  async function removeMember(m: Member) {
    if (!confirm(`把 ${m.display_name} 移出這趟旅行？`)) return
    await supabase.from('trip_members').update({ status: 'removed' }).eq('trip_id', tripId).eq('user_id', m.user_id)
    loadMembers()
  }
  async function newConnectorKey() {
    if (connector === '' && !confirm('產生新網址後，舊的網址會立刻失效（若之前加過，要回 claude.ai 更新）。繼續？')) return
    const { data, error } = await supabase.rpc('create_connector_key')
    if (error) return alert(error.message)
    setConnector(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/mcp?key=${data}`)
  }

  async function endTrip() {
    if (!confirm('結束旅行後，所有人都不能再修改任何內容（包括日記），只能檢視與匯出。確定結束嗎？')) return
    if (!confirm('再確認一次：真的要結束這趟旅行？')) return
    const { error } = await supabase.rpc('end_trip', { p_trip: tripId })
    if (error) return alert(error.message)
    nav(`/trip/${tripId}`, { replace: true })
  }

  const permLabel = (s: string) =>
    ({ granted: '已允許', denied: '已拒絕', default: '尚未詢問', prompt: '尚未詢問', unsupported: '需從主畫面開啟' } as Record<string, string>)[s] ?? '無法偵測'

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>設定</h1></header>

      <section className="card">
        <h3>字體大小</h3>
        <div className="chips">
          {FONT_SIZES.map(([k, label]) => (
            <button key={k} className={`chip ${font === k ? 'on' : ''}`} onClick={() => { setFont(k); applyFontSize(k) }}>{label}</button>
          ))}
        </div>
      </section>

      <Link to={`/trip/${tripId}/settings/inbox`} className="card link-row">
        <span>✉ 訊息</span>{unread > 0 && <span className="badge">{unread}</span>}<span className="go">›</span>
      </Link>

      <section className="card">
        <h3>成員</h3>
        {isOwner && trip && <p className="muted small">PIN 碼：<strong className="pin-inline">{trip.pin}</strong>（給同行者在「加入旅遊專案」輸入）</p>}
        {members.map((m) => (
          <div key={m.user_id} className="member-row">
            <span>{m.display_name}</span>
            <span className="muted small">{m.status === 'pending' ? '待審核' : ROLE_LABEL[m.role]}</span>
            {isOwner && m.role !== 'owner' && m.status === 'approved' && trip?.status !== 'ended' && (
              <span className="member-actions">
                <button className="btn small" onClick={() => changeRole(m, m.role === 'editor' ? 'viewer' : 'editor')}>
                  改為{m.role === 'editor' ? '僅檢視' : '可編輯'}
                </button>
                <button className="btn small danger" onClick={() => removeMember(m)}>移除</button>
              </span>
            )}
          </div>
        ))}
      </section>

      <Link to={`/trip/${tripId}/emergency`} className="card note-sec">
        <span className="ns-icon">🆘</span>
        <span className="ns-main"><strong>緊急資訊</strong><span className="muted small">報警、駐外館處、旅平險電話，行李與班機出狀況的錦囊</span></span>
      </Link>

      <PushSettings tripId={tripId!} />

      <section className="card">
        <h3>換手機／換到主畫面 App</h3>
        <p className="muted small">在舊的這邊產生轉移碼，到新手機（或主畫面 App）的首頁輸入，就能接回同一個身分和所有旅行。10 分鐘內有效、只能用一次。</p>
        {xfer ? (
          <>
            <div className="xfer-code">{xfer.match(/.{1,4}/g)!.join(' ')}</div>
            <p className="muted small">{xferState === 'expired' ? '已過期，請重新產生。' : '等待新手機輸入中…轉移完成後這邊會自動登出。'}</p>
            <button className="btn small" onClick={stopXfer}>取消</button>
          </>
        ) : <button className="btn small" onClick={beginXfer}>產生轉移碼</button>}
      </section>

      <section className="card">
        <h3>Claude 連接器</h3>
        <p className="muted small">在 Claude App 用說的就能匯入或修改行程。網址只會顯示這一次，請直接貼到 claude.ai；網址等同你的鑰匙，不要分享給別人。</p>
        {connector ? (
          <>
            <textarea readOnly rows={3} value={connector} onFocus={(e) => e.currentTarget.select()} />
            <button className="btn small" onClick={() => navigator.clipboard?.writeText(connector)}>複製網址</button>
            <ol className="plain-list small">
              <li>用電腦或手機瀏覽器打開 claude.ai（不是 App），進入「設定 → 連接器」。</li>
              <li>選「新增自訂連接器」，名稱填 TOURWEB，網址貼上面這串，按新增。</li>
              <li>之後在 Claude App 的對話中，從「＋ → 連接器」打開 TOURWEB 就能用。</li>
            </ol>
          </>
        ) : <button className="btn small" onClick={newConnectorKey}>產生我的連接器網址</button>}
      </section>

      <section className="card">
        <h3>權限狀態</h3>
        {Object.entries(perms).map(([k, v]) => (
          <div key={k} className="member-row"><span>{k}</span><span className="muted small">{permLabel(v)}</span></div>
        ))}
        <Link to={`/trip/${tripId}/setup`} className="btn small">重新跑一次權限引導</Link>
      </section>

      {trip && trip.status !== 'ended' && (
        <section className="card">
          <h3>足跡記錄</h3>
          <label className="check"><input type="checkbox" checked={track} onChange={(e) => toggleTrack(e.target.checked)} /> 開著網站時記錄我的足跡</label>
          <p className="muted small">
            只在旅行期間（{fmtDay(trip.start_date)}–{fmtDay(trip.end_date)}）、網站開在畫面上時記錄，關掉螢幕或切到別的 App 就會停；
            足跡會畫在地圖上，同行成員也看得到。要完整的足跡，旅行後可以在地圖頁匯入 Google 時間軸。
            {track && !trackActive(getTrackCfg(tripId!)) && ' 現在還不是旅行期間，出發後會自動開始。'}
          </p>
        </section>
      )}

      <AiQuota />

      <Link to={`/trip/${tripId}/settings/templates`} className="card note-sec">
        <span className="ns-icon">📋</span>
        <span className="ns-main"><strong>必辦事項範本</strong><span className="muted small">Visit Japan Web、預辦登機、退稅確認，可新增自己的</span></span>
      </Link>
      <Link to={`/trip/${tripId}/settings/export`} className="card note-sec">
        <span className="ns-icon">⬇️</span>
        <span className="ns-main"><strong>匯出資料</strong><span className="muted small">行程、班機飯店、記帳明細、菜單翻譯、日記、足跡（Excel）</span></span>
      </Link>

      <Link to="/?list=1" className="btn big">切換旅行</Link>
      <p className="muted small version">版本 {__BUILD__}</p>
      {isOwner && trip?.status !== 'ended' && (
        <button className="btn big end-trip" onClick={endTrip}>結束旅行</button>
      )}
    </div>
  )
}
