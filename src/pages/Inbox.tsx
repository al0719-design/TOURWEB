import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

interface Note {
  id: string
  trip_id: string | null
  kind: string
  payload: any
  read: boolean
  created_at: string
}

/** 訊息（信封）：加入申請（接受並選權限／拒絕）、成員變更、提醒 */
export default function Inbox() {
  const { tripId } = useParams()
  const [notes, setNotes] = useState<Note[]>([])
  const [pending, setPending] = useState<Set<string>>(new Set())

  async function load() {
    const [{ data }, { data: members }] = await Promise.all([
      supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('trip_members').select('user_id').eq('trip_id', tripId).eq('status', 'pending'),
    ])
    setNotes((data ?? []) as Note[])
    setPending(new Set((members ?? []).map((m) => m.user_id)))
    // 打開就算讀過
    const unread = (data ?? []).filter((n) => !n.read).map((n) => n.id)
    if (unread.length) await supabase.from('notifications').update({ read: true }).in('id', unread)
  }
  useEffect(() => { load() }, [tripId])

  async function decide(n: Note, accept: boolean, role: 'editor' | 'viewer' = 'viewer') {
    const { error } = await supabase.rpc('decide_member', {
      p_trip: n.trip_id, p_user: n.payload.user_id, p_accept: accept, p_role: role,
    })
    if (error) return alert(error.message)
    load()
  }

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}/settings`} className="back">‹ 設定</Link><h1>訊息</h1></header>
      {notes.length === 0 && <p className="muted">目前沒有訊息</p>}
      {notes.map((n) => (
        <div key={n.id} className={`card ${n.read ? '' : 'unread'}`}>
          <small className="muted">{new Date(n.created_at).toLocaleString('zh-TW')}</small>
          {n.kind === 'join_request' && (
            <>
              <p><strong>{n.payload.display_name}</strong> 申請加入這趟旅行</p>
              {pending.has(n.payload.user_id) ? (
                <div className="row3">
                  <button className="btn primary" onClick={() => decide(n, true, 'editor')}>接受・可編輯</button>
                  <button className="btn" onClick={() => decide(n, true, 'viewer')}>接受・僅檢視</button>
                  <button className="btn danger" onClick={() => decide(n, false)}>拒絕</button>
                </div>
              ) : <p className="muted small">已處理</p>}
            </>
          )}
          {n.kind === 'member_change' && (
            <p>{n.payload.accepted
              ? `你已加入旅行（${n.payload.role === 'editor' ? '可編輯' : '僅檢視'}）`
              : '你的加入申請沒有通過'}</p>
          )}
          {n.kind === 'reminder' && <p>{n.payload.text}</p>}
        </div>
      ))}
    </div>
  )
}
