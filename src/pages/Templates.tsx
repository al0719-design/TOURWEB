import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useTrip } from '../lib/useTrip'
import Sheet from '../components/Sheet'

interface Tpl {
  id: string; kind: string; title: string; url: string | null; enabled: boolean; sort_order: number
  anchor: 'outbound' | 'return'; offset_hours: number | null; note: string | null
}
const BUILTIN: Record<string, string> = { vjw: '預設', checkin_out: '預設', checkin_return: '預設', tax_refund: '預設' }
const isCheckin = (k: string) => k === 'checkin_out' || k === 'checkin_return'

/** 「起飛前 3 天」「起飛前 5 小時」 */
function timing(t: Pick<Tpl, 'anchor' | 'offset_hours' | 'kind'>) {
  const base = t.anchor === 'outbound' ? '去程' : '回程'
  if (t.offset_hours == null) return `${base}起飛前（依班機卡的預辦登機時間）`
  const h = Number(t.offset_hours)
  if (h === 0) return `${base}起飛時`
  return `${base}起飛前 ${h % 24 === 0 ? `${h / 24} 天` : `${h} 小時`}`
}

/** 必辦事項範本：每次依班機自動產生必辦事項時使用（用的是旅行創建者的範本） */
export default function Templates() {
  const { tripId } = useParams()
  const { trip, role } = useTrip(tripId)
  const [list, setList] = useState<Tpl[] | null>(null)
  const [edit, setEdit] = useState<(Partial<Tpl> & { unit?: 'h' | 'd'; amount?: string }) | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const isOwner = role === 'owner'
  const ended = trip?.status === 'ended'

  async function load() {
    await supabase.rpc('seed_my_task_templates')
    const { data: u } = await supabase.auth.getUser()
    const { data } = await supabase.from('task_templates').select('*').eq('user_id', u.user?.id).order('sort_order')
    setList((data ?? []) as Tpl[])
  }
  useEffect(() => { load() }, [])

  function openEdit(t?: Tpl) {
    const h = t?.offset_hours
    setEdit(t
      ? { ...t, unit: h != null && h % 24 === 0 && h > 0 ? 'd' : 'h', amount: h == null ? '' : String(h % 24 === 0 && h > 0 ? h / 24 : h) }
      : { kind: 'custom', title: '', anchor: 'outbound', enabled: true, unit: 'd', amount: '1' })
  }

  async function save() {
    if (!edit?.title?.trim()) return alert('請填名稱')
    const n = edit.amount?.trim() === '' ? null : Number(edit.amount)
    if (n != null && (!Number.isFinite(n) || n < 0)) return alert('時間請填 0 以上的數字')
    if (n == null && !isCheckin(edit.kind ?? '')) return alert('請填提醒時間')
    const { data: u } = await supabase.auth.getUser()
    const row = {
      user_id: u.user!.id, kind: edit.kind ?? 'custom', title: edit.title.trim(), url: edit.url?.trim() || null,
      note: edit.note?.trim() || null, anchor: edit.anchor ?? 'outbound', enabled: edit.enabled ?? true,
      offset_hours: n == null ? null : edit.unit === 'd' ? n * 24 : n,
      sort_order: edit.sort_order ?? (list?.length ?? 0) + 10,
    }
    const r = edit.id ? await supabase.from('task_templates').update(row).eq('id', edit.id) : await supabase.from('task_templates').insert(row)
    if (r.error) return alert('儲存失敗：' + r.error.message)
    setEdit(null); setMsg('已儲存。按下面「套用到這趟旅行」才會更新目前這趟的必辦事項。'); load()
  }
  async function toggle(t: Tpl) {
    setList((l) => l?.map((x) => (x.id === t.id ? { ...x, enabled: !x.enabled } : x)) ?? null)
    await supabase.from('task_templates').update({ enabled: !t.enabled }).eq('id', t.id)
    setMsg('已更新。按下面「套用到這趟旅行」才會更新目前這趟的必辦事項。')
  }
  async function remove() {
    if (!edit?.id || !confirm(`刪除範本「${edit.title}」？`)) return
    await supabase.from('task_templates').delete().eq('id', edit.id)
    setEdit(null); load()
  }
  async function apply() {
    setBusy(true)
    const { error } = await supabase.rpc('apply_task_templates', { p_trip: tripId })
    setBusy(false)
    setMsg(error ? '套用失敗：' + error.message : '已套用到這趟旅行。已打勾的事項會保留；關掉的範本會移除還沒完成的事項。')
  }

  return (
    <div className="page">
      <header className="topbar"><Link to={`/trip/${tripId}/settings`} className="back">‹ 設定</Link><h1>必辦事項範本</h1></header>
      <p className="muted small">存好班機後，網站會依這些範本自動產生必辦事項，出現在主畫面對應的日子並推播提醒。範本跟著你的帳號，之後你建立的每趟旅行都會用到。</p>

      <div className="card">
        {list?.map((t) => (
          <div key={t.id} className="member-row">
            <input type="checkbox" checked={t.enabled} onChange={() => toggle(t)} aria-label="啟用" />
            <button className="doc-main" onClick={() => openEdit(t)}>
              <strong className={t.enabled ? '' : 'muted'}>{t.title}</strong>
              <span className="muted small">{timing(t)}{BUILTIN[t.kind] ? ' · 預設' : ''}</span>
            </button>
            <span className="go">›</span>
          </div>
        ))}
        <button className="btn big" onClick={() => openEdit()}>＋ 新增自訂事項</button>
      </div>

      {msg && <p className="small">{msg}</p>}
      {isOwner && !ended
        ? <button className="btn primary big" disabled={busy} onClick={apply}>{busy ? '套用中…' : '套用到這趟旅行'}</button>
        : <p className="muted small">這趟旅行的必辦事項是依創建者的範本產生；你在這裡改的範本，會用在你自己建立的旅行。</p>}

      {edit && (
        <Sheet title={edit.id ? '編輯範本' : '新增自訂事項'} onClose={() => setEdit(null)}>
          <label className="field"><span>名稱</span>
            <input value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="例如：換日圓現金、買網卡" /></label>
          {!BUILTIN[edit.kind ?? ''] && (
            <label className="field"><span>依哪一段班機</span>
              <select value={edit.anchor} onChange={(e) => setEdit({ ...edit, anchor: e.target.value as Tpl['anchor'] })}>
                <option value="outbound">去程</option><option value="return">回程</option>
              </select></label>
          )}
          <div className="row2">
            <label className="field"><span>起飛前{isCheckin(edit.kind ?? '') ? '（空白＝依班機卡）' : ''}</span>
              <input inputMode="decimal" value={edit.amount ?? ''} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} /></label>
            <label className="field"><span>單位</span>
              <select value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value as 'h' | 'd' })}>
                <option value="d">天</option><option value="h">小時</option>
              </select></label>
          </div>
          {isCheckin(edit.kind ?? '')
            ? <p className="muted small">報到網址用班機卡上填的航空公司網址。</p>
            : <label className="field"><span>點下去打開的網址（可空）</span>
                <input type="url" value={edit.url ?? ''} onChange={(e) => setEdit({ ...edit, url: e.target.value })} placeholder="https://" /></label>}
          {edit.kind !== 'tax_refund' && (
            <label className="field"><span>說明（沒有網址時，點下去會展開這段）</span>
              <textarea rows={3} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></label>
          )}
          <button className="btn primary big" onClick={save}>儲存</button>
          {edit.id && !BUILTIN[edit.kind ?? ''] && <button className="btn ghost danger" onClick={remove}>刪除這個範本</button>}
          {edit.id && BUILTIN[edit.kind ?? ''] && <p className="muted small">預設項目不能刪除，不需要的話把左邊的勾取消即可。</p>}
        </Sheet>
      )}
    </div>
  )
}
