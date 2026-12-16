import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { notifyQuotaChanged, useAiQuota } from '../lib/aiQuota'
import QuotaOut from '../components/QuotaOut'
import { useTrip } from '../lib/useTrip'
import { fmtDay, todayIso } from '../lib/util'
import Sheet from '../components/Sheet'
import { toB64, compressImage, quotaResetLabel } from '../lib/image'

export const CATS: [string, string][] = [
  ['food', '🍽 餐飲'], ['transport', '🚄 交通'], ['lodging', '🏨 住宿'], ['ticket', '🎫 門票'],
  ['shopping', '🛍 購物'], ['drugstore', '💊 藥妝'], ['other', '• 其他'],
]
export const PAYS: [string, string][] = [['cash', '現金'], ['card', '信用卡'], ['ic', '交通卡'], ['mobile', '行動支付']]
const catIcon = (c: string) => (CATS.find(([k]) => k === c)?.[1] ?? '•').split(' ')[0]
const payLabel = (p: string) => PAYS.find(([k]) => k === p)?.[1] ?? p

interface Member { user_id: string; display_name: string }
interface Expense {
  id: string; spent_on: string; title: string | null; category: string; amount: number; currency: Cur
  payment_method: string; payer_id: string; tax_free: boolean
  receipt_path?: string | null; receipt_items?: Receipt | ReceiptItem[] | null
  expense_shares: { user_id: string; amount: number }[]
}

type Cur = 'JPY' | 'TWD'
interface ReceiptItem { ja: string; zh: string; price: number; qty?: number; tax_rate?: number; mark?: string }
interface TaxRow { rate: number; base: number; tax: number }
/** 收據辨識結果，存在 expenses.receipt_items（舊資料只有品項陣列） */
interface Receipt {
  v: 2; items: ReceiptItem[]
  tax_mode: 'inclusive' | 'exclusive' | 'none' | 'unknown'; subtotal: number; tax_rows: TaxRow[]; tax_total: number
  discount: number; dine: '' | 'eat_in' | 'take_out'; time?: string; cash_received?: number; change?: number; store_ja?: string
}
const asReceipt = (x: unknown): Receipt | null =>
  !x ? null : Array.isArray(x)
    ? { v: 2, items: x as ReceiptItem[], tax_mode: 'unknown', subtotal: 0, tax_rows: [], tax_total: 0, discount: 0, dine: '' }
    : (x as Receipt)
const TAX_MODE: Record<string, string> = { inclusive: '內含稅（内税）', exclusive: '外加稅（外税）', none: '免稅／無稅', unknown: '' }
const rateLabel = (r?: number) => (r === 8 ? '8%' : r === 0 ? '非課稅' : r === 10 ? '10%' : '')

const RATE_KEY = 'tourweb.jpyToTwd'
const CUR_KEY = 'tourweb.lastCurrency'
const SYM: Record<Cur, string> = { JPY: '¥', TWD: 'NT$' }
const money = (n: number, c: Cur) => `${SYM[c]}${Math.round(n).toLocaleString()}`

