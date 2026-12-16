// 站內 AI 問答：用 Gemini 免費額度，帶入這趟旅行的行程、班機、飯店、必辦事項、旅遊資料回答
//
// 需要的 Secret：GEMINI_API_KEY（和 menu、voice、receipt 共用，也共用每日免費額度）
// 部署：Edge Functions → 新增函式 ask → 貼上本檔 → 關閉 JWT 驗證
// 對話存在 ai_messages，只有本人看得到；這裡只讀資料、不修改行程（修改請用 Claude 連接器）。
import { createClient } from 'npm:@supabase/supabase-js@2'
import postgres from 'npm:postgres@3.4.5'

const env = (k: string, d = '') => Deno.env.get(k) ?? d
const SUPABASE_URL = env('SUPABASE_URL')
const ANON = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY')
const sql = postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 2, idle_timeout: 20 })
// 問答需要推理：先用 Flash，額度用完再用 Flash-Lite
// Google 搜尋（grounding）在免費額度不提供，送出會被當成 429，所以預設關閉；之後若綁定付費可把 USE_SEARCH 設成 1
const USE_SEARCH = env('USE_SEARCH') === '1'
const MODELS = [
  { id: env('GEMINI_FLASH_MODEL', 'gemini-flash-latest'), limit: +env('GEMINI_FLASH_LIMIT', '18') },
  { id: env('GEMINI_LITE_MODEL', 'gemini-flash-lite-latest'), limit: +env('GEMINI_LITE_LIMIT', '480') },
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

const cut = (s: string | null | undefined, n: number) => (s ? (s.length > n ? s.slice(0, n) + '…' : s) : '')

/** 把旅行資料整理成給 AI 看的文字（用呼叫者身分讀，RLS 會擋掉沒權限的資料） */
// deno-lint-ignore no-explicit-any
async function tripContext(db: any, tripId: string) {
  const [trip, items, flights, lodgings, tasks, guides, places] = await Promise.all([
    db.from('trips').select('name, start_date, end_date, status').eq('id', tripId).maybeSingle(),
    db.from('itinerary_items').select('day, start_time, title, place_name, address, note, is_scheduled, done, category').eq('trip_id', tripId).order('day').order('start_time'),
    db.from('flights').select('flight_no, dep_airport, arr_airport, dep_time, arr_time, dep_tz, arr_tz, dep_terminal').eq('trip_id', tripId).order('dep_time'),
    db.from('lodgings').select('*').eq('trip_id', tripId).order('check_in'),
    db.from('trip_tasks').select('title, due_at, done').eq('trip_id', tripId).order('due_at'),
    db.from('guide_items').select('title, body, place_name, tags').eq('trip_id', tripId).limit(60),
    db.from('places').select('name, address, lat, lng, note, list_name').eq('trip_id', tripId).limit(300),
  ])
  if (!trip.data) return null
  const t = trip.data
  const lines: string[] = [`旅行：${t.name}（${t.start_date}～${t.end_date}，狀態 ${t.status}）`]
  const fmt = (iso: string, tz: string) => new Date(iso).toLocaleString('zh-TW', { timeZone: tz || 'Asia/Tokyo', hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  if (flights.data?.length) {
    lines.push('\n【班機】（當地時間）')
    for (const f of flights.data as any[]) lines.push(`- ${f.flight_no} ${f.dep_airport}→${f.arr_airport} ${fmt(f.dep_time, f.dep_tz)} 起飛，${f.arr_time ? fmt(f.arr_time, f.arr_tz) + ' 抵達' : ''}${f.dep_terminal ? `，${f.dep_terminal}` : ''}`)
  }
  if (lodgings.data?.length) {
    lines.push('\n【住宿】')
    for (const l of lodgings.data as any[]) lines.push(`- ${l.check_in}～${l.check_out} ${l.name}${l.address ? `（${l.address}）` : ''}${l.check_in_time ? `，${String(l.check_in_time).slice(0, 5)} 後入住` : ''}${l.check_out_time ? `，${String(l.check_out_time).slice(0, 5)} 前退房` : ''}${l.phone ? `，電話 ${l.phone}` : ''}${l.note ? `，${cut(l.note, 80)}` : ''}`)
  }
  if (items.data?.length) {
    lines.push('\n【每日行程】')
    let day = ''
    for (const i of items.data as any[]) {
      if (i.day !== day) { day = i.day; lines.push(`${day}：`) }
      lines.push(`  - ${i.start_time ? String(i.start_time).slice(0, 5) : '未定時間'} ${i.title}${i.place_name ? `＠${i.place_name}` : ''}${i.is_scheduled ? '（已訂位／有票）' : ''}${i.done ? '（已完成）' : ''}${i.note ? `：${cut(i.note, 80)}` : ''}`)
    }
  }
  if (tasks.data?.length) {
    lines.push('\n【必辦事項】')
    for (const k of tasks.data as any[]) lines.push(`- ${k.done ? '✓' : '□'} ${k.title}${k.due_at ? `（${fmt(k.due_at, 'Asia/Taipei')} 前）` : ''}`)
  }
  if (guides.data?.length) {
    lines.push('\n【旅遊資料（使用者收集的攻略）】')
    for (const g of guides.data as any[]) lines.push(`- ${g.title}${g.place_name ? `＠${g.place_name}` : ''}：${cut(g.body, 200)}`)
  }
  if (places.data?.length) {
    lines.push('\n【收藏地點（從 Google 地圖收藏清單匯入）】')
    for (const p of places.data as any[]) lines.push(`- ${p.name}${p.list_name ? `〔${p.list_name}〕` : ''}${p.address ? `，${cut(p.address, 40)}` : ''}${p.lat != null ? `（${(+p.lat).toFixed(4)},${(+p.lng).toFixed(4)}）` : ''}${p.note ? `：${cut(p.note, 60)}` : ''}`)
  }
  return lines.join('\n')
}

const SYSTEM = (ctx: string, now: string, loc: string) => `你是陪兩個台灣人在日本旅行的旅伴助理，用繁體中文（台灣用語）回答，簡潔、口語、條列重點。
現在時間：${now}（日本時間）。${loc}
回答時優先根據下面的旅行資料；資料裡沒有的才用一般知識（你無法上網查詢）。營業時間、票價、班次等可能變動的資訊，請提醒「出發前再確認」。
不知道就說不知道，不要編造店名、地址或時間。日文店名或句子附上原文。要改行程時，告訴使用者到 Claude 用 TOURWEB 連接器修改（你不能直接改）。

${ctx}`

async function gemini(model: string, system: string, history: { role: string; content: string }[], search: boolean) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: history.map((m) => ({ role: m.role, parts: [{ text: m.content }] })),
      ...(search ? { tools: [{ google_search: {} }] } : {}),
      generationConfig: { temperature: 0.5, maxOutputTokens: 1200 },
    }),
  })
  if (res.status === 429) return await on429(res)
  if (res.status >= 500) return { busy: res.status }
  if (!res.ok) {
    const t = await res.text()
    // 這個模型不支援搜尋工具時，改成不搜尋再試
    if (search && res.status === 400) return { nosearch: true as const }
    throw new Error(`Gemini ${res.status}: ${t.slice(0, 300)}`)
  }
  const data = await res.json()
  const cand = data.candidates?.[0]
  const text = cand?.content?.parts?.map((p: any) => p.text ?? '').join('').trim() ?? ''
  const sources = (cand?.groundingMetadata?.groundingChunks ?? [])
    .map((c: any) => c.web && { title: c.web.title, url: c.web.uri }).filter(Boolean).slice(0, 5)
  return { text, sources }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  try {
    const { trip_id, question, lat, lng } = await req.json()
    if (!env('GEMINI_API_KEY')) throw new Error('尚未設定 GEMINI_API_KEY')
    const q = String(question ?? '').trim()
    if (!q || q.length > 1000) return json({ error: '請輸入 1000 字以內的問題' }, 400)
    const db = createClient(SUPABASE_URL, req.headers.get('apikey') || ANON, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false },
    })
    const { data: u } = await db.auth.getUser()
    const uid = u.user?.id
    if (!uid) return json({ error: '尚未登入' }, 401)
    const ctx = await tripContext(db, trip_id)
    if (!ctx) return json({ error: '你不是這趟旅行的成員' }, 403)

    const past = await sql`select role, content from ai_messages where trip_id = ${trip_id} and user_id = ${uid}
                           order by created_at desc limit 10`
    const history = [...(past as unknown as { role: string; content: string }[]).reverse(), { role: 'user', content: q }]
    const now = new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Tokyo', hour12: false })
    const loc = typeof lat === 'number' && typeof lng === 'number' ? `使用者目前位置：緯度 ${lat.toFixed(5)}、經度 ${lng.toFixed(5)}（問「附近」時以此為準）。` : ''
    const system = SYSTEM(ctx, now, loc)

    let busy = 0, rated = false
    for (const m of MODELS) {
      let search = USE_SEARCH
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!(await waitSlot(m.id))) { rated = true; break }
        const [{ ok }] = await sql`select consume_ai_quota(${m.id}, ${m.limit}) as ok`
        if (!ok) break
        const out = await gemini(m.id, system, history, search)
        if ('quota' in out) { await sql`select exhaust_ai_quota(${m.id}, ${m.limit})`; break }
        if ('rate' in out) { await refund(m.id); rated = true; if (out.rate <= 20) { await sleep(out.rate * 1000); continue } break }
        if ('nosearch' in out) { search = false; continue }
        if ('busy' in out) { busy = out.busy ?? 503; await new Promise((r) => setTimeout(r, 1500)); continue }
        if (!out.text) throw new Error('AI 沒有回答，請換個問法')
        const srcs = out.sources?.length ? out.sources : null
        await sql`insert into ai_messages (trip_id, user_id, role, content) values (${trip_id}, ${uid}, 'user', ${q})`
        const [row] = await sql`insert into ai_messages (trip_id, user_id, role, content, sources)
                                values (${trip_id}, ${uid}, 'model', ${out.text}, ${srcs ? sql.json(srcs) : null}) returning id, created_at`
        return json({ id: row.id, answer: out.text, sources: srcs ?? [], model: m.id })
      }
    }
    if (busy) return json({ error: 'Gemini 伺服器暫時忙碌（503），請過一分鐘再試一次' }, 503)
    if (rated) return json({ error: RATE_MSG }, 429)
    return json({ error: 'quota_exceeded' }, 429)
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
