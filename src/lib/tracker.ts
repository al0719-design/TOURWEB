/**
 * 開著網站時記錄足跡
 * - 只在使用者於設定打開、旅行期間（出發日到回程日）、網站在前景時記錄
 * - 移動 50 公尺以上，或隔 10 分鐘，才存一點；誤差大於 150 公尺的點不要
 * - 沒網路時先存在手機，恢復連線後補上傳
 * 網頁無法在背景或螢幕關閉時定位，所以這是「開著才記」；完整足跡請在旅行後匯入 Google 時間軸。
 */
import { supabase } from './supabase'
import { distM } from './googleImport'
import { todayIso } from './util'

interface Cfg { on: boolean; start: string; end: string }
interface Pt { trip_id: string; at: string; lat: number; lng: number; accuracy: number }

const cfgKey = (tripId: string) => `tourweb.track.${tripId}`
const QUEUE = 'tourweb.trackQueue'
const LAST = 'tourweb.trackLast'

export function getTrackCfg(tripId: string): Cfg | null {
  try { return JSON.parse(localStorage.getItem(cfgKey(tripId)) ?? 'null') } catch { return null }
}
export function setTrackCfg(tripId: string, cfg: Cfg) {
  localStorage.setItem(cfgKey(tripId), JSON.stringify(cfg))
  window.dispatchEvent(new Event('tourweb-track-cfg'))
}
export const trackActive = (cfg: Cfg | null) => !!cfg?.on && todayIso() >= cfg.start && todayIso() <= cfg.end

const readQueue = (): Pt[] => { try { return JSON.parse(localStorage.getItem(QUEUE) ?? '[]') } catch { return [] } }
const writeQueue = (q: Pt[]) => { try { localStorage.setItem(QUEUE, JSON.stringify(q.slice(-3000))) } catch { /* 滿了就算了 */ } }

let flushing = false
export async function flushTrackQueue() {
  if (flushing || !navigator.onLine) return
  const q = readQueue()
  if (!q.length) return
  flushing = true
  try {
    const { data: u } = await supabase.auth.getUser()
    if (!u.user) return
    for (let i = 0; i < q.length; i += 200) {
      const { error } = await supabase.from('track_points').upsert(
        q.slice(i, i + 200).map((p) => ({ ...p, user_id: u.user!.id, source: 'web', kind: 'point' })),
        { onConflict: 'trip_id,user_id,source,at', ignoreDuplicates: true })
      // 旅行已結束或沒權限：丟掉，不要一直重試
      if (error && !/row-level security|violates/i.test(error.message)) return
    }
    writeQueue(readQueue().slice(q.length))
  } finally { flushing = false }
}

/** 收到新位置時判斷要不要記 */
export function recordPosition(tripId: string, p: GeolocationPosition) {
  const { latitude: lat, longitude: lng, accuracy } = p.coords
  if (accuracy > 150) return
  let last: { lat: number; lng: number; t: number } | null = null
  try { last = JSON.parse(localStorage.getItem(LAST) ?? 'null') } catch { /* 無 */ }
  const now = p.timestamp || Date.now()
  if (last && distM(last, { lat, lng }) < 50 && now - last.t < 600000) return
  localStorage.setItem(LAST, JSON.stringify({ lat, lng, t: now }))
  writeQueue([...readQueue(), { trip_id: tripId, at: new Date(now).toISOString(), lat, lng, accuracy: Math.round(accuracy) }])
  flushTrackQueue()
}
