/**
 * 免費地理編碼（不需金鑰）：
 * 1. 日本地址 → 國土地理院地址搜尋（msearch.gsi.go.jp），日文地址最準
 * 2. 店名、景點 → OpenStreetMap Nominatim（限制每秒 1 次，只在缺座標時查一次並存回資料庫）
 * 查不到的會記在本機，避免每次打開地圖都重查。
 */
const FAIL_KEY = 'tourweb.geocodeFail'
const failed: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem(FAIL_KEY) ?? '{}') } catch { return {} } })()
const markFail = (k: string) => { failed[k] = Date.now(); try { localStorage.setItem(FAIL_KEY, JSON.stringify(failed)) } catch { /* 無痕模式 */ } }

let last = 0
async function throttle() {
  const wait = last + 1100 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  last = Date.now()
}

const inJapan = (lat: number, lng: number) => lat > 24 && lat < 46 && lng > 122 && lng < 146

async function gsi(q: string) {
  const r = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`)
  if (!r.ok) return null
  const j = await r.json()
  const c = j?.[0]?.geometry?.coordinates
  return c ? { lat: c[1] as number, lng: c[0] as number } : null
}

async function nominatim(q: string) {
  await throttle()
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=jp&accept-language=ja&q=${encodeURIComponent(q)}`)
  if (!r.ok) return null
  const j = await r.json()
  return j?.[0] ? { lat: +j[0].lat, lng: +j[0].lon } : null
}

/** 依序用地址、地點名稱、標題找座標；找不到回傳 null */
export async function geocode(p: { address?: string | null; place_name?: string | null; title?: string }) {
  const key = [p.address, p.place_name, p.title].join('|')
  if (failed[key] && Date.now() - failed[key] < 7 * 86400_000) return null
  try {
    let hit = null
    if (p.address) hit = await gsi(p.address)
    if (!hit && p.place_name) hit = await nominatim(p.place_name)
    if (!hit && p.address) hit = await nominatim(p.address)
    if (!hit && p.place_name) hit = await gsi(p.place_name)
    if (hit && inJapan(hit.lat, hit.lng)) return hit
  } catch { /* 網路錯誤：下次再試 */ return null }
  markFail(key)
  return null
}
