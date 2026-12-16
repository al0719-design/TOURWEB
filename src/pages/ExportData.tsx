import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { fetchAll } from '../lib/fetchAll'
import { daysBetween, fmtTimeIn, hhmm } from '../lib/util'
import { CATEGORIES } from './Itinerary'
import { CATS, PAYS } from './Expenses'
import { TYPES } from './Docs'

type Row = Record<string, string | number | boolean | null>
const lab = (list: [string, string][], k: string) => list.find(([x]) => x === k)?.[1].replace(/^\S+\s/, '') ?? k
const tw = (ts: string | null) => (ts ? fmtTimeIn(ts, 'Asia/Tokyo') : '')

/** 匯出資料：整理成一個 Excel 檔（每類一個工作表），旅行結束後也能匯出 */
export default function ExportData() {
  const { tripId } = useParams()
  const { trip } = useTrip(tripId)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [opts, setOpts] = useState({ itinerary: true, flights: true, expenses: true, menus: true, diary: true, tracks: true, docs: true })

  async function build() {
    if (!trip) return
    setBusy('整理資料中…'); setMsg('')
    try {
      const q = (t: string, cols = '*') => supabase.from(t).select(cols).eq('trip_id', tripId)
      const [{ data: members }, { data: { user } }] = await Promise.all([
        supabase.from('trip_members').select('user_id, display_name').eq('trip_id', tripId), supabase.auth.getUser()])
      const name = (id: string | null) => members?.find((m) => m.user_id === id)?.display_name ?? '成員'
      const days = daysBetween(trip.start_date, trip.end_date)
      const sheets: [string, Row[]][] = []

      if (opts.itinerary) {
        const [{ data: it }, { data: tk }] = await Promise.all([q('itinerary_items'), q('trip_tasks')])
        const rows = ((it ?? []) as any[]).sort((a, b) => a.day.localeCompare(b.day) || (a.start_time ?? '99').localeCompare(b.start_time ?? '99') || a.sort_order - b.sort_order)
        sheets.push(['行程', rows.map((i) => ({
          日期: i.day, 天數: `Day ${days.indexOf(i.day) + 1}`, 時間: hhmm(i.start_time), 類別: lab(CATEGORIES, i.category), 名稱: i.title,
          地點: i.place_name, 地址: i.address, 備註: i.note, 已排定: i.is_scheduled ? '是' : '', 已完成: i.done ? '是' : '',
        }))])
        sheets.push(['必辦事項', ((tk ?? []) as any[]).sort((a, b) => (a.due_at ?? '').localeCompare(b.due_at ?? '')).map((t) => ({
          事項: t.title, '提醒時間（日本）': tw(t.due_at), 網址: t.url, 說明: t.note, 已完成: t.done ? '是' : '',
        }))])
      }
      if (opts.flights) {
        const [{ data: fl }, { data: lo }] = await Promise.all([q('flights'), q('lodgings')])
        sheets.push(['班機', ((fl ?? []) as any[]).sort((a, b) => a.dep_time.localeCompare(b.dep_time)).map((f) => ({
          方向: f.direction === 'outbound' ? '去程' : '回程', 航空公司: f.airline, 航班: f.flight_no,
          出發: `${f.dep_airport}${f.dep_terminal ? ' ' + f.dep_terminal : ''}`, '起飛（當地）': fmtTimeIn(f.dep_time, f.dep_tz),
          抵達: `${f.arr_airport}${f.arr_terminal ? ' ' + f.arr_terminal : ''}`, '抵達（當地）': fmtTimeIn(f.arr_time, f.arr_tz),
          訂位代號: f.booking_ref ?? null,
        }))])
        sheets.push(['住宿', ((lo ?? []) as any[]).sort((a, b) => a.check_in.localeCompare(b.check_in)).map((l) => ({
          飯店: l.name, 入住: l.check_in, 退房: l.check_out, 地址: l.address, 電話: l.phone ?? null, 訂房代號: l.booking_ref, 備註: l.note ?? null,
        }))])
      }
      if (opts.expenses) {
        const [{ data: ex }, { data: sh }] = await Promise.all([q('expenses'), q('expense_shares')])
        const ppl = (members ?? []).map((m) => m.user_id)
        sheets.push(['記帳', ((ex ?? []) as any[]).sort((a, b) => a.spent_on.localeCompare(b.spent_on) || a.created_at.localeCompare(b.created_at)).map((e) => {
          const r: Row = {
            日期: e.spent_on, 名稱: e.title, 類別: lab(CATS, e.category), 金額: Number(e.amount), 幣別: e.currency === 'TWD' ? '台幣' : '日圓',
            付款方式: lab(PAYS, e.payment_method), 付款人: name(e.payer_id), 免稅: e.tax_free ? '是' : '',
          }
          for (const p of ppl) {
            const s = (sh ?? []).find((x: any) => x.expense_id === e.id && x.user_id === p) as any
            r[`${name(p)} 分攤`] = s ? Number(s.amount) : null
          }
          return r
        })])
        // 收據品項另外一張表
        const items = ((ex ?? []) as any[]).flatMap((e) => {
          const list = Array.isArray(e.receipt_items) ? e.receipt_items : e.receipt_items?.items ?? []
          return list.map((it: any) => ({ 日期: e.spent_on, 店家: e.title, 品項: it.zh || it.ja, 原文: it.ja, 數量: it.qty ?? 1, 金額: it.price, 稅率: it.tax_rate != null ? `${it.tax_rate}%` : '' }))
        })
        if (items.length) sheets.push(['收據品項', items])
      }
      if (opts.menus) {
        const { data: ms } = await supabase.from('menu_scans').select('created_at, items, user_id').eq('trip_id', tripId).eq('status', 'done').order('created_at')
        sheets.push(['菜單翻譯', ((ms ?? []) as any[]).flatMap((m, n) => (m.items ?? []).map((it: any) => ({
          時間: tw(m.created_at), 第幾張: n + 1, 拍攝者: name(m.user_id), 中文: it.zh, 日文: it.ja,
          價格: it.price ?? it.price_text ?? null, 備註: [it.unit, it.tax].filter(Boolean).join(' '),
        })))])
      }
      if (opts.menus) {
        // 語音翻譯紀錄只有自己的（和網站上一樣，別人看不到）
        const { data: vt } = await supabase.from('voice_translations').select('*').eq('trip_id', tripId).eq('user_id', user?.id).order('at')
        if (vt?.length) sheets.push(['語音翻譯', (vt as any[]).map((v) => ({
          '時間（日本）': tw(v.at), 方向: v.source_lang === 'zh' ? '中文 → 日文' : '日文 → 中文', 原文: v.source_text, 翻譯: v.translated_text,
          羅馬拼音: v.romaji, 補充: v.note, 地點: v.place, 緯度: v.lat, 經度: v.lng,
        }))])
      }
      if (opts.diary) {
        const { data: di } = await q('diary_entries')
        sheets.push(['日記', ((di ?? []) as any[]).filter((d) => d.body?.trim()).sort((a, b) => a.day.localeCompare(b.day))
          .map((d) => ({ 日期: d.day, 作者: name(d.user_id), 心情: d.mood, 內容: d.body, 分享給同行者: d.shared ? '是' : (d.user_id === user?.id ? '否（只有自己）' : '') }))])
      }
      if (opts.docs) {
        const { data: dc } = await q('documents')
        sheets.push(['票券', ((dc ?? []) as any[]).map((d) => ({ 名稱: d.title, 類型: lab(TYPES, d.doc_type), 使用日期: d.valid_on, 備註: d.note, 有附檔: d.file_path ? '是' : '' }))])
      }
      if (opts.tracks) {
        const { data: ci } = await q('checkins')
        sheets.push(['打卡', ((ci ?? []) as any[]).sort((a, b) => a.at.localeCompare(b.at)).map((c) => ({
          '時間（日本）': tw(c.at), 成員: name(c.user_id), 地點: c.place, 一句話: c.note, 緯度: c.lat, 經度: c.lng,
          Google地圖: `https://www.google.com/maps?q=${c.lat},${c.lng}`,
        }))])
        setBusy('整理足跡中…')
        const tp = await fetchAll<any>((from, to) => supabase.from('track_points').select('user_id, at, lat, lng, kind, source').eq('trip_id', tripId).order('at').range(from, to))
        if (tp.length) sheets.push(['足跡', tp.map((t) => ({
          '時間（日本）': tw(t.at), 成員: name(t.user_id), 緯度: t.lat, 經度: t.lng, 類型: t.kind === 'visit' ? '停留' : '移動', 來源: t.source === 'timeline' ? 'Google 時間軸' : '網站記錄',
        }))])
      }

      setBusy('產生 Excel…')
      const XLSX = await import('xlsx')
      const wb = XLSX.utils.book_new()
      for (const [n, rows] of sheets) {
        const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ 說明: '沒有資料' }])
        // 欄寬依內容估算（中文算兩格），上限 50
        const keys = Object.keys(rows[0] ?? { 說明: '' })
        ws['!cols'] = keys.map((k) => ({ wch: Math.min(50, Math.max(...[k, ...rows.slice(0, 200).map((r) => String(r[k] ?? ''))].map((v) => [...v.split('\n')[0]].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 2 : 1), 0))) + 2) }))
        XLSX.utils.book_append_sheet(wb, ws, n)
      }
      const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
      const fname = `${trip.name.replace(/[^\p{L}\p{N} _-]/gu, '')} 旅行紀錄.xlsx`
      const file = new File([buf], fname, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      await deliver(file)
      setMsg(`已匯出 ${sheets.length} 個工作表。`)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setMsg('匯出失敗：' + (e as Error).message)
    } finally { setBusy('') }
  }

  /** iPhone 主畫面 App 不能直接下載：能分享就用分享選單（可存到「檔案」或傳 LINE），否則一般下載 */
  async function deliver(file: File) {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: file.name }); return }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file); a.download = file.name
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  }

  const OPT: [keyof typeof opts, string][] = [
    ['itinerary', '行程與必辦事項'], ['flights', '班機與住宿'], ['expenses', '記帳明細（含分攤、收據品項）'],
    ['menus', '翻譯紀錄（菜單、自己的語音翻譯）'], ['diary', '日記（自己的，和別人分享給你的）'], ['docs', '票券清單（不含圖片）'], ['tracks', '打卡與足跡'],
  ]

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}/settings`} className="back">‹ 設定</Link><h1>匯出資料</h1></header>
      <div className="card">
        <p className="muted small">整理成一個 Excel 檔，每一類一個工作表。iPhone 會跳出分享選單，可以選「儲存到檔案」或傳到 LINE、Email。</p>
        {OPT.map(([k, l]) => (
          <label key={k} className="check"><input type="checkbox" checked={opts[k]} onChange={(e) => setOpts({ ...opts, [k]: e.target.checked })} /> {l}</label>
        ))}
        <button className="btn primary big" disabled={!!busy || !trip} onClick={build}>{busy || '匯出 Excel'}</button>
        {msg && <p className="small">{msg}</p>}
      </div>
      <p className="muted small">照片在相簿頁下載；票券圖片可在票券頁打開後長按儲存。</p>
    </div>
  )
}
