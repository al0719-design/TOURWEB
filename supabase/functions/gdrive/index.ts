// 相簿：照片存到旅行創建者的 Google 雲端（drive.file 權限：只碰得到本網站建立的檔案）
//
// 需要的 Secret：GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET（Supabase 後台 Edge Functions → Secrets）
// 可選：SITE_URL（預設 https://tourweb.auralin0719.workers.dev）
// 部署：Edge Functions → 新增函式 gdrive → 貼上本檔 → 關閉 JWT 驗證
// Google Cloud 的「已授權的重新導向 URI」要填：<SUPABASE_URL>/functions/v1/gdrive/callback
//
// 路徑：
//   POST /gdrive/auth-url   {trip_id}                     創建者取得 Google 授權網址
//   GET  /gdrive/callback   ?code&state                    Google 授權完導回這裡
//   POST /gdrive/upload     multipart: trip_id, file, caption, taken_at, day
//   GET  /gdrive/image      ?photo=<id>&size=thumb|full    取圖（成員才可）
//   POST /gdrive/delete     {photo_id}
//   POST /gdrive/disconnect {trip_id}                      創建者中斷連結（雲端上的照片會留著）
import { createClient } from 'npm:@supabase/supabase-js@2'
import postgres from 'npm:postgres@3.4.5'

const env = (k: string, d = '') => Deno.env.get(k) ?? d
const SUPABASE_URL = env('SUPABASE_URL')
const ANON = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY')
const SITE = env('SITE_URL', 'https://tourweb.auralin0719.workers.dev')
const CLIENT_ID = env('GOOGLE_CLIENT_ID')
const CLIENT_SECRET = env('GOOGLE_CLIENT_SECRET')
const REDIRECT = `${SUPABASE_URL}/functions/v1/gdrive/callback`
const sql = postgres(env('SUPABASE_DB_URL'), { prepare: false, max: 2, idle_timeout: 20 })
type Tx = postgres.TransactionSql

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

/** 用呼叫者的登入憑證確認身分（JWT 由 Supabase Auth 驗證） */
async function callerId(req: Request): Promise<string | null> {
  const auth = req.headers.get('Authorization') ?? ''
  if (!auth) return null
  const sb = createClient(SUPABASE_URL, req.headers.get('apikey') || ANON, { global: { headers: { Authorization: auth } } })
  const { data } = await sb.auth.getUser(auth.replace(/^Bearer /, ''))
  return data.user?.id ?? null
}

/** 以使用者身分執行，讓 RLS 判斷權限 */
function asUser<T>(uid: string, fn: (tx: Tx) => Promise<T>) {
  return sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true),
                    set_config('request.jwt.claim.sub', ${uid}, true)`
    await tx`set local role authenticated`
    return fn(tx)
  }) as Promise<T>
}

// access token 快取（每趟旅行一組，約一小時）
const tokenCache = new Map<string, { token: string; exp: number }>()
async function driveToken(tripId: string) {
  const hit = tokenCache.get(tripId)
  if (hit && hit.exp > Date.now() + 60_000) return hit.token
  const [link] = await sql`select refresh_token from drive_links where trip_id = ${tripId}`
  if (!link) throw new Error('這趟旅行還沒連上 Google 雲端')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: link.refresh_token, grant_type: 'refresh_token' }),
  })
  const j = await res.json()
  if (!res.ok) {
    if (j.error === 'invalid_grant') throw new Error('Google 授權已失效，請創建者到相簿重新連結 Google 雲端')
    throw new Error('Google 授權失敗：' + (j.error_description ?? j.error))
  }
  tokenCache.set(tripId, { token: j.access_token, exp: Date.now() + j.expires_in * 1000 })
  return j.access_token as string
}

async function authUrl(uid: string, tripId: string) {
  const [t] = await asUser(uid, (tx) => tx`select is_owner(${tripId}) as owner`)
  if (!t?.owner) return json({ error: '只有創建者可以連結 Google 雲端' }, 403)
  if (!CLIENT_ID) return json({ error: '後台還沒設定 GOOGLE_CLIENT_ID' }, 500)
  const state = crypto.randomUUID()
  await sql`insert into oauth_states (state, trip_id, user_id, expires_at) values (${state}, ${tripId}, ${uid}, now() + interval '15 minutes')`
  const q = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code', state,
    scope: 'https://www.googleapis.com/auth/drive.file openid email',
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
  })
  return json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${q}` })
}

