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

// ---- 每分鐘限制：先排隊再送；Google 回 429 時分辨「每分鐘」或「每天」超量（各 AI 函式共用同一段） ----
const RATE_MSG = '現在使用太頻繁（Gemini 每分鐘上限），請等一分鐘再試'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const rpmOf = (id: string) => (/lite/i.test(id) ? +env('GEMINI_LITE_RPM', '15') : +env('GEMINI_FLASH_RPM', '5'))
/** 等到這一分鐘有空位；最多等 maxWait 秒，等不到回 false（改用另一個模型） */
async function waitSlot(model: string, maxWait = 25) {
  const until = Date.now() + maxWait * 1000
  for (;;) {
    const [{ wait }] = await sql`select reserve_ai_slot(${model}, ${rpmOf(model)}) as wait`
    const w = Number(wait)
    if (w <= 0) return true
    if (Date.now() + w * 1000 > until) return false
    await sleep(w * 1000)
  }
}
const refund = (model: string) => sql`select refund_ai_quota(${model})`
/** 429 的內文有 quotaId：含 PerDay 才是整天用完；其他（每分鐘）照 retryDelay 等一下 */
async function on429(res: Response) {
  const t = await res.text()
  if (/PerDay/i.test(t)) return { quota: true as const }
  const m = t.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/)
  return { rate: Math.min(60, Math.ceil(m ? +m[1] : 10)) }
}
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const PROMPT = `這是一張日本（或台灣）的收據、發票或信用卡簽單。請完整讀出金額與消費稅資訊。

【日本消費稅的讀法】
- 稅率只有兩種：一般 10%；軽減税率 8%（食品飲料外帶、報紙）。內用（イートイン、店内）的餐飲是 10%，外帶（テイクアウト、持ち帰り）是 8%。
- 8% 品項會在品名或金額旁加記號，常見：*、※、★、☆、◆、軽、(軽)、8%，收據下方通常有說明，例如「※印は軽減税率対象商品」「*は軽減税率(8%)適用商品」。請依說明判斷每個記號的意思。
- 「非」「非課税」= 不課稅（0%），例如郵票、商品券。
- 收據下方通常有稅率別合計：「10%対象 ¥X」「8%対象 ¥Y」是各稅率的對象金額；「内消費税等」「(内税)」「内税額」是已含在價格裡的稅（内税＝價格已含稅）；「消費税」「外税」「税」單獨加在小計後面的是外加稅（外税＝價格未稅，合計＝小計＋稅）。
- 「税込」＝含稅價，「税抜」「本体価格」＝未稅價。
- 折扣：「値引」「割引」「クーポン」「ポイント利用」，金額常以負號或 △ 表示。
- 付款：「お預り」「お預かり」是付了多少，「お釣り」「釣銭」是找零，都不是消費金額。
- 免稅店收據有「免税」「Tax-Free」「輸出物品販売」，此時消費稅通常是 0。

【請輸出】
- total：實際支付的總金額（「合計」「お買上計」「ご請求額」，含稅、已扣折扣）。
- currency："JPY" 或 "TWD"。
- store_ja：店名原文；store_zh：繁體中文店名（連鎖店用台灣常見譯名，例如 マツモトキヨシ→松本清、ドン・キホーテ→唐吉訶德；沒有通用譯名就保留原文）。
- date：YYYY-MM-DD；time：HH:MM。看不到給空字串。
- category：food、transport、lodging、ticket、shopping、drugstore、other。
- payment：cash（有お預り／お釣り）、card（クレジット、VISA 等）、ic（Suica、ICOCA、nimoca 等交通系）、mobile（PayPay、Apple Pay、QR 決済），看不出就 cash。
- tax_free：是否為免稅收據。
- tax_mode："inclusive"（内税、價格含稅）、"exclusive"（外税、合計＝小計＋消費稅）、"none"（免稅或無稅），看不出給 "unknown"。
- subtotal：「小計」金額，沒有給 0。
- tax_rows：收據上的稅率別合計，每列 rate（10、8 或 0）、base（対象額，照收據上的數字）、tax（該稅率的消費稅額；收據沒寫就給 0，不要自己算）。沒有就空陣列。
- tax_total：消費稅總額（内消費税等或外税合計），沒寫給 0。
- discount：折扣與點數折抵合計（正數），沒有給 0。
- dine："eat_in"（內用）、"take_out"（外帶），看不出給空字串。
- cash_received（お預り）、change（お釣り）：沒有給 0。
- items：品項，每項 ja（原文）、zh（繁體中文，簡短）、price（該行金額，照收據，負數代表折扣）、qty（沒寫就 1）、tax_rate（10、8 或 0；看記號判斷，沒有記號且收據只有一種稅率就用那個稅率）、mark（看到的記號原文，例如 "※"，沒有給空字串）。最多 40 項。
- notes：需要提醒的事，例如看不清楚、品項加總和小計對不起來、有服務費、內用外帶稅率不同等；沒有就空陣列。
不要捏造；讀不到的數字給 0。`

