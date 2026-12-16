/**
 * Google Maps 導航連結：不帶出發地，Google Maps 會以使用者目前位置為起點。
 * 先用店名／站名（Google 自己找最準），再用地址，最後才用網站自動找到的座標（可能不準）。
 */
export function navUrl(p: { place_name?: string | null; address?: string | null; lat?: number | null; lng?: number | null; title?: string }) {
  const addr = p.address?.split(/[｜|\n]/)[0].trim()
  const dest = p.place_name || addr || (p.lat != null && p.lng != null ? `${p.lat},${p.lng}` : p.title || '')
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=transit`
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六']

/** 2026-12-27 → 12/27（日） */
export function fmtDay(iso: string) {
  const d = new Date(iso + 'T00:00:00')
  return `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`
}

/** 用本地日期組字串（toISOString 是 UTC，台灣時區會差一天） */
const localIso = (x: Date) =>
  `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`

export function daysBetween(start: string, end: string): string[] {
  const out: string[] = []
  const d = new Date(start + 'T00:00:00')
  const e = new Date(end + 'T00:00:00')
  while (d <= e) {
    out.push(localIso(d))
    d.setDate(d.getDate() + 1)
  }
  return out
}

export const todayIso = () => localIso(new Date())

export const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '')

/** timestamptz 字串 → 使用者手機所在時區的日期（YYYY-MM-DD） */
export const localDayOf = (ts: string) => localIso(new Date(ts))

/** 依指定時區顯示時間，例如 fmtTimeIn('2026-12-26T02:05:00Z', 'Asia/Taipei') → 12/26 10:05 */
export function fmtTimeIn(ts: string, tz: string) {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: tz, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(ts))
}

/** datetime-local 的值（當地時間）＋時區 → UTC ISO 字串；台灣 +08、日本 +09 */
export const TZ_OFFSET: Record<string, string> = { 'Asia/Taipei': '+08:00', 'Asia/Tokyo': '+09:00' }
export const localToIso = (v: string, tz: string) => new Date(`${v}:00${TZ_OFFSET[tz]}`).toISOString()

/** UTC ISO → 指定時區的 datetime-local 值 */
export function isoToLocalInput(ts: string, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]),
  )
  return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`
}
