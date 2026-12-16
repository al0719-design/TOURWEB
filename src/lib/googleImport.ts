/**
 * 解析 Google 匯出的檔案（全部在手機上處理，不上傳原始檔）
 * - 收藏清單：Google Takeout「已儲存」的 CSV（每個清單一個檔），或「已加星號的地點」Saved Places.json
 * - 時間軸：手機 Google 地圖匯出的 Timeline.json（Android 與 iPhone 格式不同），
 *   以及舊版 Takeout 的 Records.json、Semantic Location History 每月檔
 */

export interface ImportedPlace {
  name: string; address: string | null; lat: number | null; lng: number | null
  note: string | null; url: string | null; list_name: string; source: 'google_list' | 'google_starred'; dedupe_key: string
}
export interface TrackPoint { at: string; lat: number; lng: number; kind: 'point' | 'visit'; place?: string | null; accuracy?: number | null }

// ---------- 共用 ----------

/** 從 Google 地圖網址抓座標：@lat,lng、!3d…!4d…、?q=lat,lng */
export function coordsFromUrl(url: string | null | undefined): { lat: number; lng: number } | null {
  if (!url) return null
  const pats = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),(-?\d+\.\d+)/, /[?&](?:q|query|ll|destination)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i]
  for (const p of pats) {
    const m = url.match(p)
    if (m) { const lat = +m[1], lng = +m[2]; if (valid(lat, lng)) return { lat, lng } }
  }
  return null
}
const valid = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)

/** "33.5902°, 130.4207°"、"geo:33.59,130.42"、"33.59,130.42" → 座標 */
function parseLatLng(s: unknown): { lat: number; lng: number } | null {
  if (typeof s !== 'string') return null
  const m = s.match(/(-?\d+(?:\.\d+)?)\D+?(-?\d+(?:\.\d+)?)/)
  if (!m) return null
  const lat = +m[1], lng = +m[2]
  return valid(lat, lng) ? { lat, lng } : null
}
const e7 = (o: any, a = 'latitudeE7', b = 'longitudeE7') => {
  if (o?.[a] == null || o?.[b] == null) return null
  const lat = o[a] / 1e7, lng = o[b] / 1e7
  return valid(lat, lng) ? { lat, lng } : null
}

/** 兩點距離（公尺） */
export function distM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, r = Math.PI / 180
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

// ---------- 收藏清單 ----------

/** 簡易 CSV 解析（支援雙引號、欄位內換行） */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  text = text.replace(/^﻿/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') q = false
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((x) => x.trim())) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.some((x) => x.trim())) rows.push(row)
  return rows
}

/** Takeout「已儲存」清單 CSV：欄位 Title, Note, URL, Tags, Comment（英文或中文標題都可） */
export function parseSavedCsv(text: string, listName: string): ImportedPlace[] {
  const rows = parseCsv(text)
  const hi = rows.findIndex((r) => r.some((c) => /^(title|名稱|標題|タイトル)$/i.test(c.trim())))
  if (hi < 0) throw new Error('看不懂這個 CSV：找不到「Title」欄位。請選 Google Takeout「已儲存」資料夾裡的清單 CSV。')
  const h = rows[hi].map((c) => c.trim().toLowerCase())
  const col = (...names: string[]) => h.findIndex((c) => names.includes(c))
  const iT = col('title', '名稱', '標題', 'タイトル'), iN = col('note', '附註', '備註', 'メモ'), iU = col('url', '網址')
  const iC = col('comment', '評論', 'コメント'), iA = col('address', '地址')
  const out: ImportedPlace[] = []
  for (const r of rows.slice(hi + 1)) {
    const name = r[iT]?.trim()
    const url = iU >= 0 ? r[iU]?.trim() || null : null
    if (!name && !url) continue
    const c = coordsFromUrl(url)
    const note = [iN >= 0 ? r[iN] : '', iC >= 0 ? r[iC] : ''].map((x) => x?.trim()).filter(Boolean).join('\n') || null
    out.push({
      name: name || '（未命名地點）', address: iA >= 0 ? r[iA]?.trim() || null : null, lat: c?.lat ?? null, lng: c?.lng ?? null,
      note, url, list_name: listName, source: 'google_list', dedupe_key: url || `${listName}|${name}`,
    })
  }
  return out
}

/** 「已加星號的地點」Saved Places.json（GeoJSON） */
export function parseSavedGeoJson(j: any): ImportedPlace[] {
  if (!Array.isArray(j?.features)) throw new Error('看不懂這個 JSON：不是 Google「已加星號的地點」格式。')
  return j.features.map((f: any) => {
    const p = f.properties ?? {}
    const [lng, lat] = f.geometry?.coordinates ?? []
    const url = p.google_maps_url ?? p['Google Maps URL'] ?? null
    const c = valid(lat, lng) ? { lat, lng } : coordsFromUrl(url)
    const name = p.location?.name ?? p.Title ?? p.name ?? p.location?.address ?? '（未命名地點）'
    return {
      name, address: p.location?.address ?? p.address ?? null, lat: c?.lat ?? null, lng: c?.lng ?? null,
      note: p.Comment ?? p.comment ?? null, url, list_name: '已加星號', source: 'google_starred' as const,
      dedupe_key: url || `已加星號|${name}|${lat},${lng}`,
    }
  })
}

