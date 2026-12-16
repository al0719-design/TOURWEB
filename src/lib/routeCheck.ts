/**
 * 找出「位置可能不對」的行程點：
 * - 一天裡前後兩站都很近、只有它跑到 30 公里外（路線突然折出去又折回來）
 * - 只有一側有鄰居（當天第一或最後一站），卻離鄰居和當晚飯店都超過 150 公里
 * - 離這趟旅行所有飯店都超過 300 公里
 * 這些點先不畫進路線，並用前後行程當參考重新定位。
 */
import { km, MAX_FROM_NEAR_KM, type LatLng } from './geocode'

interface Pt { id: string; day: string; lat: number | null; lng: number | null; start_time: string | null; sort_order: number }
interface Lodge { id: string; check_in: string; check_out: string; lat: number | null; lng: number | null }

const has = <T extends { lat: number | null; lng: number | null }>(p: T): p is T & LatLng => p.lat != null && p.lng != null
export const byTime = <T extends { start_time: string | null; sort_order: number }>(a: T, b: T) =>
  (a.start_time ?? '99').localeCompare(b.start_time ?? '99') || a.sort_order - b.sort_order

/** 當晚住的飯店；回程那天用退房的飯店 */
export function lodgingFor<L extends Lodge>(day: string, lodgings: L[]) {
  return lodgings.find((l) => l.check_in <= day && day < l.check_out) ?? lodgings.find((l) => l.check_out === day)
}

export function findSuspects(items: Pt[], lodgings: Lodge[]): Set<string> {
  const out = new Set<string>()
  const homes = lodgings.filter(has)
  const days = [...new Set(items.map((i) => i.day))]
  for (const d of days) {
    const list = items.filter((i) => i.day === d && has(i)).sort(byTime) as (Pt & LatLng)[]
    const home = lodgingFor(d, lodgings)
    const anchor: LatLng | null = home && has(home) ? home : null
    list.forEach((cur, n) => {
      const prev = list[n - 1], next = list[n + 1]
      if (prev && next) {
        const a = km(prev, cur), b = km(cur, next), c = km(prev, next)
        if (a > 30 && b > 30 && c < Math.min(a, b) / 3) out.add(cur.id)
      } else if (prev || next) {
        const nb = (prev ?? next)!
        if (km(cur, nb) > MAX_FROM_NEAR_KM && (!anchor || km(cur, anchor) > MAX_FROM_NEAR_KM)) out.add(cur.id)
      } else if (anchor && km(cur, anchor) > MAX_FROM_NEAR_KM) out.add(cur.id)
    })
  }
  if (homes.length) for (const i of items) if (has(i) && Math.min(...homes.map((h) => km(i, h))) > 300) out.add(i.id)
  return out
}

/** 離所有行程點都超過 300 公里的飯店（例如地址查錯） */
export function suspectLodgings(items: Pt[], lodgings: Lodge[]) {
  const pts = items.filter(has)
  if (pts.length < 3) return new Set<string>()
  return new Set(lodgings.filter(has).filter((l) => Math.min(...pts.map((p) => km(p, l))) > 300).map((l) => l.id))
}
