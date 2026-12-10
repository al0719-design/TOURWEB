-- TOURWEB 初始資料庫結構
-- 身分：Supabase 匿名登入（auth.uid()），一支手機一個身分，可用裝置轉移碼接回。
-- 權限：每張表都開 Row Level Security；已結束的旅行資料庫層拒絕寫入。

create extension if not exists pgcrypto;

-- ---------- 型別 ----------
create type trip_status   as enum ('planning', 'traveling', 'ended');
create type member_role   as enum ('owner', 'editor', 'viewer');
create type member_status as enum ('pending', 'approved', 'rejected', 'removed');

-- ---------- 使用者 ----------
create table profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  display_name  text not null,
  transfer_code text unique,               -- 裝置轉移碼（雜湊前的原文只顯示一次）
  created_at    timestamptz not null default now()
);

-- ---------- 旅行與成員 ----------
create table trips (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  start_date  date not null,
  end_date    date not null,
  party_size  int  not null default 1,
  pin         char(6) not null unique,
  status      trip_status not null default 'planning',
  owner_id    uuid not null references profiles(id),
  claude_project_url text,                -- 「在 Claude 開啟」按鈕要開的 Project
  created_at  timestamptz not null default now(),
  ended_at    timestamptz,
  check (end_date >= start_date)
);

create table trip_members (
  trip_id      uuid not null references trips(id) on delete cascade,
  user_id      uuid not null references profiles(id) on delete cascade,
  role         member_role not null default 'viewer',
  status       member_status not null default 'pending',
  display_name text not null,
  requested_at timestamptz not null default now(),
  decided_at   timestamptz,
  primary key (trip_id, user_id)
);

-- ---------- 權限輔助函式 ----------
create or replace function is_member(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trip_members m
                 where m.trip_id = t and m.user_id = auth.uid() and m.status = 'approved');
$$;

create or replace function can_edit(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trip_members m join trips tr on tr.id = m.trip_id
                 where m.trip_id = t and m.user_id = auth.uid() and m.status = 'approved'
                   and m.role in ('owner', 'editor') and tr.status <> 'ended');
$$;

create or replace function is_owner(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from trips where id = t and owner_id = auth.uid());
$$;

-- ---------- 行程 ----------
create table itinerary_items (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references trips(id) on delete cascade,
  day          date not null,
  sort_order   int  not null default 0,
  start_time   time,
  title        text not null,
  category     text not null default 'spot',   -- spot / food / transport / lodging / shopping / task
  is_scheduled boolean not null default false, -- 已排定時間（訂位、車票、班機）
  place_name   text,
  address      text,
  lat          double precision,
  lng          double precision,
  google_place_id text,
  note         text,
  done         boolean not null default false, -- 右滑打勾：已結束
  done_at      timestamptz,
  created_by   uuid references profiles(id),
  updated_at   timestamptz not null default now()
);
create index on itinerary_items (trip_id, day, done, sort_order);

create table flights (
  id            uuid primary key default gen_random_uuid(),
  trip_id       uuid not null references trips(id) on delete cascade,
  direction     text not null check (direction in ('outbound', 'return')),
  airline       text,
  flight_no     text not null,
  dep_airport   text not null,
  dep_terminal  text,
  dep_time      timestamptz not null,
  arr_airport   text not null,
  arr_terminal  text,
  arr_time      timestamptz not null,
  checkin_hours int  not null default 48,      -- 預辦登機開放時間（起飛前幾小時）
  checkin_url   text,
  booking_ref   text
);

create table lodgings (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references trips(id) on delete cascade,
  name        text not null,
  address     text,
  check_in    date not null,
  check_out   date not null,
  booking_ref text,
  lat         double precision,
  lng         double precision
);

-- ---------- 旅程必辦事項 ----------
create table task_templates (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles(id) on delete cascade,
  kind        text not null,      -- vjw / checkin_out / checkin_return / tax_refund / custom
  title       text not null,
  url         text,
  enabled     boolean not null default true,
  sort_order  int not null default 0
);

create table trip_tasks (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references trips(id) on delete cascade,
  flight_id   uuid references flights(id) on delete cascade,
  kind        text not null,
  title       text not null,
  url         text,
  due_at      timestamptz,        -- 顯示在哪一天、何時提醒
  done        boolean not null default false,
  done_at     timestamptz
);