// ---------- 時間軸 ----------

/** 依格式讀出所有點；再由 thinTrack 篩選日期與抽稀 */
export function parseTimeline(j: any): TrackPoint[] {
  const out: TrackPoint[] = []
  const push = (at: unknown, ll: { lat: number; lng: number } | null, kind: TrackPoint['kind'] = 'point', place?: string | null, accuracy?: number | null) => {
    if (!ll || !at) return
    const t = new Date(at as string)
    if (isNaN(t.getTime())) return
    out.push({ at: t.toISOString(), ...ll, kind, place: place ?? null, accuracy: accuracy ?? null })
  }
  const segs = Array.isArray(j) ? j : Array.isArray(j?.semanticSegments) ? j.semanticSegments : null

  if (segs) {
    // Android（semanticSegments，座標是 "33.59°, 130.42°"）與 iPhone（陣列，座標是 "geo:33.59,130.42"）
    for (const s of segs) {
      const start = s.startTime, end = s.endTime
      if (s.visit) {
        const tc = s.visit.topCandidate ?? {}
        const ll = parseLatLng(tc.placeLocation?.latLng ?? tc.placeLocation)
        const place = tc.semanticType && !/unknown/i.test(tc.semanticType) ? semantic(tc.semanticType) : null
        push(start, ll, 'visit', place)
      }
      if (s.activity) {
        push(start, parseLatLng(s.activity.start?.latLng ?? s.activity.start))
        push(end, parseLatLng(s.activity.end?.latLng ?? s.activity.end))
      }
      if (Array.isArray(s.timelinePath)) {
        for (const p of s.timelinePath) {
          const at = p.time ?? (start && p.durationMinutesOffsetFromStartTime != null
            ? new Date(new Date(start).getTime() + +p.durationMinutesOffsetFromStartTime * 60000).toISOString() : null)
          push(at, parseLatLng(p.point))
        }
      }
    }
    for (const r of j?.rawSignals ?? []) {
      if (r.position) push(r.position.timestamp, parseLatLng(r.position.LatLng ?? r.position.latLng), 'point', null, r.position.accuracyMeters)
    }
  } else if (Array.isArray(j?.locations)) {
    // 舊版 Records.json
    for (const l of j.locations) push(l.timestamp ?? (l.timestampMs ? new Date(+l.timestampMs).toISOString() : null), e7(l), 'point', null, l.accuracy)
  } else if (Array.isArray(j?.timelineObjects)) {
    // 舊版 Semantic Location History（每月一個檔）
    for (const o of j.timelineObjects) {
      const v = o.placeVisit
      if (v) push(v.duration?.startTimestamp ?? v.duration?.startTimestampMs, e7(v.location), 'visit', v.location?.name ?? null)
      const a = o.activitySegment
      if (a) {
        push(a.duration?.startTimestamp, e7(a.startLocation))
        for (const p of a.simplifiedRawPath?.points ?? []) push(p.timestamp ?? p.timestampMs, e7(p, 'latE7', 'lngE7'))
        push(a.duration?.endTimestamp, e7(a.endLocation))
      }
    }
  } else {
    throw new Error('看不懂這個檔案。請用手機 Google 地圖 → 設定 → 定位與隱私權（或「你的時間軸」）→ 匯出時間軸資料，選匯出的 Timeline.json。')
  }
  return out
}

const SEMANTIC: Record<string, string> = { HOME: '住家', INFERRED_HOME: '住家', WORK: '工作地點', INFERRED_WORK: '工作地點', SEARCHED_ADDRESS: '搜尋過的地址' }
const semantic = (t: string) => SEMANTIC[t] ?? null

/** 只留 [from, to) 期間的點，依時間排序並抽稀：移動 40 公尺以上或隔 10 分鐘才留一點；停留點一律保留 */
export function thinTrack(pts: TrackPoint[], from: Date, to: Date, max = 20000): TrackPoint[] {
  const inRange = pts.filter((p) => { const t = new Date(p.at); return t >= from && t < to })
    .sort((a, b) => a.at.localeCompare(b.at))
  const out: TrackPoint[] = []
  const seen = new Set<string>()
  for (const p of inRange) {
    if (seen.has(p.at)) continue
    const last = out[out.length - 1]
    if (p.kind === 'visit' || !last || distM(last, p) >= 40 || new Date(p.at).getTime() - new Date(last.at).getTime() >= 600000) {
      out.push(p); seen.add(p.at)
    }
  }
  return out.slice(0, max)
}