async function callback(url: URL) {
  const back = (tripId: string | null, msg: string) =>
    Response.redirect(`${SITE}/trip/${tripId ?? ''}/notes/album?drive=${encodeURIComponent(msg)}`, 302)
  const state = url.searchParams.get('state') ?? ''
  const [s] = await sql`delete from oauth_states where state = ${state} and expires_at > now() returning trip_id, user_id`
  if (!s) return back(null, '授權逾時，請重新連結')
  if (url.searchParams.get('error')) return back(s.trip_id, '你取消了授權')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ code: url.searchParams.get('code') ?? '', client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT, grant_type: 'authorization_code' }),
  })
  const tok = await res.json()
  if (!res.ok || !tok.refresh_token) return back(s.trip_id, '授權失敗：' + (tok.error_description ?? tok.error ?? '沒有取得長期授權'))
  // Google 的授權畫面可以只勾部分權限；沒勾到雲端硬碟就請使用者重來
  if (!String(tok.scope ?? '').includes('drive.file')) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${tok.refresh_token}`, { method: 'POST' }).catch(() => {})
    return back(s.trip_id, '授權時沒有勾選 Google 雲端硬碟的權限。請再按一次「連結 Google 雲端」，在授權畫面把「查看、編輯、建立及刪除…Google 雲端硬碟檔案」那一項打勾後再按繼續。')
  }
  let email: string | null = null
  try { email = JSON.parse(atob(tok.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email ?? null } catch { /* 沒有 email 也沒關係 */ }

  const [trip] = await sql`select name from trips where id = ${s.trip_id}`
  const f = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `TOURWEB 相簿－${trip?.name ?? '旅行'}`, mimeType: 'application/vnd.google-apps.folder' }),
  })
  const folder = await f.json()
  if (!f.ok) return back(s.trip_id, '建立資料夾失敗：' + (folder.error?.message ?? ''))
  await sql`insert into drive_links (trip_id, user_id, email, refresh_token, folder_id)
            values (${s.trip_id}, ${s.user_id}, ${email}, ${tok.refresh_token}, ${folder.id})
            on conflict (trip_id) do update set user_id = excluded.user_id, email = excluded.email,
              refresh_token = excluded.refresh_token, folder_id = excluded.folder_id, created_at = now()`
  tokenCache.set(s.trip_id, { token: tok.access_token, exp: Date.now() + tok.expires_in * 1000 })
  return back(s.trip_id, 'ok')
}

async function upload(uid: string, req: Request) {
  const form = await req.formData()
  const tripId = String(form.get('trip_id') ?? '')
  const file = form.get('file')
  if (!(file instanceof File)) return json({ error: '沒有收到照片' }, 400)
  const [ok] = await asUser(uid, (tx) => tx`select is_member(${tripId}) as m, (select status from trips where id = ${tripId}) as st`)
  if (!ok?.m) return json({ error: '你不是這趟旅行的成員' }, 403)
  if (ok.st === 'ended') return json({ error: '旅行已結束，不能再上傳' }, 403)
  const [link] = await sql`select folder_id from drive_links where trip_id = ${tripId}`
  if (!link) return json({ error: '這趟旅行還沒連上 Google 雲端' }, 400)

  const token = await driveToken(tripId)
  const boundary = 'tourweb' + crypto.randomUUID()
  const meta = { name: file.name || `photo-${Date.now()}.jpg`, parents: [link.folder_id], description: String(form.get('caption') ?? '') }
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${file.type || 'image/jpeg'}\r\n\r\n`, file, `\r\n--${boundary}--`,
  ])
  const up = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  })
  const j = await up.json()
  if (!up.ok) return json({ error: '上傳到 Google 雲端失敗：' + (j.error?.message ?? up.status) }, 502)

  const takenAt = String(form.get('taken_at') ?? '') || null
  const day = String(form.get('day') ?? '') || null
  const [row] = await asUser(uid, (tx) => tx`insert into photos (trip_id, uploader_id, taken_at, day, source, caption, drive_file_id)
      values (${tripId}, ${uid}, ${takenAt}, ${day}, ${String(form.get('source') ?? 'manual')}, ${String(form.get('caption') ?? '') || null}, ${j.id})
      returning id`)
  return json({ id: row.id })
}