const ROW = { type: 'OBJECT', properties: { rate: { type: 'NUMBER' }, base: { type: 'NUMBER' }, tax: { type: 'NUMBER' } }, required: ['rate', 'base', 'tax'] }
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    total: { type: 'NUMBER' }, currency: { type: 'STRING', enum: ['JPY', 'TWD'] },
    store_ja: { type: 'STRING' }, store_zh: { type: 'STRING' }, date: { type: 'STRING' }, time: { type: 'STRING' },
    category: { type: 'STRING', enum: ['food', 'transport', 'lodging', 'ticket', 'shopping', 'drugstore', 'other'] },
    payment: { type: 'STRING', enum: ['cash', 'card', 'ic', 'mobile'] },
    tax_free: { type: 'BOOLEAN' },
    tax_mode: { type: 'STRING', enum: ['inclusive', 'exclusive', 'none', 'unknown'] },
    subtotal: { type: 'NUMBER' }, tax_rows: { type: 'ARRAY', items: ROW }, tax_total: { type: 'NUMBER' },
    discount: { type: 'NUMBER' }, dine: { type: 'STRING', enum: ['eat_in', 'take_out', ''] },
    cash_received: { type: 'NUMBER' }, change: { type: 'NUMBER' },
    items: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      ja: { type: 'STRING' }, zh: { type: 'STRING' }, price: { type: 'NUMBER' }, qty: { type: 'NUMBER' },
      tax_rate: { type: 'NUMBER' }, mark: { type: 'STRING' } }, required: ['ja', 'zh', 'price', 'tax_rate'] } },
    notes: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['total', 'currency', 'store_ja', 'store_zh', 'date', 'category', 'payment', 'tax_free', 'tax_mode',
    'subtotal', 'tax_rows', 'tax_total', 'discount', 'items', 'notes'],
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
  if (res.status === 429) return await on429(res)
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

    let busy = 0, rated = false
    for (const m of MODELS) {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!(await waitSlot(m.id))) { rated = true; break }
        const [{ ok }] = await sql`select consume_ai_quota(${m.id}, ${m.limit}) as ok`
        if (!ok) break
        const out = await gemini(m.id, image, mime)
        if ('quota' in out) { await sql`select exhaust_ai_quota(${m.id}, ${m.limit})`; break }
        if ('rate' in out) { await refund(m.id); rated = true; if (out.rate <= 20) { await sleep(out.rate * 1000); continue } break }
        if ('busy' in out) { busy = out.busy ?? 503; await new Promise((r) => setTimeout(r, 1500)); continue }
        return json({ ...out.result, model: m.id })
      }
    }
    if (busy) return json({ error: 'Gemini 伺服器暫時忙碌（503），請過一分鐘再試一次' }, 503)
    if (rated) return json({ error: RATE_MSG }, 429)
    return json({ error: 'quota_exceeded' }, 429)
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
