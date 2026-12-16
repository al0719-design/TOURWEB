import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { quotaResetLabel } from '../lib/image'

// 和 Edge Functions 的預設上限一致（GEMINI_FLASH_LIMIT／GEMINI_LITE_LIMIT）；比 Google 實際上限略低，保留緩衝
const MODELS = [
  { key: 'lite', name: 'Flash-Lite', limit: 480, use: '收據、票券歸檔、語音翻譯' },
  { key: 'flash', name: 'Flash', limit: 18, use: '菜單翻譯、AI 問問題（用完自動改用 Flash-Lite）' },
]

/** 設定頁：今日 Gemini 免費額度（兩人共用，美西午夜重置） */
export default function AiQuota() {
  const [used, setUsed] = useState<Record<string, number> | null>(null)

  async function load() {
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
    const { data } = await supabase.from('ai_usage').select('model, count').eq('usage_day', day)
    const u: Record<string, number> = { lite: 0, flash: 0 }
    for (const r of data ?? []) u[/lite/i.test(r.model) ? 'lite' : 'flash'] += r.count
    setUsed(u)
  }
  useEffect(() => { load() }, [])

  if (!used) return null
  const left = (m: (typeof MODELS)[number]) => Math.max(0, m.limit - (used[m.key] ?? 0))
  const allOut = MODELS.every((m) => left(m) === 0)

  return (
    <section className="card">
      <h3>AI 額度（今天）</h3>
      {MODELS.map((m) => {
        const l = left(m)
        return (
          <div key={m.key} className="quota-row">
            <div className="quota-head"><strong>{m.name}</strong><span className={l === 0 ? 'error' : l < m.limit * 0.15 ? 'warn-text' : 'muted'}>剩 {l}／{m.limit} 次</span></div>
            <div className="quota-bar"><i style={{ width: `${(l / m.limit) * 100}%` }} /></div>
            <span className="muted small">{m.use}</span>
          </div>
        )
      })}
      <p className={allOut ? 'error small' : 'muted small'}>
        {allOut ? '今日免費額度已用完，' : '兩人共用，'}台灣時間 {quotaResetLabel()} 恢復。
        用完時菜單照片照常存下，可以之後再辨識；行程修改請在 Claude App 進行，不受影響。
      </p>
      <button className="btn ghost small" onClick={load}>重新整理</button>
    </section>
  )
}
