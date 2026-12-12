import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { fmtDay, fmtTimeIn, isoToLocalInput, localToIso, navUrl } from '../lib/util'
import Sheet from '../components/Sheet'

interface Flight {
  id?: string
  direction: 'outbound' | 'return'
  airline: string | null
  flight_no: string
  dep_airport: string
  dep_terminal: string | null
  dep_time: string
  dep_tz: string
  arr_airport: string
  arr_terminal: string | null
  arr_time: string
  arr_tz: string
  checkin_hours: number
  checkin_url: string | null
  booking_ref: string | null
}
interface Lodging {
  id?: string
  name: string
  address: string | null
  check_in: string
  check_out: string
  booking_ref: string | null
  phone?: string | null
  check_in_time?: string | null
  check_out_time?: string | null
  note?: string | null
  lat?: number | null
  lng?: number | null
}

/** time 欄位 '15:00:00' → '15:00' */
const hm = (t?: string | null) => (t ? t.slice(0, 5) : '')

const TZ: [string, string][] = [['Asia/Taipei', '台灣時間'], ['Asia/Tokyo', '日本時間']]
const airportNav = (code: string, terminal: string | null) =>
  navUrl({ place_name: `${code} airport${terminal ? ' ' + terminal : ''}` })

/** 機票與飯店：去回程班機卡、每間飯店一張卡；點機場或飯店名稱導航 */
export default function Flights() {
  const { tripId } = useParams()
  const { trip, canEdit } = useTrip(tripId)
  const [flights, setFlights] = useState<Flight[]>([])
  const [lodgings, setLodgings] = useState<Lodging[]>([])
  const [fDraft, setFDraft] = useState<(Flight & { depLocal: string; arrLocal: string }) | null>(null)
  const [lDraft, setLDraft] = useState<Lodging | null>(null)
  const [error, setError] = useState('')

  async function load() {
    const [{ data: f }, { data: l }] = await Promise.all([
      supabase.from('flights').select('*').eq('trip_id', tripId).order('dep_time'),
      supabase.from('lodgings').select('*').eq('trip_id', tripId).order('check_in'),
    ])
    setFlights((f ?? []) as Flight[])
    setLodgings((l ?? []) as Lodging[])
  }
  useEffect(() => { load() }, [tripId])

  if (!trip) return <div className="page"><p className="muted">載入中…</p></div>

  function newFlight(direction: Flight['direction']) {
    const out = direction === 'outbound'
    const day = out ? trip!.start_date : trip!.end_date
    setFDraft({
      direction, airline: null, flight_no: '', dep_airport: out ? 'TPE' : 'FUK', dep_terminal: null,
      dep_time: '', dep_tz: out ? 'Asia/Taipei' : 'Asia/Tokyo',
      arr_airport: out ? 'FUK' : 'TPE', arr_terminal: null, arr_time: '', arr_tz: out ? 'Asia/Tokyo' : 'Asia/Taipei',
      checkin_hours: 48, checkin_url: null, booking_ref: null,
      depLocal: `${day}T10:00`, arrLocal: `${day}T13:00`,
    })
  }
  function editFlight(f: Flight) {
    setFDraft({ ...f, depLocal: isoToLocalInput(f.dep_time, f.dep_tz), arrLocal: isoToLocalInput(f.arr_time, f.arr_tz) })
  }

  async function saveFlight() {
    if (!fDraft) return
    if (!fDraft.flight_no || !fDraft.dep_airport || !fDraft.arr_airport) return setError('請填航班編號與起降機場')
    const { depLocal, arrLocal, id, ...rest } = fDraft
    const row = {
      ...rest, trip_id: tripId,
      flight_no: rest.flight_no.toUpperCase().replace(/\s/g, ''),
      dep_airport: rest.dep_airport.toUpperCase(), arr_airport: rest.arr_airport.toUpperCase(),
      dep_time: localToIso(depLocal, rest.dep_tz), arr_time: localToIso(arrLocal, rest.arr_tz),
    }
    const { error } = id
      ? await supabase.from('flights').update(row).eq('id', id)
      : await supabase.from('flights').insert(row)
    if (error) return setError(error.message)
    setFDraft(null); setError(''); load()
  }
  async function saveLodging() {
    if (!lDraft?.name || !lDraft.check_in || !lDraft.check_out) return setError('請填飯店名稱與入住、退房日期')
    const { id, ...rest } = lDraft
    const old = lodgings.find((l) => l.id === id)
    const row = {
      ...rest, trip_id: tripId,
      phone: rest.phone?.trim() || null, note: rest.note?.trim() || null,
      check_in_time: rest.check_in_time || null, check_out_time: rest.check_out_time || null,
      // 換了飯店或地址就清掉舊座標，地圖會重新定位
      ...(old && (old.name !== rest.name || old.address !== rest.address) ? { lat: null, lng: null } : {}),
    }
    const { error } = id
      ? await supabase.from('lodgings').update(row).eq('id', id)
      : await supabase.from('lodgings').insert(row)
    if (error) return setError(error.message)
    setLDraft(null); setError(''); load()
  }
  async function remove(table: 'flights' | 'lodgings', id?: string) {
    if (!id || !confirm('確定刪除？')) return
    await supabase.from(table).delete().eq('id', id)
    setFDraft(null); setLDraft(null); load()
  }

  const legs: [Flight['direction'], string][] = [['outbound', '去程'], ['return', '回程']]

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>機票與飯店</h1></header>

      {legs.map(([dir, label]) => {
        const f = flights.find((x) => x.direction === dir)
        if (!f) return canEdit ? (
          <button key={dir} className="card add-card" onClick={() => newFlight(dir)}>＋ 新增{label}班機</button>
        ) : null
        return (
          <div key={dir} className="card flight" onClick={() => canEdit && editFlight(f)}>
            <div className="flight-top"><span className="pill">{label}</span><strong>{f.airline ? `${f.airline} ` : ''}{f.flight_no}</strong></div>
            <div className="flight-body">
              <a className="end" href={airportNav(f.dep_airport, f.dep_terminal)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                <span className="big-time">{fmtTimeIn(f.dep_time, f.dep_tz).split(' ')[1]}</span>
                <span>{f.dep_airport}{f.dep_terminal ? ` ${f.dep_terminal}` : ''}</span>
                <small className="muted">{fmtTimeIn(f.dep_time, f.dep_tz).split(' ')[0]}</small>
              </a>
              <div className="flight-line">✈</div>
              <a className="end right" href={airportNav(f.arr_airport, f.arr_terminal)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                <span className="big-time">{fmtTimeIn(f.arr_time, f.arr_tz).split(' ')[1]}</span>
                <span>{f.arr_airport}{f.arr_terminal ? ` ${f.arr_terminal}` : ''}</span>
                <small className="muted">{fmtTimeIn(f.arr_time, f.arr_tz).split(' ')[0]}</small>
              </a>
            </div>
            {f.booking_ref && <small className="muted">訂位代號 {f.booking_ref}</small>}
          </div>
        )
      })}

      <h2 className="section">飯店</h2>
      {lodgings.map((l) => (
        <div key={l.id} className="card hotel" onClick={() => canEdit && setLDraft(l)}>
          <a href={navUrl({ place_name: l.name, address: l.address })} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
            <strong>🏨 {l.name} ↗</strong>
          </a>
          <div className="muted">
            {fmtDay(l.check_in)} {hm(l.check_in_time) ? hm(l.check_in_time) + ' 後' : ''}入住 → {fmtDay(l.check_out)} {hm(l.check_out_time) ? hm(l.check_out_time) + ' 前' : ''}退房
          </div>
          {l.address && <small className="muted">{l.address}</small>}
          {l.phone && <a className="hotel-tel" href={`tel:${l.phone.replace(/[^\d+]/g, '')}`} onClick={(e) => e.stopPropagation()}>📞 {l.phone}</a>}
          {l.booking_ref && <small className="muted">訂房編號 {l.booking_ref}</small>}
          {l.note && <small className="pre">{l.note}</small>}
        </div>
      ))}
      {canEdit && (
        <button className="card add-card" onClick={() => setLDraft({ name: '', address: null, check_in: trip.start_date, check_out: trip.end_date, booking_ref: null })}>
          ＋ 新增飯店
        </button>
      )}

      {fDraft && (
        <Sheet title={`${fDraft.direction === 'outbound' ? '去程' : '回程'}班機`} onClose={() => { setFDraft(null); setError('') }}>
          <div className="row2">
            <label className="field"><span>航空公司</span>
              <input value={fDraft.airline ?? ''} onChange={(e) => setFDraft({ ...fDraft, airline: e.target.value })} placeholder="中華航空" /></label>
            <label className="field"><span>航班編號</span>
              <input value={fDraft.flight_no} onChange={(e) => setFDraft({ ...fDraft, flight_no: e.target.value })} placeholder="CI110" /></label>
          </div>
          <p className="muted small">起飛與抵達都填當地時間。</p>
          <div className="row2">
            <label className="field"><span>起飛機場</span>
              <input value={fDraft.dep_airport} onChange={(e) => setFDraft({ ...fDraft, dep_airport: e.target.value })} /></label>
            <label className="field"><span>航廈</span>
              <input value={fDraft.dep_terminal ?? ''} onChange={(e) => setFDraft({ ...fDraft, dep_terminal: e.target.value })} placeholder="T1" /></label>
          </div>
          <div className="row2">
            <label className="field"><span>起飛時間</span>
              <input type="datetime-local" value={fDraft.depLocal} onChange={(e) => setFDraft({ ...fDraft, depLocal: e.target.value })} /></label>
            <label className="field"><span>時區</span>
              <select value={fDraft.dep_tz} onChange={(e) => setFDraft({ ...fDraft, dep_tz: e.target.value })}>
                {TZ.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </div>
          <div className="row2">
            <label className="field"><span>抵達機場</span>
              <input value={fDraft.arr_airport} onChange={(e) => setFDraft({ ...fDraft, arr_airport: e.target.value })} /></label>
            <label className="field"><span>航廈</span>
              <input value={fDraft.arr_terminal ?? ''} onChange={(e) => setFDraft({ ...fDraft, arr_terminal: e.target.value })} /></label>
          </div>
          <div className="row2">
            <label className="field"><span>抵達時間</span>
              <input type="datetime-local" value={fDraft.arrLocal} onChange={(e) => setFDraft({ ...fDraft, arrLocal: e.target.value })} /></label>
            <label className="field"><span>時區</span>
              <select value={fDraft.arr_tz} onChange={(e) => setFDraft({ ...fDraft, arr_tz: e.target.value })}>
                {TZ.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          </div>
          <div className="row2">
            <label className="field"><span>預辦登機開放（起飛前幾小時）</span>
              <input type="number" min={1} value={fDraft.checkin_hours} onChange={(e) => setFDraft({ ...fDraft, checkin_hours: +e.target.value })} /></label>
            <label className="field"><span>訂位代號</span>
              <input value={fDraft.booking_ref ?? ''} onChange={(e) => setFDraft({ ...fDraft, booking_ref: e.target.value })} /></label>
          </div>
          <label className="field"><span>航空公司線上報到網址</span>
            <input value={fDraft.checkin_url ?? ''} onChange={(e) => setFDraft({ ...fDraft, checkin_url: e.target.value })} placeholder="https://..." /></label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary big" onClick={saveFlight}>儲存（會自動產生必辦事項）</button>
          {fDraft.id && <button className="btn ghost danger" onClick={() => remove('flights', fDraft.id)}>刪除班機</button>}
        </Sheet>
      )}

      {lDraft && (
        <Sheet title="飯店" onClose={() => { setLDraft(null); setError('') }}>
          <label className="field"><span>飯店名稱</span>
            <input value={lDraft.name} onChange={(e) => setLDraft({ ...lDraft, name: e.target.value })} /></label>
          <label className="field"><span>地址（可空，導航用）</span>
            <input value={lDraft.address ?? ''} onChange={(e) => setLDraft({ ...lDraft, address: e.target.value })} /></label>
          <div className="row2">
            <label className="field"><span>入住</span>
              <input type="date" value={lDraft.check_in} onChange={(e) => setLDraft({ ...lDraft, check_in: e.target.value })} /></label>
            <label className="field"><span>退房</span>
              <input type="date" value={lDraft.check_out} onChange={(e) => setLDraft({ ...lDraft, check_out: e.target.value })} /></label>
          </div>
          <div className="row2">
            <label className="field"><span>入住時間（幾點後）</span>
              <input type="time" value={hm(lDraft.check_in_time)} onChange={(e) => setLDraft({ ...lDraft, check_in_time: e.target.value })} /></label>
            <label className="field"><span>退房時間（幾點前）</span>
              <input type="time" value={hm(lDraft.check_out_time)} onChange={(e) => setLDraft({ ...lDraft, check_out_time: e.target.value })} /></label>
          </div>
          <label className="field"><span>電話</span>
            <input type="tel" inputMode="tel" value={lDraft.phone ?? ''} placeholder="例如 +81-92-000-0000" onChange={(e) => setLDraft({ ...lDraft, phone: e.target.value })} /></label>
          <label className="field"><span>訂房編號</span>
            <input value={lDraft.booking_ref ?? ''} onChange={(e) => setLDraft({ ...lDraft, booking_ref: e.target.value })} /></label>
          <label className="field"><span>備註（早餐時間、寄放行李、溫泉開放時間等）</span>
            <textarea className="note-input" rows={2} value={lDraft.note ?? ''} onChange={(e) => setLDraft({ ...lDraft, note: e.target.value })} /></label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary big" onClick={saveLodging}>儲存</button>
          {lDraft.id && <button className="btn ghost danger" onClick={() => remove('lodgings', lDraft.id)}>刪除飯店</button>}
        </Sheet>
      )}
    </div>
  )
}
