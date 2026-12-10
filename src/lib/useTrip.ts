import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Role, Trip } from './types'

/** 取得旅行資料與我的權限；canEdit = 可編輯成員且旅行未結束 */
export function useTrip(tripId: string | undefined) {
  const [trip, setTrip] = useState<Trip | null>(null)
  const [role, setRole] = useState<Role | null>(null)

  useEffect(() => {
    if (!tripId) return
    ;(async () => {
      const { data: u } = await supabase.auth.getUser()
      const [{ data: t }, { data: m }] = await Promise.all([
        supabase.from('trips').select('*').eq('id', tripId).single(),
        supabase.from('trip_members').select('role').eq('trip_id', tripId).eq('user_id', u.user?.id ?? '').maybeSingle(),
      ])
      setTrip(t as Trip)
      setRole((m?.role as Role) ?? null)
    })()
  }, [tripId])

  const canEdit = !!trip && trip.status !== 'ended' && (role === 'owner' || role === 'editor')
  return { trip, role, canEdit }
}
