// TOURWEB 的 Claude 自訂連接器（遠端 MCP 伺服器，Streamable HTTP）
//
// 驗證：連接器網址帶 ?key=tw_...，或標頭 Authorization: Bearer tw_... / X-Tourweb-Key
// 權限：每個請求都以金鑰主人的身分（authenticated 角色＋他的 user id）在交易中執行，
//       所以網站的 RLS 規則照樣把關：僅檢視的成員改不了、已結束的旅行寫不進去。
//       變更紀錄會標記 via = 'claude'，可在網站復原。
//
// 部署：Supabase 後台 Edge Functions → 新增函式 mcp → 貼上本檔 → 關閉 JWT 驗證
import postgres from 'npm:postgres@3.4.5'

// 日期欄位原樣回傳 YYYY-MM-DD 字串，避免被轉成 UTC 時間造成誤會
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  prepare: false, max: 3, idle_timeout: 20,
  types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } },
})

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, x-tourweb-key',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

async function sha256(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function userFromKey(key: string | null): Promise<string | null> {
  if (!key || !key.startsWith('tw_')) return null
  const rows = await sql`select user_id from connector_keys where key_hash = ${await sha256(key)} and revoked_at is null`
  return rows[0]?.user_id ?? null
}

type Tx = postgres.TransactionSql

/** 以使用者身分執行（RLS 生效） */
function asUser<T>(uid: string, fn: (tx: Tx) => Promise<T>) {
  return sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true),
                    set_config('request.jwt.claim.sub', ${uid}, true),
                    set_config('app.via', 'claude', true)`
    await tx`set local role authenticated`
    return fn(tx)
  }) as Promise<T>
}

/** 沒指定旅行時：旅行中的那趟 → 最近一趟規劃中 → 錯誤 */
async function resolveTrip(tx: Tx, tripId?: string) {
  if (tripId) {
    const [t] = await tx`select * from trips where id = ${tripId}`
    if (!t) throw new Error('找不到這趟旅行，或你不是成員')
    return t
  }
  const [t] = await tx`select * from trips where status <> 'ended'
                       order by (status = 'traveling') desc, start_date asc limit 1`
  if (!t) throw new Error('你目前沒有進行中的旅行；請先在網站建立或加入一趟')
  return t
}

const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))

const ITEM_FIELDS = ['day', 'start_time', 'title', 'category', 'is_scheduled', 'place_name', 'address', 'lat', 'lng', 'note', 'sort_order', 'done']
const LODGING_FIELDS = ['name', 'address', 'lat', 'lng', 'check_in', 'check_out', 'check_in_time', 'check_out_time', 'phone', 'booking_ref', 'note']
const FLIGHT_FIELDS = ['direction', 'airline', 'flight_no', 'dep_airport', 'dep_terminal', 'dep_tz', 'arr_airport',
  'arr_terminal', 'arr_tz', 'checkin_hours', 'checkin_url', 'booking_ref']

const itemSchema = {
  type: 'object',
  properties: {
    day: { type: 'string', description: '日期 YYYY-MM-DD' },
    start_time: { type: ['string', 'null'], description: '當地時間 HH:MM，沒有固定時間就省略' },
    title: { type: 'string' },
    category: { type: 'string', enum: ['spot', 'food', 'transport', 'lodging', 'shopping', 'other'] },
    is_scheduled: { type: 'boolean', description: '已排定時間的訂位、車票、班機等' },
    place_name: { type: ['string', 'null'], description: '導航用地點名稱，盡量寫完整店名或分店' },
    address: { type: ['string', 'null'] },
    lat: { type: ['number', 'null'], description: '緯度（只在確定時填，不確定就省略，網站會用地址自動定位）' },
    lng: { type: ['number', 'null'], description: '經度' },
    note: { type: ['string', 'null'] },
    sort_order: { type: 'integer' },
  },
}
const tripIdProp = { trip_id: { type: 'string', description: '旅行 id；省略時用旅行中或最近一趟規劃中的旅行' } }

const TOOLS = [
  { name: 'list_trips', description: '列出我參加的旅行（名稱、日期、狀態、我的權限）', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'get_trip',
    description: '讀取一趟旅行的完整內容：每日行程、班機、飯店、必辦事項、旅遊資料標題、Google 收藏地點（saved_places）。修改前先讀。',
    inputSchema: { type: 'object', properties: { ...tripIdProp } },
  },
  {
    name: 'add_itinerary_items', description: '新增一或多筆行程',
    inputSchema: { type: 'object', properties: { ...tripIdProp, items: { type: 'array', items: { ...itemSchema, required: ['day', 'title'] } } }, required: ['items'] },
  },
  {
    name: 'update_itinerary_item', description: '修改一筆行程（只傳要改的欄位），例如換日期、時間、順序、備註',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, changes: itemSchema }, required: ['id', 'changes'] },
  },
  {
    name: 'delete_itinerary_items', description: '刪除行程',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] },
  },
  {
    name: 'upsert_flight',
    description: '新增或修改班機。時間一律用機場當地時間，並指定時區（台灣 Asia/Taipei、日本 Asia/Tokyo）。存好後網站會自動產生入境申報、預辦登機、退稅提醒。',
    inputSchema: {
      type: 'object', required: ['direction', 'flight_no', 'dep_airport', 'dep_local', 'dep_tz', 'arr_airport', 'arr_local', 'arr_tz'],
      properties: {
        ...tripIdProp, id: { type: 'string', description: '修改既有班機時填' },
        direction: { type: 'string', enum: ['outbound', 'return'] }, airline: { type: 'string' }, flight_no: { type: 'string' },
        dep_airport: { type: 'string', description: 'IATA 代碼，如 TPE' }, dep_terminal: { type: 'string', description: '如 T1' },
        dep_local: { type: 'string', description: '起飛當地時間 YYYY-MM-DDTHH:MM' }, dep_tz: { type: 'string', enum: ['Asia/Taipei', 'Asia/Tokyo'] },
        arr_airport: { type: 'string' }, arr_terminal: { type: 'string' },
        arr_local: { type: 'string', description: '抵達當地時間 YYYY-MM-DDTHH:MM' }, arr_tz: { type: 'string', enum: ['Asia/Taipei', 'Asia/Tokyo'] },
        checkin_hours: { type: 'integer', description: '線上報到在起飛前幾小時開放，預設 48' },
        checkin_url: { type: 'string', description: '航空公司線上報到頁網址' }, booking_ref: { type: 'string' },
      },
    },
  },
  {
    name: 'upsert_lodging', description: '新增或修改飯店',
    inputSchema: {
      type: 'object', required: ['name', 'check_in', 'check_out'],
      properties: {
        ...tripIdProp, id: { type: 'string' }, name: { type: 'string' }, address: { type: 'string' },
        lat: { type: 'number', description: '緯度（確定時才填）' }, lng: { type: 'number', description: '經度' },
        check_in: { type: 'string', description: 'YYYY-MM-DD' }, check_out: { type: 'string', description: 'YYYY-MM-DD' }, booking_ref: { type: 'string' },
        check_in_time: { type: 'string', description: '可入住時間 HH:MM（當地時間）' }, check_out_time: { type: 'string', description: '退房時間 HH:MM' },
        phone: { type: 'string', description: '飯店電話，含國碼，例如 +81-92-000-0000' }, note: { type: 'string', description: '早餐、寄放行李、溫泉時間等備註' },
      },
    },
  },
  {
    name: 'delete_records', description: '刪除班機或飯店',
    inputSchema: { type: 'object', required: ['table', 'ids'], properties: { table: { type: 'string', enum: ['flights', 'lodgings'] }, ids: { type: 'array', items: { type: 'string' } } } },
  },
  {
    name: 'add_guide_items', description: '把攻略存進「旅遊資料」（美食、退稅、藥妝、交通、購物或其他分類）',
    inputSchema: {
      type: 'object', required: ['items'],
      properties: {
        ...tripIdProp,
        items: { type: 'array', items: { type: 'object', required: ['title', 'category'], properties: {
          title: { type: 'string' }, category: { type: 'string', description: '分類名稱，例如 美食' },
          body: { type: 'string' }, url: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, place_name: { type: 'string' },
        } } },
      },
    },
  },
]

const INSTRUCTIONS = `你連接的是使用者的旅行網站 TOURWEB。請用繁體中文回覆。
- 修改前先用 get_trip 讀取現況。沒指定旅行時預設是旅行中或最近一趟規劃中的旅行。
- 使用者的偏好：直接寫入，不用每次確認；只有在資訊不明確（例如不知道是哪家分店、時間不清楚、日期有兩種可能）時才先問。
- 匯入行程文件時：每日行程、班機、飯店分別寫入；有訂位或車票的設 is_scheduled = true；place_name 盡量填完整店名與分店，方便導航。
- 班機時間一律用機場當地時間並指定時區。
- 寫完後簡短列出改了什麼。所有修改都會記錄在網站的變更紀錄，可以復原。`

async function callTool(uid: string, name: string, a: any) {
  return asUser(uid, async (tx) => {
    switch (name) {
      case 'list_trips':
        return tx`select t.id, t.name, t.start_date, t.end_date, t.status, m.role from trips t
                  join trip_members m on m.trip_id = t.id and m.user_id = ${uid} and m.status = 'approved'
                  order by t.start_date desc`
      case 'get_trip': {
        const t = await resolveTrip(tx, a.trip_id)
        const [items, flights, lodgings, tasks, guides] = await Promise.all([
          tx`select id, day, start_time, title, category, is_scheduled, place_name, address, note, sort_order, done
             from itinerary_items where trip_id = ${t.id} order by day, start_time nulls last, sort_order`,
          tx`select id, direction, airline, flight_no, dep_airport, dep_terminal, arr_airport, arr_terminal, checkin_hours, checkin_url, booking_ref,
                    to_char(dep_time at time zone dep_tz, 'YYYY-MM-DD"T"HH24:MI') as dep_local, dep_tz,
                    to_char(arr_time at time zone arr_tz, 'YYYY-MM-DD"T"HH24:MI') as arr_local, arr_tz
             from flights where trip_id = ${t.id} order by dep_time`,
          tx`select id, name, address, phone, check_in, check_in_time, check_out, check_out_time, booking_ref, note from lodgings where trip_id = ${t.id} order by check_in`,
          tx`select kind, title, done, to_char(due_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') as due_taiwan_time from trip_tasks where trip_id = ${t.id} order by due_at`,
          tx`select g.title, c.name as category from guide_items g left join guide_categories c on c.id = g.category_id where g.trip_id = ${t.id}`,
        ])
        // 收藏地點（Google 收藏清單匯入）；0016 還沒執行時略過
        const [{ has }] = await tx`select to_regclass('public.places') is not null as has`
        const places = has ? await tx`select name, address, lat, lng, note, list_name from places where trip_id = ${t.id} order by list_name, name limit 300` : []
        return { trip: { id: t.id, name: t.name, start_date: t.start_date, end_date: t.end_date, status: t.status }, items, flights, lodgings, tasks, guides, saved_places: places }
      }
      case 'add_itinerary_items': {
        const t = await resolveTrip(tx, a.trip_id)
        const rows = (a.items as any[]).map((i, n) => ({
          trip_id: t.id, day: i.day, title: i.title, start_time: i.start_time ?? null, category: i.category ?? 'spot',
          is_scheduled: !!i.is_scheduled, place_name: i.place_name ?? null, address: i.address ?? null,
          note: i.note ?? null, sort_order: i.sort_order ?? n,
        }))
        return tx`insert into itinerary_items ${tx(rows)} returning id, day, start_time, title`
      }
      case 'update_itinerary_item': {
        const changes = pick(a.changes ?? {}, ITEM_FIELDS)
        if (!Object.keys(changes).length) throw new Error('沒有要修改的欄位')
        if (('place_name' in changes || 'address' in changes) && !('lat' in changes)) Object.assign(changes, { lat: null, lng: null })
        const r = await tx`update itinerary_items set ${tx(changes)}, updated_at = now() where id = ${a.id} returning id, day, start_time, title`
        if (!r.length) throw new Error('找不到這筆行程，或你沒有編輯權限／旅行已結束')
        return r[0]
      }
      case 'delete_itinerary_items': {
        const r = await tx`delete from itinerary_items where id in ${tx(a.ids)} returning id, title`
        return { deleted: r }
      }
      case 'upsert_flight': {
        const t = await resolveTrip(tx, a.trip_id)
        const f = { ...pick(a, FLIGHT_FIELDS), trip_id: t.id }
        const times = tx`dep_time = (${a.dep_local}::timestamp at time zone ${a.dep_tz}), arr_time = (${a.arr_local}::timestamp at time zone ${a.arr_tz})`
        if (a.id) {
          const r = await tx`update flights set ${tx(f)}, ${times} where id = ${a.id} returning id, flight_no`
          if (!r.length) throw new Error('找不到這個班機，或你沒有編輯權限')
          return r[0]
        }
        const [row] = await tx`insert into flights ${tx({ ...f, dep_time: new Date(0), arr_time: new Date(0) })} returning id`
        return (await tx`update flights set ${times} where id = ${row.id} returning id, flight_no`)[0]
      }
      case 'upsert_lodging': {
        const t = await resolveTrip(tx, a.trip_id)
        const l = { ...pick(a, LODGING_FIELDS), trip_id: t.id }
        if (a.id) {
          if (('name' in l || 'address' in l) && !('lat' in l)) Object.assign(l, { lat: null, lng: null })
          const r = await tx`update lodgings set ${tx(l)} where id = ${a.id} returning id, name`
          if (!r.length) throw new Error('找不到這間飯店，或你沒有編輯權限')
          return r[0]
        }
        return (await tx`insert into lodgings ${tx(l)} returning id, name`)[0]
      }
      case 'delete_records': {
        if (a.table === 'flights') return { deleted: await tx`delete from flights where id in ${tx(a.ids)} returning id` }
        if (a.table === 'lodgings') return { deleted: await tx`delete from lodgings where id in ${tx(a.ids)} returning id` }
        throw new Error('table 只能是 flights 或 lodgings')
      }
      case 'add_guide_items': {
        const t = await resolveTrip(tx, a.trip_id)
        const out = []
        for (const g of a.items as any[]) {
          let [cat] = await tx`select id from guide_categories where trip_id = ${t.id} and name = ${g.category}`
          if (!cat) [cat] = await tx`insert into guide_categories (trip_id, name, sort_order) values (${t.id}, ${g.category}, 99) returning id`
          const [row] = await tx`insert into guide_items ${tx({
            trip_id: t.id, category_id: cat.id, title: g.title, body: g.body ?? null, url: g.url ?? null,
            tags: g.tags ?? [], place_name: g.place_name ?? null, created_by: uid,
          })} returning id, title`
          out.push(row)
        }
        return out
      }
      default:
        throw new Error(`未知的工具：${name}`)
    }
  })
}

