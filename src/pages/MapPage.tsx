import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { geocode, km } from '../lib/geocode'
import { byTime, findSuspects, lodgingFor, suspectLodgings } from '../lib/routeCheck'
import { daysBetween, fmtDay, hhmm, localDayOf, navUrl, todayIso } from '../lib/util'
import type { ItineraryItem } from '../lib/types'
import { parseSavedCsv, parseSavedGeoJson, parseTimeline, thinTrack, type ImportedPlace } from '../lib/googleImport'
import { fetchAll } from '../lib/fetchAll'

interface Lodging { id: string; name: string; address: string | null; check_in: string; check_out: string; lat: number | null; lng: number | null }
interface Checkin { id: string; at: string; lat: number; lng: number; place: string | null; note: string | null }
interface Place { id: string; name: string; address: string | null; lat: number | null; lng: number | null; note: string | null; url: string | null; list_name: string | null }
interface Track { user_id: string; at: string; lat: number; lng: number; kind: string; source: string }
const TRACK_COLORS = ['#2f80ed', '#e67e22', '#27ae60', '#8e44ad', '#c0392b']

const COLOR: Record<string, string> = { spot: '#1f6f8b', food: '#d9822b', transport: '#6b7280', shopping: '#9b59b6', lodging: '#2e8b57', other: '#1f6f8b' }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/** 地圖：每日行程依順序標號並連線，另顯示飯店與打卡；缺座標的地點會自動用地址定位 */
export default function MapPage() {
  const { tripId } = useParams()
  const { trip, canEdit } = useTrip(tripId)
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)
  const meDot = useRef<L.CircleMarker | null>(null)
  const [items, setItems] = useState<ItineraryItem[]>([])
  const [lodgings, setLodgings] = useState<Lodging[]>([])
  const [checkins, setCheckins] = useState<Checkin[]>([])
  const [day, setDay] = useState<string>('')
  const [locating, setLocating] = useState(0)
  const [showCheckins, setShowCheckins] = useState(true)
  const [places, setPlaces] = useState<Place[]>([])
  const [tracks, setTracks] = useState<Track[]>([])
  const [showPlaces, setShowPlaces] = useState(true)
  const [showTracks, setShowTracks] = useState(true)
  const [me, setMe] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [importMsg, setImportMsg] = useState('')
  const [importing, setImporting] = useState(false)

  const days = trip ? daysBetween(trip.start_date, trip.end_date) : []

  useEffect(() => {
    ;(async () => {
      const [{ data: it }, { data: lo }, { data: ci }] = await Promise.all([
        supabase.from('itinerary_items').select('*').eq('trip_id', tripId),
        supabase.from('lodgings').select('*').eq('trip_id', tripId),
        supabase.from('checkins').select('id, at, lat, lng, place, note').eq('trip_id', tripId),
      ])
      setItems((it ?? []) as ItineraryItem[]); setLodgings((lo ?? []) as Lodging[]); setCheckins((ci ?? []) as Checkin[])
      const { data: u } = await supabase.auth.getUser()
      setMe(u.user?.id ?? '')
      const { data: m } = await supabase.from('trip_members').select('user_id, display_name').eq('trip_id', tripId).eq('status', 'approved')
      setNames(Object.fromEntries((m ?? []).map((x) => [x.user_id, x.display_name])))
    })()
    loadPlaces(); loadTracks()
  }, [tripId])

  async function loadPlaces() {
    setPlaces(await fetchAll<Place>((from, to) => supabase.from('places').select('*').eq('trip_id', tripId).order('created_at').range(from, to)))
  }
  async function loadTracks() {
    setTracks(await fetchAll<Track>((from, to) => supabase.from('track_points')
      .select('user_id, at, lat, lng, kind, source').eq('trip_id', tripId).order('at').range(from, to)))
  }

  /** 匯入 Google 收藏清單：CSV（每個清單一個檔，可一次選多個）或 Saved Places.json */
  async function importPlaces(files: File[]) {
    setImporting(true); setImportMsg('')
    try {
      let rows: ImportedPlace[] = []
      for (const f of files) {
        const text = await f.text()
        rows = rows.concat(/\.json$/i.test(f.name) || text.trimStart().startsWith('{')
          ? parseSavedGeoJson(JSON.parse(text))
          : parseSavedCsv(text, f.name.replace(/\.csv$/i, '')))
      }
      if (!rows.length) throw new Error('檔案裡沒有地點')
      const uniq = [...new Map(rows.map((r) => [r.dedupe_key, r])).values()]
      for (let i = 0; i < uniq.length; i += 300) {
        const { error } = await supabase.from('places').upsert(uniq.slice(i, i + 300).map((r) => ({ ...r, trip_id: tripId })),
          { onConflict: 'trip_id,dedupe_key' })
        if (error) throw error
      }
      const noLl = uniq.filter((r) => r.lat == null).length
      setImportMsg(`已匯入 ${uniq.length} 個收藏地點${noLl ? `，其中 ${noLl} 個沒有座標，會試著用名稱找位置` : ''}。`)
      setDay('all'); setShowPlaces(true)
      await loadPlaces()
    } catch (e) { setImportMsg('匯入失敗：' + (e as Error).message) } finally { setImporting(false) }
  }

  /** 匯入 Google 時間軸：只取這趟旅行期間的點，抽稀後存成自己的足跡 */
  async function importTimeline(f: File) {
    if (!trip) return
    setImporting(true); setImportMsg('讀取檔案中…')
    try {
      const all = parseTimeline(JSON.parse(await f.text()))
      const from = new Date(`${trip.start_date}T00:00:00+08:00`)
      const to = new Date(new Date(`${trip.end_date}T00:00:00+08:00`).getTime() + 86400000)
      const pts = thinTrack(all, from, to)
      if (!pts.length) throw new Error(`檔案裡有 ${all.length} 個點，但沒有在 ${trip.start_date} 到 ${trip.end_date} 之間的。請確認匯出的是旅行之後的時間軸。`)
      for (let i = 0; i < pts.length; i += 500) {
        setImportMsg(`上傳足跡 ${Math.min(i + 500, pts.length)}／${pts.length}…`)
        const { error } = await supabase.from('track_points').upsert(
          pts.slice(i, i + 500).map((p) => ({ ...p, trip_id: tripId, user_id: me, source: 'timeline' })),
          { onConflict: 'trip_id,user_id,source,at', ignoreDuplicates: true })
        if (error) throw error
      }
      setImportMsg(`已匯入 ${pts.length} 個足跡點（${pts.filter((p) => p.kind === 'visit').length} 個停留地點）。`)
      setShowTracks(true)
      await loadTracks()
    } catch (e) { setImportMsg('匯入失敗：' + (e as Error).message) } finally { setImporting(false) }
  }
  async function clearMyTimeline() {
    if (!confirm('刪除你從 Google 時間軸匯入的足跡？（網站自己記錄的不會刪）')) return
    await supabase.from('track_points').delete().eq('trip_id', tripId).eq('user_id', me).eq('source', 'timeline')
    loadTracks()
  }
  async function removePlaces(list: string) {
    if (!confirm(`刪除「${list}」清單匯入的所有收藏地點？`)) return
    await supabase.from('places').delete().eq('trip_id', tripId).eq('list_name', list)
    loadPlaces()
  }

  // 預設：旅行期間顯示今天，否則顯示全部
  useEffect(() => {
    if (trip && !day) setDay(todayIso() >= trip.start_date && todayIso() <= trip.end_date ? todayIso() : 'all')
  }, [trip])

  // 位置可能不對的點（路線突然折到很遠又折回來、離飯店太遠）：不畫進路線，並重新定位
  const suspects = useMemo(() => findSuspects(items, lodgings), [items, lodgings])
  const badLodgings = useMemo(() => suspectLodgings(items, lodgings), [items, lodgings])

  // 補座標與重新定位：一次一筆，用前一個行程或當晚飯店當參考點；可編輯者順便存回資料庫
  useEffect(() => {
    if (!items.length && !lodgings.length) return
    const tried = (id: string, lat: number | null) => { try { return localStorage.getItem(`tourweb.relocated.${id}`) === String(lat) } catch { return false } }
    const markTried = (id: string, lat: number | null) => { try { localStorage.setItem(`tourweb.relocated.${id}`, String(lat)) } catch { /* 無 */ } }
    const lodgeWork = lodgings.filter((l) => (l.lat == null || (badLodgings.has(l.id) && !tried(l.id, l.lat))) && (l.address || l.name))
    const itemWork = items.filter((i) => (i.lat == null || (suspects.has(i.id) && !tried(i.id, i.lat))) && (i.address || i.place_name))
      .sort((a, b) => a.day.localeCompare(b.day) || byTime(a, b))
    const missingPlaces = places.filter((p) => p.lat == null).slice(0, 60)
    if (!lodgeWork.length && !itemWork.length && !missingPlaces.length) return
    let stop = false
    // 迴圈中用最新座標找參考點（setState 不會立刻生效）
    const its = new Map(items.map((i) => [i.id, { ...i }]))
    const los = new Map(lodgings.map((l) => [l.id, { ...l }]))
    const located = (p: { lat: number | null; lng: number | null } | undefined) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null)
    const fallback = () => located([...los.values()].find((l) => l.lat != null && !badLodgings.has(l.id)))
    const nearFor = (it: ItineraryItem) => {
      const list = [...its.values()].filter((x) => x.day === it.day).sort(byTime)
      const idx = list.findIndex((x) => x.id === it.id)
      for (let k = idx - 1; k >= 0; k--) if (!suspects.has(list[k].id) && located(list[k])) return located(list[k])
      const home = lodgingFor(it.day, [...los.values()])
      if (home && !badLodgings.has(home.id) && located(home)) return located(home)
      for (let k = idx + 1; k < list.length; k++) if (!suspects.has(list[k].id) && located(list[k])) return located(list[k])
      return fallback()
    }
    ;(async () => {
      setLocating(lodgeWork.length + itemWork.length + missingPlaces.length)
      for (const lo of lodgeWork) {
        if (stop) return
        const relocate = lo.lat != null
        const hit = await geocode({ address: lo.address, place_name: lo.name }, null, relocate)
        setLocating((n) => n - 1)
        if (relocate) markTried(lo.id, lo.lat)
        if (!hit) continue
        los.set(lo.id, { ...lo, ...hit })
        setLodgings((l) => l.map((x) => (x.id === lo.id ? { ...x, ...hit } : x)))
        if (canEdit) await supabase.from('lodgings').update(hit).eq('id', lo.id)
      }
      for (const i of itemWork) {
        if (stop) return
        const relocate = i.lat != null
        const hit = await geocode(i, nearFor(i), relocate)
        setLocating((n) => n - 1)
        if (relocate) markTried(i.id, i.lat)
        if (!hit || (relocate && i.lat != null && i.lng != null && km(hit, { lat: i.lat, lng: i.lng }) < 1)) continue
        its.set(i.id, { ...i, ...hit })
        setItems((l) => l.map((x) => (x.id === i.id ? { ...x, ...hit } : x)))
        if (canEdit) await supabase.from('itinerary_items').update(hit).eq('id', i.id)
      }
      for (const pl of missingPlaces) {
        if (stop) return
        const hit = await geocode({ address: pl.address, place_name: pl.name }, fallback())
        setLocating((n) => n - 1)
        if (!hit) continue
        setPlaces((l) => l.map((x) => (x.id === pl.id ? { ...x, ...hit } : x)))
        if (canEdit) await supabase.from('places').update(hit).eq('id', pl.id)
      }
      setLocating(0)
    })()
    return () => { stop = true }
    // 只在載入資料、或偵測到新的可疑點時跑
  }, [items.length, lodgings.length, places.length, canEdit, suspects.size, badLodgings.size])

  // 建立地圖
  useEffect(() => {
    if (!box.current || map.current) return
    const m = L.map(box.current, { zoomControl: false, attributionControl: true }).setView([33.59, 130.42], 11)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap',
    }).addTo(m)
    L.control.zoom({ position: 'bottomright' }).addTo(m)
    layer.current = L.layerGroup().addTo(m)
    map.current = m
    return () => { m.remove(); map.current = null }
  }, [])

  const dayItems = (d: string) => items.filter((i) => i.day === d)
    .sort((a, b) => (a.start_time ?? '99').localeCompare(b.start_time ?? '99') || a.sort_order - b.sort_order)

  // 畫標記
  useEffect(() => {
    const m = map.current, g = layer.current
    if (!m || !g || !day) return
    g.clearLayers()
    const pts: L.LatLngExpression[] = []
    const showDays = day === 'all' ? days : [day]

    showDays.forEach((d) => {
      const list = dayItems(d)
      const line: L.LatLngExpression[] = []
      list.forEach((it, n) => {
        if (it.lat == null || it.lng == null) return
        const ll: L.LatLngExpression = [it.lat, it.lng]
        if (suspects.has(it.id)) {
          // 位置可疑：灰色問號，不連線、不影響地圖縮放
          L.marker(ll, { icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: '<div class="map-pin suspect">?</div>' }) })
            .addTo(g).bindPopup(`<strong>${esc(it.title)}</strong><br><span class="pop-muted">位置可能不對，沒有畫進路線</span>` +
              `<div class="pop-actions"><a href="/trip/${tripId}/itinerary/${it.id}">補地址</a></div>`)
          return
        }
        line.push(ll); pts.push(ll)
        const label = day === 'all' ? `${days.indexOf(d) + 1}-${n + 1}` : String(n + 1)
        const icon = L.divIcon({
          className: '', iconSize: [30, 30], iconAnchor: [15, 15],
          html: `<div class="map-pin ${it.done ? 'done' : ''}" style="background:${COLOR[it.category] ?? COLOR.spot}">${label}</div>`,
        })
        L.marker(ll, { icon }).addTo(g).bindPopup(
          `<strong>${esc(it.title)}</strong><br><span class="pop-muted">${fmtDay(d)} ${hhmm(it.start_time)}</span>` +
          (it.place_name ? `<br>${esc(it.place_name)}` : '') +
          `<div class="pop-actions"><a href="${navUrl(it)}" target="_blank" rel="noreferrer">導航</a>` +
          `<a href="/trip/${tripId}/itinerary/${it.id}">詳細</a></div>`)
      })
      if (line.length > 1) L.polyline(line, { color: '#1f6f8b', weight: 3, opacity: 0.5, dashArray: '6 6' }).addTo(g)
    })

    lodgings.forEach((lo) => {
      if (lo.lat == null || lo.lng == null || badLodgings.has(lo.id)) return
      if (day !== 'all' && !(day >= lo.check_in && day <= lo.check_out)) return
      const ll: L.LatLngExpression = [lo.lat, lo.lng]
      pts.push(ll)
      L.marker(ll, { icon: L.divIcon({ className: '', iconSize: [32, 32], iconAnchor: [16, 16], html: '<div class="map-pin hotel">🏨</div>' }) })
        .addTo(g).bindPopup(`<strong>${esc(lo.name)}</strong><br><span class="pop-muted">${fmtDay(lo.check_in)} – ${fmtDay(lo.check_out)}</span>` +
          `<div class="pop-actions"><a href="${navUrl({ place_name: lo.name, address: lo.address, lat: lo.lat, lng: lo.lng })}" target="_blank" rel="noreferrer">導航</a></div>`)
    })

    if (showCheckins) checkins.forEach((c) => {
      const d = new Date(c.at)
      const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      if (day !== 'all' && local !== day) return
      L.circleMarker([c.lat, c.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#e74c3c', fillOpacity: 1 }).addTo(g)
        .bindPopup(`📍 <strong>${esc(c.place ?? '打卡')}</strong><br><span class="pop-muted">${d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}</span>${c.note ? '<br>' + esc(c.note) : ''}`)
    })

    if (showPlaces && (day === 'all' || !items.some((i) => i.day === day && i.lat != null))) places.forEach((pl) => {
      if (pl.lat == null || pl.lng == null) return
      const ll: L.LatLngExpression = [pl.lat, pl.lng]
      if (day === 'all') pts.push(ll)
      L.marker(ll, { icon: L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12], html: '<div class="map-pin star">★</div>' }) })
        .addTo(g).bindPopup(`⭐ <strong>${esc(pl.name)}</strong>` + (pl.list_name ? `<br><span class="pop-muted">${esc(pl.list_name)}</span>` : '') +
          (pl.note ? `<br>${esc(pl.note).replace(/\n/g, '<br>')}` : '') +
          `<div class="pop-actions"><a href="${navUrl({ place_name: pl.name, address: pl.address, lat: pl.lat, lng: pl.lng })}" target="_blank" rel="noreferrer">導航</a>` +
          (pl.url ? `<a href="${esc(pl.url)}" target="_blank" rel="noreferrer">Google 地圖</a>` : '') + '</div>')
    })
    else if (showPlaces) places.forEach((pl) => {
      // 單日檢視：收藏地點縮小顯示，不搶行程的鋒頭
      if (pl.lat == null || pl.lng == null) return
      L.marker([pl.lat, pl.lng], { icon: L.divIcon({ className: '', iconSize: [18, 18], iconAnchor: [9, 9], html: '<div class="map-pin star small">★</div>' }) })
        .addTo(g).bindPopup(`⭐ <strong>${esc(pl.name)}</strong>${pl.note ? '<br>' + esc(pl.note) : ''}<div class="pop-actions"><a href="${navUrl({ place_name: pl.name, address: pl.address, lat: pl.lat, lng: pl.lng })}" target="_blank" rel="noreferrer">導航</a></div>`)
    })

    if (showTracks) {
      const users = [...new Set(tracks.map((t) => t.user_id))]
      users.forEach((u, n) => {
        const color = TRACK_COLORS[n % TRACK_COLORS.length]
        const mine = tracks.filter((t) => t.user_id === u && (day === 'all' || localDayOf(t.at) === day))
        // 中間隔超過 2 小時就斷開，避免把隔天的點連在一起
        let seg: L.LatLngExpression[] = []
        const flush = () => { if (seg.length > 1) L.polyline(seg, { color, weight: 4, opacity: 0.55 }).addTo(g); seg = [] }
        mine.forEach((t, i) => {
          if (i && new Date(t.at).getTime() - new Date(mine[i - 1].at).getTime() > 7200000) flush()
          seg.push([t.lat, t.lng])
          if (t.kind === 'visit') L.circleMarker([t.lat, t.lng], { radius: 4, color, weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(g)
            .bindPopup(`${esc(names[u] ?? '成員')} 停留<br><span class="pop-muted">${new Date(t.at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</span>`)
        })
        flush()
        if (day !== 'all') mine.forEach((t) => pts.push([t.lat, t.lng]))
      })
    }

    if (pts.length) m.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 })
  }, [day, items, lodgings, checkins, showCheckins, places, showPlaces, tracks, showTracks, names, suspects, badLodgings])

  function locateMe() {
    navigator.geolocation?.getCurrentPosition((p) => {
      const ll: L.LatLngExpression = [p.coords.latitude, p.coords.longitude]
      meDot.current?.remove()
      meDot.current = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2f80ed', fillOpacity: 1 }).addTo(map.current!)
      map.current!.setView(ll, 16)
    }, () => alert('抓不到位置，請確認已允許定位。'), { enableHighAccuracy: true, timeout: 15000 })
  }

  const ended = trip?.status === 'ended'
  const noLoc = (day === 'all' ? items : dayItems(day)).filter((i) => i.lat == null || suspects.has(i.id))

  return (
    <div className="page map-page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>地圖</h1></header>
      <div className="day-strip">
        <button className={`chip ${day === 'all' ? 'on' : ''}`} onClick={() => setDay('all')}>全部</button>
        {days.map((d, i) => <button key={d} className={`chip ${day === d ? 'on' : ''}`} onClick={() => setDay(d)}>Day {i + 1}</button>)}
      </div>
      <div className="map-wrap">
        <div ref={box} className="map-box" />
        <button className="map-fab" onClick={locateMe} aria-label="我的位置">◎</button>
      </div>
      <div className="map-legend small">
        <span><i style={{ background: COLOR.spot }} />景點</span><span><i style={{ background: COLOR.food }} />美食</span>
        <span><i style={{ background: COLOR.shopping }} />購物</span><span>🏨 飯店</span>
        <label><input type="checkbox" checked={showCheckins} onChange={(e) => setShowCheckins(e.target.checked)} /> 打卡</label>
        {places.length > 0 && <label><input type="checkbox" checked={showPlaces} onChange={(e) => setShowPlaces(e.target.checked)} /> ⭐收藏</label>}
        {tracks.length > 0 && <label><input type="checkbox" checked={showTracks} onChange={(e) => setShowTracks(e.target.checked)} /> 足跡</label>}
      </div>
      {showTracks && tracks.length > 0 && Object.keys(names).length > 1 && (
        <div className="map-legend small">
          {[...new Set(tracks.map((t) => t.user_id))].map((u, n) => (
            <span key={u}><i style={{ background: TRACK_COLORS[n % TRACK_COLORS.length] }} />{names[u] ?? '成員'}的足跡</span>
          ))}
        </div>
      )}
      {locating > 0 && <p className="muted small">正在幫 {locating} 個地點找位置…</p>}
      {noLoc.length > 0 && locating === 0 && (
        <div className="card">
          <h3>地圖上找不到的地點</h3>
          <p className="muted small">沒有地址、名稱查不到，或找到的位置離前後行程太遠（標成灰色 ?，不畫進路線）。可以在行程裡補上日文地址，或直接用 Google 地圖導航。</p>
          {noLoc.map((i) => (
            <div key={i.id} className="doc-row">
              <span className="doc-main"><strong>{i.title}</strong><span className="muted small">{fmtDay(i.day)} {i.place_name ?? ''}{suspects.has(i.id) ? ' · 位置可能不對' : ''}</span></span>
              <a className="icon-btn map-go" href={navUrl(i)} target="_blank" rel="noreferrer">導航</a>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h3>匯入 Google 資料</h3>
        {canEdit && (
          <>
            <label className={`btn big ${importing ? 'disabled' : ''}`}>⭐ 匯入收藏清單（CSV／JSON）
              <input type="file" accept=".csv,.json,text/csv,application/json" multiple hidden
                onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) importPlaces(fs) }} /></label>
            <details className="small muted">
              <summary>怎麼從 Google 拿到收藏清單？</summary>
              <ol className="plain-list">
                <li>用瀏覽器打開 takeout.google.com，先按「取消全選」，只勾「已儲存」（Saved），要星號地點的話再勾「地圖（你的地點）」。</li>
                <li>建立匯出 → 下載 zip → 解壓縮。「已儲存」資料夾裡每個清單是一個 CSV（例如「想去的地點.csv」），星號地點是「Saved Places.json」。</li>
                <li>在這裡選檔案，可以一次選好幾個。重複匯入同一個清單不會重複。</li>
              </ol>
            </details>
          </>
        )}
        {!ended && trip && (
          <>
            <label className={`btn big ${importing ? 'disabled' : ''}`}>👣 匯入 Google 時間軸（足跡）
              <input type="file" accept=".json,application/json" hidden
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importTimeline(f) }} /></label>
            <details className="small muted">
              <summary>怎麼匯出時間軸？</summary>
              <ol className="plain-list">
                <li>時間軸只存在手機上，要旅行時手機的 Google 地圖「時間軸」有開著才會有資料。</li>
                <li>iPhone：Google 地圖 App → 右上角頭像 → 設定 → 「個人內容」（有些版本叫「定位與隱私權」）→ 匯出時間軸資料，存到「檔案」（檔名可能是 location-history.json）。</li>
                <li>Android：手機的「設定 → 定位 → 定位服務 → 時間軸 → 匯出時間軸資料」。</li>
                <li>在這裡選匯出的 JSON 檔。只會取 {fmtDay(trip.start_date)}–{fmtDay(trip.end_date)} 的點，存成你的足跡；同行者也看得到。</li>
              </ol>
            </details>
          </>
        )}
        {importMsg && <p className="small">{importMsg}</p>}
        {places.length > 0 && (
          <div className="small">
            {[...new Set(places.map((p) => p.list_name ?? '收藏'))].map((l) => (
              <div key={l} className="member-row"><span>⭐ {l}</span><span className="muted">{places.filter((p) => (p.list_name ?? '收藏') === l).length} 個</span>
                {canEdit && <button className="btn small danger" onClick={() => removePlaces(l)}>刪除</button>}</div>
            ))}
          </div>
        )}
        {tracks.some((t) => t.user_id === me && t.source === 'timeline') && !ended && (
          <button className="btn ghost danger" onClick={clearMyTimeline}>刪除我匯入的時間軸</button>
        )}
      </div>
    </div>
  )
}
