import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import { fmtDay, todayIso } from '../lib/util'
import Sheet from '../components/Sheet'

const CATS: [string, string][] = [
  ['food', '🍽 餐飲'], ['transport', '🚄 交通'], ['lodging', '🏨 住宿'], ['ticket', '🎫 門票'],
  ['shopping', '🛍 購物'], ['drugstore', '💊 藥妝'], ['other', '• 其他'],
]
const PAYS: [string, string][] = [['cash', '現金'], ['card', '信用卡'], ['ic', '交通卡'], ['mobile', '行動支付']]
const catIcon = (c: string) => (CATS.find(([k]) => k === c)?.[1] ?? '•').split(' ')[0]
const payLabel = (p: string) => PAYS.find(([k]) => k === p)?.[1] ?? p

interface Member { user_id: string; display_name: string }
interface Expense {
  id: string; spent_on: string; title: string | null; category: string; amount_jpy: number
  payment_method: string; payer_id: string; tax_free: boolean
  expense_shares: { user_id: string; amount_jpy: number }[]
}

const RATE_KEY = 'tourweb.jpyToTwd'
const yen = (n: number) => `¥${Math.round(n).toLocaleString()}`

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
      supabase.from('expenses').select('*, expense_shares(user_id, amount_jpy)').eq('trip_id', tripId)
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
  const twd = (n: number) => (rate && +rate > 0 ? ` ≈ NT$${Math.round(n * +rate).toLocaleString()}` : '')

  // 結算：每人淨額 = 付出 − 應付；用最少次數轉帳配對
  const { total, paid, owed, transfers } = useMemo(() => {
    const net: Record<string, number> = {}
    let total = 0
    for (const e of list) {
      total += +e.amount_jpy
      net[e.payer_id] = (net[e.payer_id] ?? 0) + +e.amount_jpy
      for (const s of e.expense_shares) net[s.user_id] = (net[s.user_id] ?? 0) - +s.amount_jpy
    }
    const paid = list.filter((e) => e.payer_id === me).reduce((a, e) => a + +e.amount_jpy, 0)
    const owed = list.flatMap((e) => e.expense_shares).filter((s) => s.user_id === me).reduce((a, s) => a + +s.amount_jpy, 0)
    const debtors = Object.entries(net).filter(([, v]) => v < -0.5).map(([k, v]) => [k, -v] as [string, number])
    const creditors = Object.entries(net).filter(([, v]) => v > 0.5).map(([k, v]) => [k, v] as [string, number])
    const transfers: [string, string, number][] = []
    debtors.sort((a, b) => b[1] - a[1]); creditors.sort((a, b) => b[1] - a[1])
    let i = 0, j = 0
    while (i < debtors.length && j < creditors.length) {
      const amt = Math.min(debtors[i][1], creditors[j][1])
      transfers.push([debtors[i][0], creditors[j][0], amt])
      debtors[i][1] -= amt; creditors[j][1] -= amt
      if (debtors[i][1] < 0.5) i++
      if (creditors[j][1] < 0.5) j++
    }
    return { total, paid, owed, transfers }
  }, [list, me])

  const days = [...new Set(list.map((e) => e.spent_on))]
  const closeSheet = () => { setEditing(null); if (openNew) nav(`/trip/${tripId}/expenses`, { replace: true }) }

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}`} className="back">‹ 主畫面</Link><h1>記帳</h1></header>

      <section className="card summary">
        <div><small className="muted">總花費</small><strong>{yen(total)}</strong><small className="muted">{twd(total)}</small></div>
        <div><small className="muted">我付了</small><strong>{yen(paid)}</strong></div>
        <div><small className="muted">我應付</small><strong>{yen(owed)}</strong></div>
      </section>

      <section className="card">
        <h3>結算</h3>
        {transfers.length === 0 ? <p className="muted small">目前不用轉帳</p> : transfers.map(([from, to, amt], n) => (
          <div key={n} className="member-row"><span>{name(from)} → {name(to)}</span><strong>{yen(amt)}</strong></div>
        ))}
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
              <span className="exp-amt">{yen(+e.amount_jpy)}<small className="muted">{twd(+e.amount_jpy)}</small></span>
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
  const [amount, setAmount] = useState(initial ? String(initial.amount_jpy) : '')
  const [category, setCategory] = useState(initial?.category ?? 'food')
  const [pay, setPay] = useState(initial?.payment_method ?? 'cash')
  const [title, setTitle] = useState(initial?.title ?? '')
  const [payer, setPayer] = useState(initial?.payer_id ?? me)
  const [day, setDay] = useState(initial?.spent_on ?? todayIso())
  const [taxFree, setTaxFree] = useState(initial?.tax_free ?? false)
  const [who, setWho] = useState<string[]>(initial ? initial.expense_shares.map((s) => s.user_id) : members.map((m) => m.user_id))
  const [custom, setCustom] = useState<Record<string, string> | null>(
    initial && new Set(initial.expense_shares.map((s) => s.amount_jpy)).size > 1
      ? Object.fromEntries(initial.expense_shares.map((s) => [s.user_id, String(s.amount_jpy)])) : null)
  const [error, setError] = useState('')
  // 從快速動作直接打開時成員可能還沒載入，載入後預設全員平分、付款人為自己
  useEffect(() => {
    if (!initial && members.length && who.length === 0) setWho(members.map((m) => m.user_id))
    if (!initial && !payer && me) setPayer(me)
  }, [members, me])

  /** 平分時除不盡的零頭依序加給前幾位，確保總和等於金額 */
  function shares(total: number): { user_id: string; amount_jpy: number }[] {
    if (custom) return Object.entries(custom).filter(([, v]) => +v > 0).map(([user_id, v]) => ({ user_id, amount_jpy: Math.round(+v) }))
    const base = Math.floor(total / who.length)
    return who.map((user_id, i) => ({ user_id, amount_jpy: base + (i < total - base * who.length ? 1 : 0) }))
  }

  async function save() {
    const total = Math.round(+amount)
    if (!(total > 0)) return setError('請輸入金額')
    if (!custom && who.length === 0) return setError('請至少選一位分帳成員')
    const sh = shares(total)
    if (custom && sh.reduce((a, s) => a + s.amount_jpy, 0) !== total) return setError('自訂金額加起來要等於總金額')
    const row = { trip_id: tripId, amount_jpy: total, category, payment_method: pay, title: title || null,
      payer_id: payer, spent_on: day, tax_free: taxFree }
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
    onDone()
  }

  return (
    <Sheet title={initial ? '這一筆' : '記一筆'} onClose={onClose}>
      <fieldset disabled={!canEdit} className="plain">
        <input className="amount-input" inputMode="numeric" placeholder="¥ 金額" value={amount}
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
              <input inputMode="numeric" value={custom[m.user_id] ?? ''} placeholder="¥"
                onChange={(e) => setCustom({ ...custom, [m.user_id]: e.target.value.replace(/\D/g, '') })} /></label>
          ) : (
            <label key={m.user_id} className="check"><input type="checkbox" checked={who.includes(m.user_id)}
              onChange={(e) => setWho(e.target.checked ? [...who, m.user_id] : who.filter((x) => x !== m.user_id))} /> {m.display_name}</label>
          ))}
          <label className="check"><input type="checkbox" checked={taxFree} onChange={(e) => setTaxFree(e.target.checked)} /> 免稅購物（回程退稅提醒會列出）</label>
        </details>
      </fieldset>
      {error && <p className="error">{error}</p>}
      {canEdit && <button className="btn primary big" onClick={save}>儲存</button>}
      {canEdit && initial && <button className="btn ghost danger" onClick={remove}>刪除這筆</button>}
    </Sheet>
  )
}
