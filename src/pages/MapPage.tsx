import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { geocode } from '../lib/geocode'
import { daysBetween, fmtDay, hhmm, navUrl, todayIso } from '../lib/util'
import type { ItineraryItem } from '../lib/types'

interface Lodging { id: string; name: string; address: string | null; check_in: string; check_out: string; lat: number | null; lng: number | null }
interface Checkin { id: string; at: string; lat: number; lng: number; place: string | null; note: string | null }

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

  const days = trip ? daysBetween(trip.start_date, trip.end_date) : []

  useEffect(() => {
    ;(async () => {
      const [{ data: it }, { data: lo }, { data: ci }] = await Promise.all([
        supabase.from('itinerary_items').select('*').eq('trip_id', tripId),
        supabase.from('lodgings').select('*').eq('trip_id', tripId),
        supabase.from('checkins').select('id, at, lat, lng, place, note').eq('trip_id', tripId),
      ])
      setItems((it ?? []) as ItineraryItem[]); setLodgings((lo ?? []) as Lodging[]); setCheckins((ci ?? []) as Checkin[])
    })()
  }, [tripId])

  // 預設：旅行期間顯示今天，否則顯示全部
  useEffect(() => {
    if (trip && !day) setDay(todayIso() >= trip.start_date && todayIso() <= trip.end_date ? todayIso() : 'all')
  }, [trip])

  // 補座標：一次一筆，找到後更新畫面；可編輯者順便存回資料庫，下次就不用再查
  useEffect(() => {
    const missingItems = items.filter((i) => i.lat == null && (i.address || i.place_name))
    const missingLodgings = lodgings.filter((l) => l.lat == null && (l.address || l.name))
    if (!missingItems.length && !missingLodgings.length) return
    let stop = false
    ;(async () => {
      setLocating(missingItems.length + missingLodgings.length)
      for (const i of missingItems) {
        if (stop) return
        const hit = await geocode(i)
        setLocating((n) => n - 1)
        if (!hit) continue
        setItems((l) => l.map((x) => (x.id === i.id ? { ...x, ...hit } : x)))
        if (canEdit) await supabase.from('itinerary_items').update(hit).eq('id', i.id)
      }
      for (const lo of missingLodgings) {
        if (stop) return
        const hit = await geocode({ address: lo.address, place_name: lo.name })
        setLocating((n) => n - 1)
        if (!hit) continue
        setLodgings((l) => l.map((x) => (x.id === lo.id ? { ...x, ...hit } : x)))
        if (canEdit) await supabase.from('lodgings').update(hit).eq('id', lo.id)
      }
      setLocating(0)
    })()
    return () => { stop = true }
    // 只在第一次載入資料後跑
  }, [items.length, lodgings.length, canEdit])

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
      if (lo.lat == null || lo.lng == null) return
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

    if (pts.length) m.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 })
  }, [day, items, lodgings, checkins, showCheckins])

  function locateMe() {
    navigator.geolocation?.getCurrentPosition((p) => {
      const ll: L.LatLngExpression = [p.coords.latitude, p.coords.longitude]
      meDot.current?.remove()
      meDot.current = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2f80ed', fillOpacity: 1 }).addTo(map.current!)
      map.current!.setView(ll, 16)
    }, () => alert('抓不到位置，請確認已允許定位。'), { enableHighAccuracy: true, timeout: 15000 })
  }

  const noLoc = (day === 'all' ? items : dayItems(day)).filter((i) => i.lat == null)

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
      </div>
      {locating > 0 && <p className="muted small">正在幫 {locating} 個地點找位置…</p>}
      {noLoc.length > 0 && locating === 0 && (
        <div className="card">
          <h3>地圖上找不到的地點</h3>
          <p className="muted small">沒有地址或名稱查不到。可以在行程裡補上日文地址，或直接用 Google 地圖導航。</p>
          {noLoc.map((i) => (
            <div key={i.id} className="doc-row">
              <span className="doc-main"><strong>{i.title}</strong><span className="muted small">{fmtDay(i.day)} {i.place_name ?? ''}</span></span>
              <a className="icon-btn map-go" href={navUrl(i)} target="_blank" rel="noreferrer">導航</a>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
