// 語音翻譯：中文↔日文。錄音只在這次請求中送給 Gemini，不存檔、不寫進資料庫。
//
// 需要的 Secret：GEMINI_API_KEY（和 menu 共用）
// 額度：和菜單翻譯共用同一組每日計數；優先用 Flash-Lite（每日額度多），用完才用 Flash
// 部署：Edge Functions → 新增函式 voice → 貼上本檔 → 關閉 JWT 驗證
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

const PROMPT = (mode: string) => `你是中文（台灣）與日文的即時口譯。請聽這段錄音：
1. transcript：逐字聽寫原文（日文用日文、中文用繁體中文）。
2. source：原文語言，"zh" 或 "ja"。${mode === 'zh2ja' ? '使用者說的是中文。' : mode === 'ja2zh' ? '說話的是日本人，原文是日文。' : '請自行判斷。'}
3. translation：翻成另一種語言。中文→日文用自然有禮貌的です・ます體，適合對店員、站務員說；日文→中文用台灣用語的繁體中文，口語自然。
4. romaji：translation 是日文時，附上羅馬拼音方便唸出來；否則給空字串。
5. note：必要時一句補充（例如對方提到的金額、時間、要你做的事，或聽不清楚的部分）；沒有就給空字串。
聽不清楚或沒有人說話時，transcript 給空字串。不要捏造內容。`

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    source: { type: 'STRING', enum: ['zh', 'ja'] },
    transcript: { type: 'STRING' }, translation: { type: 'STRING' },
    romaji: { type: 'STRING' }, note: { type: 'STRING' },
  },
  required: ['source', 'transcript', 'translation', 'romaji', 'note'],
}

async function gemini(model: string, audio: string, mime: string, mode: string) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mime, data: audio } }, { text: PROMPT(mode) }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2 },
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
    const { trip_id, audio, mime = 'audio/wav', mode = 'auto' } = await req.json()
    if (!env('GEMINI_API_KEY')) throw new Error('尚未設定 GEMINI_API_KEY')
    if (!audio || audio.length > 6_000_000) return json({ error: '錄音太長，請在 60 秒內' }, 400)
    // 用呼叫者身分確認是這趟旅行的成員（RLS：非成員讀不到 trips）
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
        const out = await gemini(m.id, audio, mime, mode)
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
