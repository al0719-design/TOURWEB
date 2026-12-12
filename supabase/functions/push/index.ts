// 推播提醒
//
// 不需要另外設定 Secret：第一次執行時自動產生推播金鑰，存在資料庫 push_config（只有函式讀得到）。
// 部署：Edge Functions → 新增函式 push → 貼上本檔 → 關閉 JWT 驗證
// 排程：migration 0012 用 pg_cron 每 5 分鐘呼叫 /push/run（帶 x-cron-secret）
//
// 路徑：
//   GET  /push/key   取得公開金鑰（網站訂閱用）
//   POST /push/run   排程呼叫：送出到期的提醒
//   POST /push/test  自己按測試：送一則給自己所有裝置
//
// 會提醒的事：
//   - 必辦事項到期（Visit Japan Web 出發前 3 天、預辦登機開放、退稅海關確認）
//   - 班機起飛前 3 小時
//   - 有訂位／車票的行程開始前 1 小時（日本時間）
//   - 有人申請加入旅行（創建者）、加入申請通過（申請者）
import { createClient } from 'npm:@supabase/supabase-js@2'
import postgres from 'npm:postgres@3.4.5'
import webpush from 'npm:web-push@3.6.7'

const env = (k: string, d = '') => Deno.env.get(k) ?? d
const SUPABASE_URL = env('SUPABASE_URL')
const ANON = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY')
const SITE = env('SITE_URL', 'https://tourweb.auralin0719.workers.dev')
const sql = postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 3, idle_timeout: 20 })

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

/** 讀取（沒有就產生）推播金鑰 */
async function keys() {
  let [c] = await sql`select vapid_public, vapid_private, cron_secret from push_config where id = 1`
  if (!c) throw new Error('請先執行 migration 0012')
  if (!c.vapid_public) {
    const k = webpush.generateVAPIDKeys()
    ;[c] = await sql`update push_config set vapid_public = coalesce(vapid_public, ${k.publicKey}),
                       vapid_private = coalesce(vapid_private, ${k.privateKey})
                     where id = 1 returning vapid_public, vapid_private, cron_secret`
  }
  webpush.setVapidDetails('mailto:tourweb@example.com', c.vapid_public, c.vapid_private)
  return c
}

interface Msg { title: string; body: string; url: string; tag?: string }

/** 送給一個使用者的所有裝置；失效的訂閱順便刪掉 */
async function sendToUser(userId: string, msg: Msg) {
  const subs = await sql`select id, endpoint, p256dh, auth from push_subscriptions where user_id = ${userId}`
  let ok = 0
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 3600 })
      ok++
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode
      if (code === 404 || code === 410) await sql`delete from push_subscriptions where id = ${s.id}`
      else console.error('push failed', code, (e as Error).message)
    }
  }
  return ok
}

async function run() {
  await keys()
  // 1. 到期的提醒（只送「剛到期」的，30 分鐘內；避免一開排程就把舊的全送出）
  const due = await sql`
    with r as (
      select t.trip_id, 'task:' || t.id as ref, '✅ ' || t.title as title,
             '點開看說明與連結' as body, '/trip/' || t.trip_id as url, t.due_at as at
        from trip_tasks t where not t.done and t.due_at is not null
      union all
      select f.trip_id, 'flight3h:' || f.id || ':' || extract(epoch from f.dep_time)::bigint,
             '✈️ ' || f.flight_no || ' 3 小時後起飛',
             f.dep_airport || ' → ' || f.arr_airport || coalesce('（' || f.dep_terminal || '）', '') || '，準備出發去機場',
             '/trip/' || f.trip_id || '/flights', f.dep_time - interval '3 hours'
        from flights f
      union all
      select i.trip_id, 'item60:' || i.id || ':' || i.day || i.start_time,
             '⏰ 1 小時後：' || i.title,
             to_char(i.start_time, 'HH24:MI') || coalesce(' · ' || i.place_name, ''),
             '/trip/' || i.trip_id || '/itinerary/' || i.id,
             ((i.day + i.start_time) at time zone 'Asia/Tokyo') - interval '60 minutes'
        from itinerary_items i where i.is_scheduled and i.start_time is not null and not i.done
    )
    select r.*, m.user_id from r
      join trips tr on tr.id = r.trip_id and tr.status <> 'ended'
      join trip_members m on m.trip_id = r.trip_id and m.status = 'approved' and m.push_enabled
     where r.at <= now() and r.at > now() - interval '30 minutes'
       and exists (select 1 from push_subscriptions s where s.user_id = m.user_id)`
  let sent = 0
  for (const d of due) {
    const [fresh] = await sql`insert into push_sent (user_id, ref) values (${d.user_id}, ${d.ref}) on conflict do nothing returning ref`
    if (!fresh) continue
    sent += await sendToUser(d.user_id, { title: d.title, body: d.body, url: SITE + d.url, tag: d.ref })
  }

  // 2. 站內訊息（加入申請、審核結果）
  const notes = await sql`
    update notifications n set pushed = true
     where not pushed and created_at > now() - interval '1 day'
       and exists (select 1 from push_subscriptions s where s.user_id = n.user_id)
    returning n.id, n.user_id, n.trip_id, n.kind, n.payload,
      (select name from trips where id = n.trip_id) as trip_name`
  for (const n of notes) {
    const p = n.payload ?? {}
    const msg: Msg = n.kind === 'join_request'
      ? { title: '👋 有人申請加入旅行', body: `${p.display_name ?? '有人'} 想加入「${n.trip_name}」，點開審核`, url: `${SITE}/trip/${n.trip_id}/settings/inbox` }
      : n.kind === 'member_change'
        ? { title: p.accepted ? '🎉 加入申請通過' : '加入申請未通過', body: `「${n.trip_name}」${p.accepted ? (p.role === 'editor' ? '，你可以編輯' : '，你可以檢視') : ''}`, url: `${SITE}/trip/${n.trip_id}` }
        : { title: 'TOURWEB', body: '你有新訊息', url: `${SITE}/trip/${n.trip_id}/settings/inbox` }
    sent += await sendToUser(n.user_id, { ...msg, tag: n.id })
  }
  // 清理一週前的已送紀錄
  await sql`delete from push_sent where sent_at < now() - interval '14 days'`
  return { due: due.length, notifications: notes.length, sent }
}

async function callerId(req: Request) {
  const auth = req.headers.get('Authorization') ?? ''
  if (!auth) return null
  const sb = createClient(SUPABASE_URL, req.headers.get('apikey') || ANON, { global: { headers: { Authorization: auth } } })
  const { data } = await sb.auth.getUser(auth.replace(/^Bearer /, ''))
  return data.user?.id ?? null
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  const action = new URL(req.url).pathname.split('/').filter(Boolean).pop()
  try {
    if (action === 'key') return json({ key: (await keys()).vapid_public })
    if (action === 'run') {
      const c = await keys()
      if (req.headers.get('x-cron-secret') !== c.cron_secret) return json({ error: 'forbidden' }, 403)
      return json(await run())
    }
    if (action === 'test') {
      const uid = await callerId(req)
      if (!uid) return json({ error: '尚未登入' }, 401)
      await keys()
      const n = await sendToUser(uid, { title: '🔔 TOURWEB 測試通知', body: '收到這則就代表提醒設定好了', url: SITE, tag: 'test' })
      return json({ sent: n })
    }
    return json({ error: '未知的路徑' }, 404)
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
