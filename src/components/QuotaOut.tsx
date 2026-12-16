import { quotaResetLabel } from '../lib/image'

export type AiFeature = 'menu' | 'voice' | 'ask' | 'receipt' | 'ticket'

const LINE = {
  lens: ['LINE 生活放大鏡', 'https://line.me/R/ti/p/@068chodg'],
  trans: ['LINE 中日翻譯', 'https://line.me/R/ti/p/@linetcnjp'],
} as const

// 各功能的備用方式：Claude 先帶好要做的事；LINE 結果留在 LINE、不回存網站
const BACKUP: Record<AiFeature, { claude: string; line: (keyof typeof LINE)[]; tip: string }> = {
  menu: { claude: '我在日本餐廳，等一下上傳菜單照片。請翻成繁體中文，列出每道菜的價格（含稅或未稅），並標出推薦或招牌。', line: ['lens', 'trans'], tip: '拍好的菜單照片照常存下，額度恢復後可以一鍵補翻譯。' },
  voice: { claude: '請當我的中日翻譯：我打中文，你給日文和羅馬拼音；我貼日文，你翻成繁體中文。句子簡短、口語。', line: ['trans'], tip: '' },
  ask: { claude: '請用 TOURWEB 連接器讀取我目前的旅行，然後回答我的問題：', line: [], tip: 'Claude 透過連接器讀得到你的行程，也能直接幫你改。' },
  receipt: { claude: '等一下上傳日本收據照片。請列出店名、日期、每個品項的中文名稱與金額、稅率（10%／8%）和總額。', line: ['lens'], tip: '可以先手動填金額，收據照片照常存下。' },
  ticket: { claude: '等一下上傳票券或訂位確認，請告訴我它是什麼、使用日期、訂位代號、座位和要注意的事。', line: ['lens'], tip: '可以先用「手動新增」存票券。' },
}

/** 額度用完時顯示：恢復時間＋「在 Claude 開啟」＋LINE 備用按鈕 */
export default function QuotaOut({ feature, compact = false }: { feature: AiFeature; compact?: boolean }) {
  const b = BACKUP[feature]
  return (
    <div className={`card quota-out ${compact ? 'compact' : ''}`}>
      <strong>今日免費額度已用完，台灣時間 {quotaResetLabel()} 恢復</strong>
      {b.tip && <span className="muted small">{b.tip}</span>}
      <div className="quota-out-btns">
        <a className="btn" href={`https://claude.ai/new?q=${encodeURIComponent(b.claude)}`} target="_blank" rel="noreferrer">在 Claude 開啟</a>
        {b.line.map((k) => <a key={k} className="btn" href={LINE[k][1]} target="_blank" rel="noreferrer">用 {LINE[k][0]} 開啟</a>)}
      </div>
      {b.line.length > 0 && <span className="muted small">LINE 的結果留在 LINE，不會存進網站。</span>}
    </div>
  )
}
