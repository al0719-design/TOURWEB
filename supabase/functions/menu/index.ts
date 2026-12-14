// 菜單翻譯：用 Gemini 辨識日文菜單照片，輸出中文名、原文、價格、計價單位、含稅與否、位置框
//
// 需要的 Secret：GEMINI_API_KEY（Supabase 後台 Edge Functions → Secrets）
// 可選：GEMINI_FLASH_MODEL、GEMINI_LITE_MODEL（預設用 Google 的 latest 別名）
//       GEMINI_FLASH_LIMIT、GEMINI_LITE_LIMIT（每日上限，預設 18、480）
// 部署：Edge Functions → 新增函式 menu → 貼上本檔 → 關閉 JWT 驗證
//
// 身分驗證在函式內做：用呼叫者的登入憑證讀取這筆菜單（RLS：必須是旅行成員），讀不到就拒絕。
// 不依賴閘道的 JWT 驗證（新版金鑰的專案會被舊式驗證擋下），也不需要 service role 金鑰。
import { createClient } from 'npm:@supabase/supabase-js@2'
import postgres from 'npm:postgres@3.4.5'

const env = (k: string, d = '') => Deno.env.get(k) ?? d
const SUPABASE_URL = env('SUPABASE_URL')
const ANON = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY')
const sql = postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 2, idle_timeout: 20 })
const MODELS = [
  { id: env('GEMINI_FLASH_MODEL', 'gemini-flash-latest'), limit: +env('GEMINI_FLASH_LIMIT', '18') },
  { id: env('GEMINI_LITE_MODEL', 'gemini-flash-lite-latest'), limit: +env('GEMINI_LITE_LIMIT', '480') },
]

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const PROMPT = `你是日本居酒屋與餐廳菜單的翻譯專家。請辨識照片中的菜單，逐一輸出每個品項，用繁體中文（台灣用語）。

規則：
1. zh：繁體中文菜名，簡短自然，可加括號補充做法或部位，例如「雞皮串（醬汁）」。ja：菜單上的日文原文。
2. price：價格數字（日圓，整數）；漢字數字要轉換（五八〇→580）；「各」表示同區塊每項同價，要套用到每一項；沒有標價填 null，不要推估。
3. price_text：價格補充，例如「時價，請詢問」「起」「2 人份起」。
4. unit：計價單位，例如「每串」「2 串」「每人份」「一合（約180ml）」「杯」「瓶」「一份」；看不出來填「一份」。
5. tax：「含稅」（税込）、「未稅」（税抜、税別，另加 10%）或「未標示」。
6. confidence：「高」「中」「低」；手寫或模糊看不清的字給「低」，不要硬猜。
7. flags：需要注意的標記，可用「生食」（刺身、生、たたき等）、「辣」、「酒精」、「季節限定」。
8. box：品項在照片中的位置 [ymin, xmin, ymax, xmax]，0–1000 的比例座標。
9. notices：這張菜單整體的提醒，例如「本店可能收お通し（入座小菜費，約 300 円）」「標示為未稅價，結帳另加 10%」「含飲み放題（限時喝到飽）方案，需全桌一起點」。沒有就給空陣列。

常見用語：〆＝收尾的飯麵類；本日のおすすめ＝今日推薦；生＝生啤酒；ハイボール＝威士忌蘇打；サワー＝沙瓦；酎ハイ＝燒酎調酒；塩／タレ＝鹽味／醬汁。
串燒部位：もも雞腿、ねぎま雞肉夾蔥、つくね雞肉丸、かわ雞皮、砂肝雞胗、ハツ雞心、レバー雞肝、ぼんじり雞屁股、せせり雞脖肉、手羽先雞翅、豚バラ豬五花。
福岡在地：もつ鍋牛腸鍋、明太子、ごまさば芝麻鯖魚、博多鶏皮、水炊き雞肉火鍋；博多串燒店常以高麗菜當お通し。`

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    notices: { type: 'ARRAY', items: { type: 'STRING' } },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          zh: { type: 'STRING' }, ja: { type: 'STRING' },
          price: { type: 'INTEGER', nullable: true }, price_text: { type: 'STRING' },
          unit: { type: 'STRING' }, tax: { type: 'STRING', enum: ['含稅', '未稅', '未標示'] },
          confidence: { type: 'STRING', enum: ['高', '中', '低'] },
          flags: { type: 'ARRAY', items: { type: 'STRING' } },
          box: { type: 'ARRAY', items: { type: 'INTEGER' } },
        },
        required: ['zh', 'ja', 'unit', 'tax', 'confidence'],
      },
    },
  },
  required: ['notices', 'items'],
}

function toBase64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

async function gemini(model: string, image: string, mime: string) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mime, data: image } }, { text: PROMPT }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2 },
    }),
  })
  if (res.status === 429) return { quota: true as const }
  // 500／503／504：Gemini 暫時忙碌，稍後重試或換模型
  if (res.status >= 500) return { busy: res.status }
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  const text = data.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? ''
  return { result: JSON.parse(text) as { notices: string[]; items: unknown[] } }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  let scan_id: string | undefined
  try {
    ;({ scan_id } = await req.json())
    if (!env('GEMINI_API_KEY')) throw new Error('尚未設定 GEMINI_API_KEY（Supabase → Edge Functions → Secrets）')
    // 用呼叫者的身分讀取（apikey 由網站一併送來）
    const userDb = createClient(SUPABASE_URL, req.headers.get('apikey') || ANON, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
      auth: { persistSession: false },
    })
    const { data: scan } = await userDb.from('menu_scans').select('id, image_path').eq('id', scan_id).single()
    if (!scan) return json({ status: 'failed', error: '找不到這張菜單，或你不是這趟旅行的成員' }, 404)

    const { data: file, error: dlErr } = await userDb.storage.from('menus').download(scan.image_path)
    if (dlErr || !file) throw new Error(`讀取照片失敗：${dlErr?.message ?? ''}`)
    const image = toBase64(await file.arrayBuffer())

    let busy = 0
    for (const m of MODELS) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const [{ ok }] = await sql`select consume_ai_quota(${m.id}, ${m.limit}) as ok`
        if (!ok) break
        const out = await gemini(m.id, image, file.type || 'image/jpeg')
        if ('quota' in out) { await sql`select exhaust_ai_quota(${m.id}, ${m.limit})`; break }
        if ('busy' in out) { busy = out.busy ?? 503; await new Promise((r) => setTimeout(r, 1500)); continue }
        await sql`update menu_scans set items = ${sql.json(out.result.items as any)}, notices = ${sql.json(out.result.notices as any)},
                  model = ${m.id}, status = 'done' where id = ${scan_id!}`
        return json({ status: 'done', model: m.id })
      }
    }
    if (busy) throw new Error('Gemini 伺服器暫時忙碌（503），請過一分鐘再試一次')
    await sql`update menu_scans set status = 'quota_exceeded' where id = ${scan_id!}`
    return json({ status: 'quota_exceeded' })
  } catch (e) {
    const msg = (e as Error).message
    if (scan_id) await sql`update menu_scans set status = 'failed', notices = ${sql.json([`辨識失敗：${msg}`])} where id = ${scan_id}`.catch(() => {})
    return json({ status: 'failed', error: msg }, 500)
  }
})
