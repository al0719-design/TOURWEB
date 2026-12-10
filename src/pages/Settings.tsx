import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { applyFontSize, FONT_SIZES, getFontSize } from '../lib/fontSize'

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
  const isOwner = role === 'owner'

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

      <section className="card">
        <h3>緊急資訊</h3>
        <ul className="plain-list">
          <li>警察：<a href="tel:110">110</a></li>
          <li>救護車、消防：<a href="tel:119">119</a></li>
          <li>台北駐大阪經濟文化辦事處福岡分處 急難救助（24 小時，日本境內撥打）：<a href="tel:09019229740">090-1922-9740</a>
            <br /><small className="muted">僅限車禍、搶劫、危及生命等緊急情況；一般護照簽證事項請於上班時間洽辦公室。</small>
            <br /><a className="small" href="https://roc-taiwan.org/jpfuk/post/4377.html" target="_blank" rel="noreferrer">官方公告 ↗</a></li>
        </ul>
        <p className="muted small">旅平險電話與「飛行事件對策」（行李破損、遺失的處理步驟）即將加入。</p>
      </section>

      <section className="card">
        <h3>權限狀態</h3>
        {Object.entries(perms).map(([k, v]) => (
          <div key={k} className="member-row"><span>{k}</span><span className="muted small">{permLabel(v)}</span></div>
        ))}
        <Link to={`/trip/${tripId}/setup`} className="btn small">重新跑一次權限引導</Link>
      </section>

      <section className="card muted small">
        即將加入：時間提醒、匯率、離線下載、裝置轉移碼、Claude 連接器、AI 額度、必辦事項範本、匯出資料。
      </section>

      <Link to="/?list=1" className="btn big">切換旅行</Link>
      {isOwner && trip?.status !== 'ended' && (
        <button className="btn big end-trip" onClick={endTrip}>結束旅行</button>
      )}
    </div>
  )
}