-- ---------- 記帳 ----------
create table expenses (
  id             uuid primary key default gen_random_uuid(),
  trip_id        uuid not null references trips(id) on delete cascade,
  spent_on       date not null default current_date,
  title          text,
  category       text not null,   -- food / transport / lodging / ticket / shopping / drugstore / other
  amount_jpy     numeric(12, 0) not null check (amount_jpy >= 0),
  payment_method text not null,   -- cash / card / ic / mobile
  payer_id       uuid not null references profiles(id),
  tax_free       boolean not null default false,
  receipt_path   text,
  created_by     uuid references profiles(id),
  created_at     timestamptz not null default now()
);

create table expense_shares (
  expense_id uuid not null references expenses(id) on delete cascade,
  trip_id    uuid not null references trips(id) on delete cascade,
  user_id    uuid not null references profiles(id),
  amount_jpy numeric(12, 0) not null,
  primary key (expense_id, user_id)
);

-- ---------- 票券、語句、旅遊資料 ----------
create table documents (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references trips(id) on delete cascade,
  doc_type    text not null,      -- flight / train / ticket / reservation / insurance / id_copy
  title       text not null,
  valid_on    date,
  itinerary_item_id uuid references itinerary_items(id) on delete set null,
  file_path   text,
  note        text
);

create table phrases (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references trips(id) on delete cascade,
  category    text,
  zh          text not null,
  ja          text not null,
  romaji      text,
  sort_order  int not null default 0
);

create table guide_categories (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references trips(id) on delete cascade,
  name       text not null,
  sort_order int not null default 0
);

create table guide_items (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references trips(id) on delete cascade,
  category_id uuid references guide_categories(id) on delete set null,
  title       text not null,
  body        text,
  url         text,
  tags        text[] not null default '{}',
  file_path   text,
  place_name  text,
  lat         double precision,
  lng         double precision,
  created_by  uuid references profiles(id),
  updated_at  timestamptz not null default now()
);

-- ---------- 備忘錄、日記、相簿 ----------
create table note_sections (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references trips(id) on delete cascade,
  kind       text not null,       -- packing / checklist / ideas / diary / album / custom
  title      text not null,
  sort_order int not null default 0,
  hidden     boolean not null default false
);

create table note_items (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references trips(id) on delete cascade,
  section_id  uuid not null references note_sections(id) on delete cascade,
  body        text not null,
  category    text,               -- 行李分類
  leg         text,               -- outbound / return
  checked     boolean not null default false,
  assignee_id uuid references profiles(id),
  qty         int,
  due_at      timestamptz,
  photo_path  text,
  day         date,
  sort_order  int not null default 0,
  created_by  uuid references profiles(id)
);

create table diary_entries (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references trips(id) on delete cascade,
  user_id    uuid not null references profiles(id) on delete cascade,
  day        date not null,
  body       text not null default '',
  mood       text,
  shared     boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (trip_id, user_id, day)
);

create table photos (
  id            uuid primary key default gen_random_uuid(),
  trip_id       uuid not null references trips(id) on delete cascade,
  uploader_id   uuid not null references profiles(id),
  taken_at      timestamptz,
  day           date,
  source        text not null default 'manual',  -- menu / document / checkin / manual
  caption       text,
  drive_file_id text,
  drive_thumb_id text,
  created_at    timestamptz not null default now()
);

-- ---------- 打卡、菜單 ----------
create table checkins (
  id        uuid primary key default gen_random_uuid(),
  trip_id   uuid not null references trips(id) on delete cascade,
  user_id   uuid not null references profiles(id),
  at        timestamptz not null default now(),
  lat       double precision not null,
  lng       double precision not null,
  note      text,
  photo_id  uuid references photos(id) on delete set null
);

create table menu_scans (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references trips(id) on delete cascade,
  user_id      uuid not null references profiles(id),
  image_path   text not null,
  overlay_path text,
  items        jsonb,               -- [{zh, ja, price, unit, tax, confidence, raw}]
  notices      jsonb,               -- 這張菜單的提醒（お通し、時価…）
  model        text,
  status       text not null default 'pending', -- pending / done / quota_exceeded / failed
  created_at   timestamptz not null default now()
);

