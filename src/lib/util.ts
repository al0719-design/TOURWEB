/** Google Maps 導航連結：不帶出發地，Google Maps 會以使用者目前位置為起點。 */
export function navUrl(p: { place_name?: string | null; address?: string | null; lat?: number | null; lng?: number | null; title?: string }) {
  const dest =
    p.lat != null && p.lng != null ? `${p.lat},${p.lng}` : p.address || p.place_name || p.title || ''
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
