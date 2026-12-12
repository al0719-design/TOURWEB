import { supabase } from './supabase'

/**
 * 裝置轉移：舊手機把目前身分的 refresh token 暫存到伺服器，換成 8 碼轉移碼；
 * 新手機輸入轉移碼後用那組 token 接回同一個身分。
 * 為了避免兩支手機同時用同一組 token（會被 Supabase 判定為重複使用而整個登出），
 * 產生轉移碼前先換一組新 token 並停止自動更新；被接走後舊手機直接清掉本機登入資料。
 */
export async function startTransfer(): Promise<string> {
  const { data, error } = await supabase.auth.refreshSession()
  if (error || !data.session) throw error ?? new Error('目前沒有登入')
  await supabase.auth.stopAutoRefresh()
  const { data: code, error: e2 } = await supabase.rpc('create_transfer_code', { p_refresh: data.session.refresh_token })
  if (e2) { await supabase.auth.startAutoRefresh(); throw e2 }
  return code as string
}

export async function transferStatus(code: string): Promise<string> {
  const { data } = await supabase.rpc('transfer_status', { p_code: code })
  return (data as string) ?? 'cancelled'
}

export async function cancelTransfer() {
  await supabase.rpc('cancel_transfer_code')
  await supabase.auth.startAutoRefresh()
}

/** 舊手機：身分已轉走，清掉本機登入資料（不呼叫伺服器登出，否則新手機也會被登出） */
export function forgetLocalSession() {
  for (const k of Object.keys(localStorage)) if (k.startsWith('sb-') && k.endsWith('-auth-token')) localStorage.removeItem(k)
}

/** 新手機：輸入轉移碼接回身分 */
export async function claimTransfer(code: string) {
  const { data: token, error } = await supabase.rpc('claim_transfer_code', { p_code: code })
  if (error) throw error
  if (!token) throw new Error('轉移碼錯誤、已使用或已過期（10 分鐘內有效），請在舊手機重新產生')
  const { error: e2 } = await supabase.auth.refreshSession({ refresh_token: token as string })
  if (e2) throw e2
}