-- ---------- 訊息、變更紀錄、AI 額度、連接器 ----------
create table notifications (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid references trips(id) on delete cascade,
  user_id    uuid not null references profiles(id) on delete cascade,
  kind       text not null,         -- join_request / reminder / member_change
  payload    jsonb not null default '{}',
  read       boolean not null default false,
  created_at timestamptz not null default now()
);

create table change_log (
  id         bigserial primary key,
  trip_id    uuid not null references trips(id) on delete cascade,
  user_id    uuid,
  via        text not null default 'web',  -- web / claude
  table_name text not null,
  row_id     uuid,
  action     text not null,
  before     jsonb,
  after      jsonb,
  at         timestamptz not null default now()
);

create table ai_usage (
  usage_day date not null,          -- 以美西日期計（Gemini 額度在美西午夜重置）
  model     text not null,
  count     int  not null default 0,
  primary key (usage_day, model)
);

create table connector_keys (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references profiles(id) on delete cascade,
  key_hash   text not null unique,  -- 只存雜湊
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- ---------- Row Level Security ----------
alter table profiles enable row level security;
create policy "自己的個人資料" on profiles for all
  using (id = auth.uid()) with check (id = auth.uid());
create policy "同旅行成員看得到彼此名稱" on profiles for select
  using (exists (select 1 from trip_members a join trip_members b on a.trip_id = b.trip_id
                 where a.user_id = auth.uid() and a.status = 'approved' and b.user_id = profiles.id));

alter table trips enable row level security;
create policy "成員可看旅行" on trips for select using (is_member(id));
create policy "創建者可改旅行" on trips for update using (is_owner(id) and status <> 'ended');

alter table trip_members enable row level security;
create policy "成員可看成員名單" on trip_members for select
  using (is_member(trip_id) or user_id = auth.uid());
create policy "創建者審核與調整" on trip_members for update using (is_owner(trip_id));

-- 一般資料表：成員可讀；可編輯者在未結束時可寫
do $$
declare t text;
begin
  foreach t in array array['itinerary_items','flights','lodgings','trip_tasks','expenses',
    'expense_shares','documents','phrases','guide_categories','guide_items','note_sections',
    'note_items','photos','checkins','menu_scans'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "成員可讀" on %I for select using (is_member(trip_id))', t);
    execute format('create policy "可編輯者可新增" on %I for insert with check (can_edit(trip_id))', t);
    execute format('create policy "可編輯者可修改" on %I for update using (can_edit(trip_id))', t);
    execute format('create policy "可編輯者可刪除" on %I for delete using (can_edit(trip_id))', t);
  end loop;
end $$;

-- 日記：本人可寫（旅行結束後鎖住）；分享的日記成員可讀
alter table diary_entries enable row level security;
create policy "本人可讀日記" on diary_entries for select
  using (user_id = auth.uid() or (shared and is_member(trip_id)));
create policy "本人可寫日記" on diary_entries for all
  using (user_id = auth.uid() and is_member(trip_id)
         and exists (select 1 from trips where id = trip_id and status <> 'ended'))
  with check (user_id = auth.uid());

alter table task_templates enable row level security;
create policy "自己的範本" on task_templates for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table notifications enable row level security;
create policy "自己的訊息" on notifications for select using (user_id = auth.uid());
create policy "標為已讀" on notifications for update using (user_id = auth.uid());

alter table change_log enable row level security;
create policy "成員可看變更紀錄" on change_log for select using (is_member(trip_id));

alter table ai_usage enable row level security;
create policy "登入者可看額度" on ai_usage for select using (auth.uid() is not null);

alter table connector_keys enable row level security;
create policy "自己的金鑰" on connector_keys for select using (user_id = auth.uid());

-- ---------- 變更紀錄觸發器 ----------
create or replace function log_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare rec jsonb; t uuid;
begin
  rec := coalesce(to_jsonb(new), to_jsonb(old));
  t := (rec ->> 'trip_id')::uuid;
  insert into change_log (trip_id, user_id, via, table_name, row_id, action, before, after)
  values (t, auth.uid(), coalesce(current_setting('app.via', true), 'web'), tg_table_name,
          (rec ->> 'id')::uuid, tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['itinerary_items','flights','lodgings','expenses','documents','guide_items'] loop
    execute format('create trigger %I after insert or update or delete on %I
                    for each row execute function log_change()', t || '_log', t);
  end loop;
end $$;

-- ---------- 流程函式（RPC） ----------
-- 建立旅行：產生不重複 PIN、創建者成為 owner、建立預設備忘區塊與旅遊資料分類
create or replace function create_trip(p_name text, p_start date, p_end date,
                                       p_party int, p_display_name text)
returns trips language plpgsql security definer set search_path = public as $$
declare v trips; v_pin text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into profiles (id, display_name) values (auth.uid(), p_display_name)
    on conflict (id) do update set display_name = excluded.display_name;
  loop
    v_pin := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from trips where pin = v_pin);
  end loop;
  insert into trips (name, start_date, end_date, party_size, pin, owner_id)
    values (p_name, p_start, p_end, p_party, v_pin, auth.uid()) returning * into v;
  insert into trip_members (trip_id, user_id, role, status, display_name, decided_at)
    values (v.id, auth.uid(), 'owner', 'approved', p_display_name, now());
  insert into note_sections (trip_id, kind, title, sort_order) values
    (v.id, 'packing', '行李整理', 0), (v.id, 'checklist', 'CHECK LIST', 1),
    (v.id, 'ideas', '想法記錄', 2), (v.id, 'diary', '日記', 3), (v.id, 'album', '相簿', 4);
  insert into guide_categories (trip_id, name, sort_order) values
    (v.id, '美食', 0), (v.id, '退稅', 1), (v.id, '藥妝', 2), (v.id, '交通', 3), (v.id, '購物', 4);
  return v;
end $$;

-- 查 PIN（只回傳名稱與日期供確認，不暴露其他資料）
create or replace function peek_trip(p_pin text)
returns table (trip_id uuid, name text, start_date date, end_date date)
language sql stable security definer set search_path = public as $$
  select id, name, start_date, end_date from trips where pin = p_pin and status <> 'ended';
$$;

-- 申請加入：建立待審核成員並通知創建者
create or replace function request_join(p_pin text, p_display_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v trips;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into v from trips where pin = p_pin and status <> 'ended';
  if not found then raise exception 'PIN 碼錯誤或旅行已結束'; end if;
  insert into profiles (id, display_name) values (auth.uid(), p_display_name)
    on conflict (id) do update set display_name = excluded.display_name;
  insert into trip_members (trip_id, user_id, display_name)
    values (v.id, auth.uid(), p_display_name)
    on conflict (trip_id, user_id) do update
      set status = case when trip_members.status in ('rejected', 'removed')
                        then 'pending'::member_status else trip_members.status end,
          requested_at = now();
  insert into notifications (trip_id, user_id, kind, payload)
    values (v.id, v.owner_id, 'join_request',
            jsonb_build_object('user_id', auth.uid(), 'display_name', p_display_name));
  return v.id;
end $$;

-- 審核：創建者接受（選權限）或拒絕
create or replace function decide_member(p_trip uuid, p_user uuid, p_accept boolean,
                                         p_role member_role default 'viewer')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_owner(p_trip) then raise exception 'only owner'; end if;
  update trip_members
     set status = case when p_accept then 'approved'::member_status else 'rejected'::member_status end,
         role = case when p_accept then p_role else role end,
         decided_at = now()
   where trip_id = p_trip and user_id = p_user and role <> 'owner';
  insert into notifications (trip_id, user_id, kind, payload)
    values (p_trip, p_user, 'member_change',
            jsonb_build_object('accepted', p_accept, 'role', p_role));
end $$;

-- 結束旅行（僅創建者）
create or replace function end_trip(p_trip uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner(p_trip) then raise exception 'only owner'; end if;
  update trips set status = 'ended', ended_at = now() where id = p_trip;
end $$;

-- ---------- 即時同步 ----------
alter publication supabase_realtime add table
  itinerary_items, flights, lodgings, trip_tasks, expenses, expense_shares, documents,
  phrases, guide_items, note_items, diary_entries, photos, menu_scans, notifications, trip_members;