async function handle(msg: any, uid: string) {
  const { id, method, params } = msg
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result })
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'tourweb', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      })
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: TOOLS })
    case 'tools/call':
      try {
        const result = await callTool(uid, params.name, params.arguments ?? {})
        return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 1) }] })
      } catch (e) {
        const m = (e as Error).message
        const text = /row-level security|permission denied/.test(m) ? '你在這趟旅行沒有編輯權限（僅可檢視），或旅行已結束，無法修改。' : m
        return reply({ content: [{ type: 'text', text: `錯誤：${text}` }], isError: true })
      }
    default:
      if (id === undefined) return null // 通知類訊息不需回覆
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  if (req.method !== 'POST') return new Response('TOURWEB MCP：請用 POST', { status: 405, headers: CORS })

  const url = new URL(req.url)
  const auth = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? null
  const key = url.searchParams.get('key') ?? req.headers.get('x-tourweb-key') ?? auth
  const uid = await userFromKey(key)
  if (!uid) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '連接器金鑰無效或已作廢，請到網站設定重新產生' } }, 401)

  const body = await req.json().catch(() => null)
  if (!body) return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400)

  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(m, uid)))).filter(Boolean)
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS })
  }
  const out = await handle(body, uid)
  return out ? json(out) : new Response(null, { status: 202, headers: CORS })
})