async function image(uid: string, url: URL) {
  const photoId = url.searchParams.get('photo') ?? ''
  const [p] = await asUser(uid, (tx) => tx`select trip_id, drive_file_id from photos where id = ${photoId}`)
  if (!p) return json({ error: '找不到照片，或你不是成員' }, 404)
  const token = await driveToken(p.trip_id)
  let src = `https://www.googleapis.com/drive/v3/files/${p.drive_file_id}?alt=media`
  if (url.searchParams.get('size') !== 'full') {
    const m = await fetch(`https://www.googleapis.com/drive/v3/files/${p.drive_file_id}?fields=thumbnailLink`, { headers: { Authorization: `Bearer ${token}` } })
    const t = await m.json()
    if (t.thumbnailLink) src = t.thumbnailLink.replace(/=s\d+$/, '=s480')
  }
  const r = await fetch(src, { headers: { Authorization: `Bearer ${token}` } })
  if (!r.ok) return json({ error: '雲端上找不到這張照片（可能已在 Google 雲端被刪除）' }, 404)
  return new Response(r.body, { headers: { ...CORS, 'Content-Type': r.headers.get('Content-Type') ?? 'image/jpeg', 'Cache-Control': 'private, max-age=86400' } })
}

async function remove(uid: string, photoId: string) {
  const [p] = await asUser(uid, (tx) => tx`delete from photos where id = ${photoId} returning trip_id, drive_file_id`)
  if (!p) return json({ error: '沒有權限刪除這張照片' }, 403)
  try {
    const token = await driveToken(p.trip_id)
    await fetch(`https://www.googleapis.com/drive/v3/files/${p.drive_file_id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
  } catch { /* 雲端刪不掉也沒關係，網站上的紀錄已經刪了 */ }
  return json({ ok: true })
}

async function disconnect(uid: string, tripId: string) {
  const [t] = await asUser(uid, (tx) => tx`select is_owner(${tripId}) as owner`)
  if (!t?.owner) return json({ error: '只有創建者可以中斷連結' }, 403)
  const [link] = await sql`delete from drive_links where trip_id = ${tripId} returning refresh_token`
  if (link) await fetch(`https://oauth2.googleapis.com/revoke?token=${link.refresh_token}`, { method: 'POST' }).catch(() => {})
  tokenCache.delete(tripId)
  return json({ ok: true })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  const url = new URL(req.url)
  const action = url.pathname.split('/').filter(Boolean).pop()
  try {
    if (action === 'callback') return await callback(url)
    const uid = await callerId(req)
    if (!uid) return json({ error: '尚未登入' }, 401)
    switch (action) {
      case 'auth-url': return await authUrl(uid, (await req.json()).trip_id)
      case 'upload': return await upload(uid, req)
      case 'image': return await image(uid, url)
      case 'delete': return await remove(uid, (await req.json()).photo_id)
      case 'disconnect': return await disconnect(uid, (await req.json()).trip_id)
      default: return json({ error: '未知的路徑' }, 404)
    }
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }
})
