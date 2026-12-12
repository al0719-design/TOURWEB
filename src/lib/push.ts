import { supabase } from './supabase'

const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/push`
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true

/** 這台裝置能不能收推播；不能的話回傳原因 */
export function pushBlocker(): string | null {
  if (isIOS && !standalone) return 'iPhone 只有「加入主畫面」的 App 才能收通知，請從主畫面的 TOURWEB 開啟這一頁。'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return '這個瀏覽器不支援推播通知。'
  if (Notification.permission === 'denied') return '通知被關掉了。請到手機「設定 → 通知 → TOURWEB」打開。'
  return null
}

function keyBytes(b64: string) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4))
  return Uint8Array.from(s, (c) => c.charCodeAt(0))
}

export async function currentSubscription() {
  if (!('serviceWorker' in navigator)) return null
  const reg = await navigator.serviceWorker.getRegistration()
  return (await reg?.pushManager.getSubscription()) ?? null
}

/** 開啟這台裝置的通知：要權限 → 訂閱 → 存到資料庫 */
export async function enablePush() {
  const why = pushBlocker()
  if (why) throw new Error(why)
  if (await Notification.requestPermission() !== 'granted') throw new Error('沒有允許通知。')
  const reg = await navigator.serviceWorker.ready
  const { key } = await (await fetch(`${FN}/key`)).json()
  if (!key) throw new Error('伺服器還沒準備好推播（push 函式未部署？）')
  let sub = await reg.pushManager.getSubscription()
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) })
  const j = sub.toJSON()
  const { data: u } = await supabase.auth.getUser()
  const { error } = await supabase.from('push_subscriptions').upsert({
    user_id: u.user!.id, endpoint: j.endpoint!, p256dh: j.keys!.p256dh, auth: j.keys!.auth, ua: navigator.userAgent.slice(0, 200),
  }, { onConflict: 'endpoint' })
  if (error) throw error
}

export async function disablePush() {
  const sub = await currentSubscription()
  if (!sub) return
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
  await sub.unsubscribe()
}

export async function testPush() {
  const { data } = await supabase.auth.getSession()
  const r = await fetch(`${FN}/test`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.session?.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string },
  })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error ?? '測試失敗')
  return j.sent as number
}
