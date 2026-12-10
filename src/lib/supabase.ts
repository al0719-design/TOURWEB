import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

export const supabase = createClient(url, anonKey, {
  auth: { persistSession: true, autoRefreshToken: true },
})

/** 確保這支手機有一個匿名身分（第一次進站時建立，之後沿用）。 */
export async function ensureSession() {
  const { data } = await supabase.auth.getSession()
  if (data.session) return data.session
  const { data: signed, error } = await supabase.auth.signInAnonymously()
  if (error) throw error
  return signed.session
}

export const NAME_KEY = 'tourweb.displayName'
export const getDisplayName = () => localStorage.getItem(NAME_KEY) ?? ''
export const setDisplayName = (n: string) => localStorage.setItem(NAME_KEY, n)
