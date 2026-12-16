// 票券 AI 歸檔：上傳票券照片或 PDF → 判斷類型、名稱、使用日期、對應行程、訂位代號與座位
//
// 需要的 Secret：GEMINI_API_KEY（和 menu、voice、receipt 共用，也共用每日免費額度）
// 部署：Edge Functions → 新增函式 ticket → 貼上本檔 → 關閉 JWT 驗證
// 檔案由網站另外存到 docs 儲存桶；這裡只拿來辨識，不另存。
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

const prompt = (trip: { name: string; start_date: string; end_date: string }, items: string) =>
  `這是一份旅行用的票券或文件（照片、截圖或 PDF）。旅行「${trip.name}」，期間 ${trip.start_date} 到 ${trip.end_date}。
請判斷它是什麼，並幫忙歸檔。

【類型 doc_type】
- flight：機票、登機證、電子機票行程單（e-ticket itinerary）
- train：JR、新幹線、特急、巴士、地鐵、船的車票或乘車券（含 JR Pass、周遊券、指定席券）
- ticket：景點、樂園、美術館、展覽、表演的門票或入場 QR Code
- reservation：餐廳訂位、飯店訂房確認信、體驗活動預約
- insurance：旅平險、不便險保單
- id_copy：護照、簽證、駕照等證件影本
- other：其他

【請輸出】
- doc_type：上面其中一種。
- title：繁體中文的簡短名稱，讓人一眼知道是哪張票，例如「SONIC 博多→別府」「太宰府天滿宮 寶物殿門票」「一蘭 天神店 訂位」「富邦旅平險」。車票寫起訖站，機票寫航班號與起訖機場。
- valid_on：使用日期 YYYY-MM-DD；只有月日時依旅行期間推年份；看不到或不限日期給空字串。
- itinerary_item_id：從下方行程清單挑出這張票對應的那一項的 id（日期、地點、名稱要合理吻合才選）；沒有對應就給空字串。不可自己編 id。
- note：使用時要看的資訊，每項一行，例如「訂位代號：ABC123」「座位：5號車 7A」「出發 10:12 博多 → 抵達 12:09 別府」「人數：2 位」「入場時間：14:00–14:30」「兌換地點：…」。只寫票面上看得到的內容，不要捏造；沒有就給空字串。
- has_code：票面上是否有 QR Code 或條碼要給人掃。
- confidence：high（資訊清楚）、medium、low（看不清楚或不確定是不是票券）。
- warnings：需要提醒使用者的事，例如「日期不在旅行期間」「需要到窗口兌換實體票」「只有一人份」；沒有就空陣列。

【行程清單（id｜日期 時間｜名稱｜地點）】
${items || '（還沒有行程）'}`

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    doc_type: { type: 'STRING', enum: ['flight', 'train', 'ticket', 'reservation', 'insurance', 'id_copy', 'other'] },
    title: { type: 'STRING' }, valid_on: { type: 'STRING' }, itinerary_item_id: { type: 'STRING' },
    note: { type: 'STRING' }, has_code: { type: 'BOOLEAN' },
    confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
    warnings: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['doc_type', 'title', 'valid_on', 'itinerary_item_id', 'note', 'has_code', 'confidence', 'warnings'],
}

async function gemini(model: string, file: string, mime: string, text: string) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mime, data: file } }, { text }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.1 },
    }),
  })
  if (res.status === 429) return await on429(res)
  if (res.status >= 500) return { busy: res.status }
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const out = data.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? ''
  return { result: JSON.parse(out) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  try {
    const { trip_id, file, mime = 'image/jpeg' } = await req.json()
    if (!env('GEMINI_API_KEY')) throw new Error('尚未設定 GEMINI_API_KEY')
    if (!file || file.length > 9_000_000) return json({ error: '檔案太大（上限約 6 MB）或沒有檔案' }, 400)
    if (!/^(image\/(jpeg|png|webp|heic)|application\/pdf)$/.test(mime)) return json({ error: '只支援照片或 PDF' }, 400)
    const userDb = createClient(SUPABASE_URL, req.headers.get('apikey') || ANON, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false },
    })
    const { data: trip } = await userDb.from('trips').select('id, name, start_date, end_date').eq('id', trip_id).maybeSingle()
    if (!trip) return json({ error: '你不是這趟旅行的成員' }, 403)
    const { data: its } = await userDb.from('itinerary_items')
      .select('id, day, start_time, title, place_name').eq('trip_id', trip_id).order('day').order('start_time')
    const ids = new Set((its ?? []).map((i) => i.id))
    const list = (its ?? []).slice(0, 200)
      .map((i) => `${i.id}｜${i.day} ${(i.start_time ?? '').slice(0, 5)}｜${i.title}｜${i.place_name ?? ''}`).join('\n')

    let busy = 0, rated = false
    for (const m of MODELS) {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!(await waitSlot(m.id))) { rated = true; break }
        const [{ ok }] = await sql`select consume_ai_quota(${m.id}, ${m.limit}) as ok`
        if (!ok) break
        const out = await gemini(m.id, file, mime, prompt(trip, list))
        if ('quota' in out) { await sql`select exhaust_ai_quota(${m.id}, ${m.limit})`; break }
        if ('rate' in out) { await refund(m.id); rated = true; if (out.rate <= 20) { await sleep(out.rate * 1000); continue } break }
        if ('busy' in out) { busy = out.busy ?? 503; await new Promise((r) => setTimeout(r, 1500)); continue }
        const r = out.result
        if (!ids.has(r.itinerary_item_id)) r.itinerary_item_id = ''
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.valid_on)) r.valid_on = ''
        return json({ ...r, model: m.id })
      }
    }
    if (busy) return json({ error: 'Gemini 伺服器暫時忙碌（503），請過一分鐘再試一次' }, 503)
    if (rated) return json({ error: RATE_MSG }, 429)
    return json({ error: 'quota_exceeded' }, 429)
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