/** 記帳：總覽與結算、依日期分組的列表、底部彈出快速新增 */
export default function Expenses({ openNew = false }: { openNew?: boolean }) {
  const { tripId } = useParams()
  const nav = useNavigate()
  const { canEdit } = useTrip(tripId)
  const [me, setMe] = useState('')
  const [members, setMembers] = useState<Member[]>([])
  const [list, setList] = useState<Expense[]>([])
  const [rate, setRate] = useState(localStorage.getItem(RATE_KEY) ?? '')
  const [editing, setEditing] = useState<Expense | 'new' | null>(openNew ? 'new' : null)

  async function load() {
    const { data: u } = await supabase.auth.getUser()
    setMe(u.user?.id ?? '')
    const [{ data: ms }, { data: ex }] = await Promise.all([
      supabase.from('trip_members').select('user_id, display_name').eq('trip_id', tripId).eq('status', 'approved'),
      supabase.from('expenses').select('*, expense_shares(user_id, amount)').eq('trip_id', tripId)
        .order('spent_on', { ascending: false }).order('created_at', { ascending: false }),
    ])
    setMembers((ms ?? []) as Member[])
    setList((ex ?? []) as Expense[])
  }
  useEffect(() => {
    load()
    const ch = supabase.channel(`exp-${tripId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: `trip_id=eq.${tripId}` }, load)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [tripId])

  const name = (id: string) => members.find((m) => m.user_id === id)?.display_name ?? '？'
  const r = rate && +rate > 0 ? +rate : 0
  const twd = (n: number, c: Cur = 'JPY') => (c === 'JPY' && r ? ` ≈ NT$${Math.round(n * r).toLocaleString()}` : '')

  // 結算：每人淨額 = 付出 − 應付，依幣別各自計算；有填匯率時另外合併成台幣一次結清
  function settle(rows: Expense[], toTwd: boolean) {
    const net: Record<string, number> = {}
    const k = (c: Cur) => (toTwd && c === 'JPY' ? r : 1)
    for (const e of rows) {
      net[e.payer_id] = (net[e.payer_id] ?? 0) + +e.amount * k(e.currency)
      for (const sh of e.expense_shares) net[sh.user_id] = (net[sh.user_id] ?? 0) - +sh.amount * k(e.currency)
    }
    const debtors = Object.entries(net).filter(([, v]) => v < -0.5).map(([id, v]) => [id, -v] as [string, number])
    const creditors = Object.entries(net).filter(([, v]) => v > 0.5).map(([id, v]) => [id, v] as [string, number])
    debtors.sort((a, b) => b[1] - a[1]); creditors.sort((a, b) => b[1] - a[1])
    const out: [string, string, number][] = []
    let i = 0, j = 0
    while (i < debtors.length && j < creditors.length) {
      const amt = Math.min(debtors[i][1], creditors[j][1])
      out.push([debtors[i][0], creditors[j][0], amt])
      debtors[i][1] -= amt; creditors[j][1] -= amt
      if (debtors[i][1] < 0.5) i++
      if (creditors[j][1] < 0.5) j++
    }
    return out
  }

  const stats = useMemo(() => {
    const by = (c: Cur) => list.filter((e) => e.currency === c)
    const sum = (rows: Expense[]) => rows.reduce((a, e) => a + +e.amount, 0)
    const mine = (rows: Expense[]) => sum(rows.filter((e) => e.payer_id === me))
    const owe = (rows: Expense[]) => rows.flatMap((e) => e.expense_shares).filter((x) => x.user_id === me).reduce((a, x) => a + +x.amount, 0)
    const cur = (['JPY', 'TWD'] as Cur[]).filter((c) => by(c).length)
    return {
      cur,
      total: Object.fromEntries(cur.map((c) => [c, sum(by(c))])) as Record<Cur, number>,
      paid: Object.fromEntries(cur.map((c) => [c, mine(by(c))])) as Record<Cur, number>,
      owed: Object.fromEntries(cur.map((c) => [c, owe(by(c))])) as Record<Cur, number>,
      perCur: Object.fromEntries(cur.map((c) => [c, settle(by(c), false)])) as Record<Cur, [string, string, number][]>,
      combined: r && cur.length > 1 ? settle(list, true) : null,
    }
  }, [list, me, r])

  const multi = (o: Record<string, number>) =>
    stats.cur.length ? stats.cur.map((c) => money(o[c] ?? 0, c)).join(' ＋ ') : money(0, 'JPY')

  const days = [...new Set(list.map((e) => e.spent_on))]
  const closeSheet = () => { setEditing(null); if (openNew) nav(`/trip/${tripId}/expenses`, { replace: true }) }

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>記帳</h1></header>

      <section className="card summary">
        <div><small className="muted">總花費</small><strong>{multi(stats.total)}</strong><small className="muted">{twd(stats.total.JPY ?? 0)}</small></div>
        <div><small className="muted">我付了</small><strong>{multi(stats.paid)}</strong></div>
        <div><small className="muted">我應付</small><strong>{multi(stats.owed)}</strong></div>
      </section>

      <section className="card">
        <h3>結算</h3>
        {stats.cur.every((c) => stats.perCur[c].length === 0) && <p className="muted small">目前不用轉帳</p>}
        {stats.cur.map((c) => stats.perCur[c].map(([from, to, amt], n) => (
          <div key={c + n} className="member-row"><span>{name(from)} → {name(to)}</span><strong>{money(amt, c)}</strong></div>
        )))}
        {stats.combined && stats.combined.length > 0 && (
          <>
            <p className="muted small">或依匯率合併成台幣一次結清：</p>
            {stats.combined.map(([from, to, amt], n) => (
              <div key={'all' + n} className="member-row"><span>{name(from)} → {name(to)}</span><strong>{money(amt, 'TWD')}</strong></div>
            ))}
          </>
        )}
        <label className="rate">1 日圓 ＝
          <input inputMode="decimal" value={rate} placeholder="例如 0.21"
            onChange={(e) => { setRate(e.target.value); localStorage.setItem(RATE_KEY, e.target.value) }} /> 台幣
        </label>
      </section>

      {canEdit && <button className="btn primary big" onClick={() => setEditing('new')}>＋ 記一筆</button>}

      {days.map((d) => (
        <section key={d} className="card day-card">
          <strong>{fmtDay(d)}</strong>
          {list.filter((e) => e.spent_on === d).map((e) => (
            <button key={e.id} className="exp-row" onClick={() => setEditing(e)}>
              <span className="exp-icon">{catIcon(e.category)}</span>
              <span className="exp-main">
                <span>{e.title || CATS.find(([k]) => k === e.category)?.[1].split(' ')[1]}{e.tax_free && <em> 免稅</em>}</span>
                <small className="muted">{name(e.payer_id)} 付・{payLabel(e.payment_method)}・{e.expense_shares.length} 人分</small>
              </span>
              <span className="exp-amt">{money(+e.amount, e.currency)}<small className="muted">{twd(+e.amount, e.currency)}</small></span>
            </button>
          ))}
        </section>
      ))}

      {editing && (
        <ExpenseForm tripId={tripId!} me={me} members={members} canEdit={canEdit}
          initial={editing === 'new' ? null : editing} onDone={() => { closeSheet(); load() }} onClose={closeSheet} />
      )}
    </div>
  )
}

function ExpenseForm({ tripId, me, members, canEdit, initial, onDone, onClose }: {
  tripId: string; me: string; members: Member[]; canEdit: boolean; initial: Expense | null
  onDone: () => void; onClose: () => void
}) {
  const [amount, setAmount] = useState(initial ? String(initial.amount) : '')
  const [currency, setCurrency] = useState<Cur>(initial?.currency ?? ((localStorage.getItem(CUR_KEY) as Cur) || 'JPY'))
  const [category, setCategory] = useState(initial?.category ?? 'food')
  const [pay, setPay] = useState(initial?.payment_method ?? 'cash')
  const [title, setTitle] = useState(initial?.title ?? '')
  const [payer, setPayer] = useState(initial?.payer_id ?? me)
  const [day, setDay] = useState(initial?.spent_on ?? todayIso())
  const [taxFree, setTaxFree] = useState(initial?.tax_free ?? false)
  const [who, setWho] = useState<string[]>(initial ? initial.expense_shares.map((s) => s.user_id) : members.map((m) => m.user_id))
  const [custom, setCustom] = useState<Record<string, string> | null>(
    initial && new Set(initial.expense_shares.map((s) => s.amount)).size > 1
      ? Object.fromEntries(initial.expense_shares.map((s) => [s.user_id, String(s.amount)])) : null)
  const [error, setError] = useState('')
  const [receiptPath, setReceiptPath] = useState<string | null>(initial?.receipt_path ?? null)
  const [receipt, setReceipt] = useState<Receipt | null>(asReceipt(initial?.receipt_items))
  const [notes, setNotes] = useState<string[]>([])
  const [scanning, setScanning] = useState(false)
  const { quota } = useAiQuota()
  const out = quota?.out ?? false
  const [receiptUrl, setReceiptUrl] = useState('')

  /** 拍收據：存照片、請 Gemini 讀出金額等欄位，自動填入（仍可手動修改）；額度用完時只存照片，之後可補辨識 */
  async function scanReceipt(f: File | undefined) {
    if (!f) return
    setScanning(true); setError(''); setNotes([])
    try {
      const blob = await compressImage(f, 1600, 0.85)
      const path = `${tripId}/${crypto.randomUUID()}.jpg`
      const up = supabase.storage.from('receipts').upload(path, blob, { contentType: 'image/jpeg' })
      if (out) {
        const { error: upErr } = await up
        if (upErr) throw upErr
        if (receiptPath) supabase.storage.from('receipts').remove([receiptPath])
        setReceiptPath(path); setReceiptUrl(URL.createObjectURL(blob))
        setNotes(['今天的 AI 額度用完了，照片已存。請先手動填金額，額度恢復後打開這筆按「補辨識收據」。'])
        return
      }
      const parsed = recognize(blob)
      const { error: upErr } = await up
      if (!upErr) { if (receiptPath) supabase.storage.from('receipts').remove([receiptPath]); setReceiptPath(path); setReceiptUrl(URL.createObjectURL(blob)) }
      await parsed
    } catch (e) {
      setError((e as Error).message)
    } finally { setScanning(false) }
  }

  /** 已存的收據照片重新辨識（額度用完時拍的） */
  async function rescan() {
    if (!receiptPath) return
    setScanning(true); setError(''); setNotes([])
    try {
      const { data, error } = await supabase.storage.from('receipts').download(receiptPath)
      if (error || !data) throw new Error('讀不到收據照片')
      await recognize(data)
    } catch (e) {
      setError((e as Error).message)
    } finally { setScanning(false) }
  }

  async function recognize(blob: Blob) {
    {
      const { data, error: fnErr } = await supabase.functions.invoke('receipt', { body: { trip_id: tripId, image: await toB64(blob), mime: 'image/jpeg' } })
      if (fnErr) {
        const body = await (fnErr as any).context?.json?.().catch(() => null)
        if (body?.error === 'quota_exceeded') { notifyQuotaChanged(); throw new Error(`今天的免費辨識額度用完了（${quotaResetLabel()} 重置），照片已存，請手動輸入金額。`) }
        throw new Error('辨識失敗：' + (body?.error ?? fnErr.message) + '。照片已存，請手動輸入。')
      }
      const r = data as Omit<Receipt, 'v'> & { total: number; currency: Cur; store_zh: string; store_ja: string; date: string; category: string; payment: string; tax_free: boolean; notes: string[] }
      if (r.total > 0) setAmount(String(Math.round(r.total)))
      setCurrency(r.currency)
      if (CATS.some(([k]) => k === r.category)) setCategory(r.category)
      if (PAYS.some(([k]) => k === r.payment)) setPay(r.payment)
      if (r.store_zh || r.store_ja) setTitle(r.store_zh && r.store_ja && r.store_zh !== r.store_ja ? `${r.store_zh}（${r.store_ja}）` : r.store_zh || r.store_ja)
      if (/^\d{4}-\d{2}-\d{2}$/.test(r.date)) setDay(r.date)
      setTaxFree(r.tax_free)
      const rc: Receipt = {
        v: 2, items: r.items ?? [], tax_mode: r.tax_mode, subtotal: r.subtotal, tax_rows: r.tax_rows ?? [], tax_total: r.tax_total,
        discount: r.discount, dine: r.dine ?? '', time: r.time, cash_received: r.cash_received, change: r.change, store_ja: r.store_ja,
      }
      setReceipt(rc)
      // 自己對一次帳：品項加總 vs 小計、稅率別對象額 vs 合計
      const warn: string[] = []
      if (!(r.total > 0)) warn.push('沒讀到總金額，請手動輸入')
      const itemSum = rc.items.reduce((a, it) => a + (it.price || 0), 0)
      const ref = rc.subtotal || (rc.tax_mode === 'inclusive' ? r.total + rc.discount : 0)
      if (rc.items.length && ref && Math.abs(itemSum - ref) > 1 && Math.abs(itemSum - r.total) > 1)
        warn.push(`品項加總 ¥${itemSum.toLocaleString()} 和小計 ¥${ref.toLocaleString()} 對不起來，可能有品項沒讀到`)
      setNotes([...warn, ...(r.notes ?? [])])
    }
  }
  async function viewReceipt() {
    if (receiptUrl) return window.open(receiptUrl, '_blank')
    if (!receiptPath) return
    const { data } = await supabase.storage.from('receipts').download(receiptPath)
    if (data) { const u = URL.createObjectURL(data); setReceiptUrl(u); window.open(u, '_blank') }
  }

  // 從快速動作直接打開時成員可能還沒載入，載入後預設全員平分、付款人為自己
  useEffect(() => {
    if (!initial && members.length && who.length === 0) setWho(members.map((m) => m.user_id))
    if (!initial && !payer && me) setPayer(me)
  }, [members, me])

  /** 平分時除不盡的零頭依序加給前幾位，確保總和等於金額 */
  function shares(total: number): { user_id: string; amount: number }[] {
    if (custom) return Object.entries(custom).filter(([, v]) => +v > 0).map(([user_id, v]) => ({ user_id, amount: Math.round(+v) }))
    const base = Math.floor(total / who.length)
    return who.map((user_id, i) => ({ user_id, amount: base + (i < total - base * who.length ? 1 : 0) }))
  }

  async function save() {
    const total = Math.round(+amount)
    if (!(total > 0)) return setError('請輸入金額')
    if (!custom && who.length === 0) return setError('請至少選一位分帳成員')
    const sh = shares(total)
    if (custom && sh.reduce((a, s) => a + s.amount, 0) !== total) return setError('自訂金額加起來要等於總金額')
    localStorage.setItem(CUR_KEY, currency)
    const row = { trip_id: tripId, amount: total, currency, category, payment_method: pay, title: title || null,
      payer_id: payer, spent_on: day, tax_free: taxFree,
      // 收據欄位只在有收據時送出，資料庫還沒加 receipt_items 欄位時一般記帳也能存
      ...(receiptPath ? { receipt_path: receiptPath } : {}), ...(receipt ? { receipt_items: receipt } : {}) }
    let id = initial?.id
    if (id) {
      const { error } = await supabase.from('expenses').update(row).eq('id', id)
      if (error) return setError(error.message)
      await supabase.from('expense_shares').delete().eq('expense_id', id)
    } else {
      const { data, error } = await supabase.from('expenses').insert({ ...row, created_by: me }).select('id').single()
      if (error) return setError(error.message)
      id = data.id
    }
    const { error } = await supabase.from('expense_shares').insert(sh.map((s) => ({ ...s, expense_id: id, trip_id: tripId })))
    if (error) return setError(error.message)
    onDone()
  }
  async function remove() {
    if (!initial || !confirm('刪除這筆？')) return
    await supabase.from('expenses').delete().eq('id', initial.id)
    if (initial.receipt_path) await supabase.storage.from('receipts').remove([initial.receipt_path])
    onDone()
  }

  return (
    <Sheet title={initial ? '這一筆' : '記一筆'} onClose={onClose}>
      <fieldset disabled={!canEdit} className="plain">
        <div className="receipt-bar">
          {canEdit && (
            <label className={`btn ${scanning ? '' : 'primary'} receipt-btn`}>
              {scanning ? (out ? '存照片中…' : '辨識中…') : out ? '📷 拍收據（先存照片）' : receiptPath ? '📷 重拍收據' : '📷 拍收據自動填'}
              <input type="file" accept="image/*" capture="environment" hidden disabled={scanning}
                onChange={(e) => { scanReceipt(e.target.files?.[0]); e.target.value = '' }} />
            </label>
          )}
          {receiptPath && <button type="button" className="btn" onClick={viewReceipt}>🧾 看收據</button>}
          {canEdit && receiptPath && !receipt && !out && !scanning && <button type="button" className="btn" onClick={rescan}>🔁 補辨識收據</button>}
        </div>
        {canEdit && out && <QuotaOut feature="receipt" compact />}
        {notes.map((n, i) => <p key={i} className="small warn-text">⚠️ {n}</p>)}
        <div className="chips cur-toggle">
          {(['JPY', 'TWD'] as Cur[]).map((c) => (
            <button key={c} type="button" className={`chip ${currency === c ? 'on' : ''}`} onClick={() => setCurrency(c)}>
              {c === 'JPY' ? '¥ 日圓' : 'NT$ 台幣'}</button>
          ))}
        </div>
        <input className="amount-input" inputMode="numeric" placeholder={`${SYM[currency]} 金額`} value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} autoFocus={!initial} />
        <div className="chips">{CATS.map(([k, l]) => (
          <button key={k} type="button" className={`chip ${category === k ? 'on' : ''}`} onClick={() => setCategory(k)}>{l}</button>))}</div>
        <div className="chips">{PAYS.map(([k, l]) => (
          <button key={k} type="button" className={`chip ${pay === k ? 'on' : ''}`} onClick={() => setPay(k)}>{l}</button>))}</div>

        <details className="more">
          <summary>付款人、分帳、日期、名稱</summary>
          <label className="field"><span>名稱（可空）</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：一蘭拉麵" /></label>
          <div className="row2">
            <label className="field"><span>付款人</span>
              <select value={payer} onChange={(e) => setPayer(e.target.value)}>
                {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
              </select></label>
            <label className="field"><span>日期</span><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
          </div>
          <div className="split-head">
            <span>分帳</span>
            <button type="button" className="btn small" onClick={() => setCustom(custom ? null : Object.fromEntries(members.map((m) => [m.user_id, ''])))}>
              {custom ? '改回平分' : '自訂金額'}</button>
          </div>
          {members.map((m) => custom ? (
            <label key={m.user_id} className="split-row"><span>{m.display_name}</span>
              <input inputMode="numeric" value={custom[m.user_id] ?? ''} placeholder={SYM[currency]}
                onChange={(e) => setCustom({ ...custom, [m.user_id]: e.target.value.replace(/\D/g, '') })} /></label>
          ) : (
            <label key={m.user_id} className="check"><input type="checkbox" checked={who.includes(m.user_id)}
              onChange={(e) => setWho(e.target.checked ? [...who, m.user_id] : who.filter((x) => x !== m.user_id))} /> {m.display_name}</label>
          ))}
          <label className="check"><input type="checkbox" checked={taxFree} onChange={(e) => setTaxFree(e.target.checked)} /> 免稅購物（回程退稅提醒會列出）</label>
        </details>
        {receipt && (
          <details className="more" open={!initial}>
            <summary>收據明細（{receipt.items.length} 項{receipt.tax_total ? `，消費稅 ${SYM[currency]}${Math.round(receipt.tax_total).toLocaleString()}` : ''}）</summary>
            {receipt.items.map((it, i) => (
              <div key={i} className="rc-item">
                <span>
                  {rateLabel(it.tax_rate) && <em className={`rate r${it.tax_rate}`}>{rateLabel(it.tax_rate)}</em>}
                  <strong>{it.zh}</strong>
                  <small className="muted"> {it.ja}{it.mark ? ` ${it.mark}` : ''}{it.qty && it.qty > 1 ? ` ×${it.qty}` : ''}</small>
                </span>
                <span className={it.price < 0 ? 'neg' : ''}>{SYM[currency]}{Math.round(it.price).toLocaleString()}</span>
              </div>
            ))}
            <div className="rc-sum">
              {receipt.subtotal > 0 && <div><span>小計</span><span>{SYM[currency]}{receipt.subtotal.toLocaleString()}</span></div>}
              {receipt.tax_rows.map((t, i) => (
                <div key={i}><span>{t.rate === 0 ? '非課稅' : `${t.rate}% 對象`}</span>
                  <span>{SYM[currency]}{Math.round(t.base).toLocaleString()}{t.tax ? `（稅 ${SYM[currency]}${Math.round(t.tax).toLocaleString()}）` : ''}</span></div>
              ))}
              {receipt.tax_total > 0 && <div><span>消費稅合計</span><span>{SYM[currency]}{Math.round(receipt.tax_total).toLocaleString()}</span></div>}
              {receipt.discount > 0 && <div><span>折扣／點數</span><span className="neg">−{SYM[currency]}{Math.round(receipt.discount).toLocaleString()}</span></div>}
              <div className="rc-total"><span>合計</span><span>{SYM[currency]}{(+amount || 0).toLocaleString()}</span></div>
              <p className="muted small">
                {[TAX_MODE[receipt.tax_mode], receipt.dine === 'eat_in' ? '內用（10%）' : receipt.dine === 'take_out' ? '外帶（8%）' : '', receipt.time ? `時間 ${receipt.time}` : '',
                  receipt.cash_received ? `付 ${SYM[currency]}${receipt.cash_received.toLocaleString()}` : '', receipt.change ? `找 ${SYM[currency]}${receipt.change.toLocaleString()}` : '']
                  .filter(Boolean).join(' · ')}
              </p>
            </div>
          </details>
        )}
      </fieldset>
      {error && <p className="error">{error}</p>}
      {canEdit && <button className="btn primary big" onClick={save}>儲存</button>}
      {canEdit && initial && <button className="btn ghost danger" onClick={remove}>刪除這筆</button>}
    </Sheet>
  )
}
