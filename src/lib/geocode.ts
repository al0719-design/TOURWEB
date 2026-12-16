/**
 * 免費地理編碼（不需金鑰）：
 * 1. 日本地址 → 國土地理院地址搜尋（msearch.gsi.go.jp），日文地址最準
 * 2. 店名、景點 → OpenStreetMap Nominatim（限制每秒 1 次，只在缺座標時查一次並存回資料庫）
 * 查不到的會記在本機，避免每次打開地圖都重查。
 *
 * 為了不定位到錯的地方：
 * - 排除「整條鐵路／道路／河川」這類線狀結果（例如查「博多駅」卻回傳 JR 鹿兒島本線，座標會落在線的中間）
 * - 有參考點（前一個行程或當晚飯店）時，從多筆結果挑最近的；離參考點超過 150 公里的不要（例如京都也有「小倉駅」）
 */
const FAIL_KEY = 'tourweb.geocodeFail'
const failed: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem(FAIL_KEY) ?? '{}') } catch { return {} } })()
const markFail = (k: string) => { failed[k] = Date.now(); try { localStorage.setItem(FAIL_KEY, JSON.stringify(failed)) } catch { /* 無痕模式 */ } }

export interface LatLng { lat: number; lng: number }

let last = 0
async function throttle() {
  const wait = last + 1100 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  last = Date.now()
}

const inJapan = (lat: number, lng: number) => lat > 24 && lat < 46 && lng > 122 && lng < 146
export const MAX_FROM_NEAR_KM = 150

export function km(a: LatLng, b: LatLng) {
  const r = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

/** 地址欄常混進電話、入住時間：只取第一段，去掉郵遞區號 */
export function cleanAddress(a: string | null | undefined) {
  if (!a) return null
  const s = a.split(/[｜|\n]/)[0].replace(/〒?\s*\d{3}-?\d{4}/, '').trim()
  return s || null
}

/** 多筆候選中挑一個：沒參考點就拿第一筆；有參考點就挑最近、且在 150 公里內的 */
function pick(cands: LatLng[], near?: LatLng | null) {
  const ok = cands.filter((c) => inJapan(c.lat, c.lng))
  if (!near) return ok[0] ?? null
  const best = ok.map((c) => ({ c, d: km(c, near) })).sort((a, b) => a.d - b.d)[0]
  return best && best.d <= MAX_FROM_NEAR_KM ? best.c : null
}

async function gsi(q: string, near?: LatLng | null) {
  const r = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`)
  if (!r.ok) return null
  const j = await r.json()
  const cands: LatLng[] = (j ?? []).slice(0, 20).map((x: any) => ({ lat: x.geometry.coordinates[1], lng: x.geometry.coordinates[0] }))
  return pick(cands, near)
}

// 線狀或範圍很大的地物：鐵路線、路線關係、道路、河川、行政區界
const LINEAR = new Set(['railway:rail', 'railway:subway', 'railway:light_rail', 'railway:narrow_gauge', 'railway:monorail', 'railway:tram'])
const BAD_CLASS = new Set(['route', 'highway', 'waterway', 'boundary'])

async function nominatim(q: string, near?: LatLng | null) {
  await throttle()
  const vb = near ? `&viewbox=${near.lng - 1},${near.lat + 1},${near.lng + 1},${near.lat - 1}` : ''
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=8&countrycodes=jp&accept-language=ja${vb}&q=${encodeURIComponent(q)}`)
  if (!r.ok) return null
  const j: any[] = await r.json()
  const cands = (j ?? []).filter((x) => {
    if (LINEAR.has(`${x.class}:${x.type}`) || BAD_CLASS.has(x.class)) return false
    // 範圍超過約 8 公里的（整條線、整個市町村）不當作地點
    const [s, n, w, e] = (x.boundingbox ?? []).map(Number)
    return !(n - s > 0.08 || e - w > 0.08)
  }).map((x) => ({ lat: +x.lat, lng: +x.lon }))
  return pick(cands, near)
}

/** 依序用地址、地點名稱找座標；找不到回傳 null。near：參考點（前一個行程或當晚飯店）；force：忽略「找不到」的快取 */
export async function geocode(p: { address?: string | null; place_name?: string | null; title?: string }, near?: LatLng | null, force = false) {
  const address = cleanAddress(p.address)
  const key = [address, p.place_name, near ? `${near.lat.toFixed(1)},${near.lng.toFixed(1)}` : ''].join('|')
  if (!force && failed[key] && Date.now() - failed[key] < 7 * 86400_000) return null
  try {
    let hit = null
    if (address) hit = await gsi(address, near)
    if (!hit && p.place_name) hit = await nominatim(p.place_name, near)
    if (!hit && address) hit = await nominatim(address, near)
    if (!hit && p.place_name) hit = await gsi(p.place_name, near)
    if (hit) return hit
  } catch { /* 網路錯誤：下次再試 */ return null }
  markFail(key)
  return null
}
