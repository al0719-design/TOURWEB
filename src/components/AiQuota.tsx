import { quotaResetLabel } from '../lib/image'
import { LIMITS, useAiQuota } from '../lib/aiQuota'

const MODELS = [
  { key: 'lite' as const, name: 'Flash-Lite', limit: LIMITS.lite, use: '收據、票券歸檔、語音翻譯' },
  { key: 'flash' as const, name: 'Flash', limit: LIMITS.flash, use: '菜單翻譯、AI 問問題（用完自動改用 Flash-Lite）' },
]

/** 設定頁：今日 Gemini 免費額度（兩人共用，美西午夜重置） */
export default function AiQuota() {
  const { quota, refresh: load } = useAiQuota()
  if (!quota) return null
  const left = (m: (typeof MODELS)[number]) => quota[m.key]
  const allOut = quota.out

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
