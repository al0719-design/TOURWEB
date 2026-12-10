import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

/** 等待創建者同意；同意後自動進入權限設定 */
export default function Waiting() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const tripId = params.get('trip')

  useEffect(() => {
    if (!tripId) return
    const check = async () => {
      const { data: u } = await supabase.auth.getUser()
      const { data } = await supabase
        .from('trip_members').select('status')
        .eq('trip_id', tripId).eq('user_id', u.user?.id ?? '').maybeSingle()
      if (data?.status === 'approved') nav(`/trip/${tripId}/setup`, { replace: true })
    }
    check()
    const ch = supabase
      .channel('waiting')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'trip_members', filter: `trip_id=eq.${tripId}` }, check)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tripId, nav])

  return (
    <div className="page center">
      <h1>等待創建者同意</h1>
      <p className="muted">創建者同意後會自動進入，不用重新整理。</p>
    </div>
  )
}
