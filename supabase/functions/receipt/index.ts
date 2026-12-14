// 收據辨識：拍日本收據 → 金額、店名、日期、分類、是否免稅、品項
//
// 需要的 Secret：GEMINI_API_KEY（和 menu、voice 共用，也共用每日免費額度）
// 部署：Edge Functions → 新增函式 receipt → 貼上本檔 → 關閉 JWT 驗證
// 照片由網站另外存到 receipts 儲存桶；這裡只拿來辨識，不另存。
import { createClient } from 'npm:@supabase/supabase-js@2'
import postgres from 'npm:postgres@3.4.5'

const env = (k: string, d = '') => Deno.env.get(k) ?? d
const SUPABASE_URL = env('SUPABASE_URL')
const ANON = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY')
const sql = postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 2, idle_timeout: 20 })
const MODELS = [
  { id: env('GEMINI_LITE_MODEL', 'gemini-flash-lite-latest'), limit: +env('GEMINI_LITE_LIMIT', '480') },
  { id: env('GEMINI_FLASH_MODEL', 'gemini-flash-latest'), limit: +env('GEMINI_FLASH_LIMIT', '18') },
]
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const PROMPT = `這是一張日本（或台灣）的收據、發票或信用卡簽單。請讀出：
- total：實際支付的總金額（日本收據看「合計」「お買上計」「ご請求額」，是含稅金額；不要用「お預り」「お釣り」「小計」）。只要數字。
- currency："JPY" 或 "TWD"。
- store_ja：店名原文；store_zh：店名的繁體中文（知名連鎖店用台灣常見譯名，例如 マツモトキヨシ→松本清、ドン・キホーテ→唐吉訶德；沒有通用譯名就音譯或保留原文）。
- date：收據日期 YYYY-MM-DD，看不到就給空字串。
- category：food（餐廳、超商食物）、transport（車票、計程車、IC 加值）、lodging、ticket（門票、體驗）、shopping（一般購物、伴手禮、服飾、電器）、drugstore（藥妝店）、other。
- payment：cash（有お預り／お釣り）、card（クレジット、VISA 等）、ic（Suica、ICOCA、交通系）、mobile（PayPay、Apple Pay 等），看不出就 cash。
- tax_free：收據上有「免税」「Tax-Free」「輸出物品販売」就是 true。
- items：品項，每項 ja（原文）、zh（繁體中文，簡短）、price（該行金額，數字）、qty（數量，沒寫就 1）。最多 30 項，看不清的略過。
- notes：需要提醒的事，例如看不清楚的地方、有折扣或優惠券、服務費；沒有就空陣列。
不要捏造；讀不到的數字寧可留 0。`

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    total: { type: 'NUMBER' }, currency: { type: 'STRING', enum: ['JPY', 'TWD'] },
    store_ja: { type: 'STRING' }, store_zh: { type: 'STRING' }, date: { type: 'STRING' },
    category: { type: 'STRING', enum: ['food', 'transport', 'lodging', 'ticket', 'shopping', 'drugstore', 'other'] },
    payment: { type: 'STRING', enum: ['cash', 'card', 'ic', 'mobile'] },
    tax_free: { type: 'BOOLEAN' },
    items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      ja: { type: 'STRING' }, zh: { type: 'STRING' }, price: { type: 'NUMBER' }, qty: { type: 'NUMBER' } }, required: ['ja', 'zh', 'price'] } },
    notes: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['total', 'currency', 'store_ja', 'store_zh', 'date', 'category', 'payment', 'tax_free', 'items', 'notes'],
}

async function gemini(model: string, image: string, mime: string) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mime, data: image } }, { text: PROMPT }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.1 },
    }),
  })
  if (res.status === 429) return { quota: true as const }
  // 500／503／504：Gemini 暫時忙碌，稍後重試或換模型
  if (res.status >= 500) return { busy: res.status }
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const text = data.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? ''
  return { result: JSON.parse(text) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  try {
    const { trip_id, image, mime = 'image/jpeg' } = await req.json()
    if (!env('GEMINI_API_KEY')) throw new Error('尚未設定 GEMINI_API_KEY')
    if (!image || image.length > 8_000_000) return json({ error: '照片太大或沒有照片' }, 400)
    const userDb = createClient(SUPABASE_URL, req.headers.get('apikey') || ANON, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false },
    })
    const { data: trip } = await userDb.from('trips').select('id').eq('id', trip_id).maybeSingle()
    if (!trip) return json({ error: '你不是這趟旅行的成員' }, 403)

    let busy = 0
    for (const m of MODELS) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const [{ ok }] = await sql`select consume_ai_quota(${m.id}, ${m.limit}) as ok`
        if (!ok) break
        const out = await gemini(m.id, image, mime)
        if ('quota' in out) { await sql`select exhaust_ai_quota(${m.id}, ${m.limit})`; break }
        if ('busy' in out) { busy = out.busy ?? 503; await new Promise((r) => setTimeout(r, 1500)); continue }
        return json({ ...out.result, model: m.id })
      }
    }
    if (busy) return json({ error: 'Gemini 伺服器暫時忙碌（503），請過一分鐘再試一次' }, 503)
    return json({ error: 'quota_exceeded' }, 429)
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
