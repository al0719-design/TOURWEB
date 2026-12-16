-- 0016：Google 收藏地點、足跡、必辦事項範本、票券 AI 歸檔
-- 在 Supabase 後台 SQL Editor 整份貼上執行即可（可重複執行）

-- ---------- 收藏地點（Google 地圖收藏清單匯入，或從旅遊資料加入） ----------
create table if not exists places (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references trips(id) on delete cascade,
  name        text not null,
  address     text,
  lat         double precision,
  lng         double precision,
  note        text,
  url         text,
  list_name   text,                       -- 匯入時的清單名稱，例如「想去」「福岡美食」
  source      text not null default 'manual', -- google_list / google_starred / manual
  dedupe_key  text not null,              -- 重複匯入時用來避免重複
  created_by  uuid references profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (trip_id, dedupe_key)
);
alter table places enable row level security;
drop policy if exists "成員可讀" on places;
drop policy if exists "可編輯者可新增" on places;
drop policy if exists "可編輯者可修改" on places;
drop policy if exists "可編輯者可刪除" on places;
create policy "成員可讀" on places for select using (is_member(trip_id));
create policy "可編輯者可新增" on places for insert with check (can_edit(trip_id));
create policy "可編輯者可修改" on places for update using (can_edit(trip_id));
create policy "可編輯者可刪除" on places for delete using (can_edit(trip_id));

-- ---------- 足跡（網站開著時自動記錄、匯入 Google 時間軸） ----------
create table if not exists track_points (
  id        bigserial primary key,
  trip_id   uuid not null references trips(id) on delete cascade,
  user_id   uuid not null references profiles(id) on delete cascade default auth.uid(),
  at        timestamptz not null,
  lat       double precision not null,
  lng       double precision not null,
  accuracy  real,
  source    text not null default 'web',   -- web / timeline
  kind      text not null default 'point', -- point / visit（時間軸裡停留的地點）
  place     text,
  unique (trip_id, user_id, source, at)
);
create index if not exists track_points_trip_at on track_points (trip_id, at);
alter table track_points enable row level security;
drop policy if exists "成員可看足跡" on track_points;
drop policy if exists "本人可記錄足跡" on track_points;
drop policy if exists "本人可刪足跡" on track_points;
create policy "成員可看足跡" on track_points for select using (is_member(trip_id));
-- 每個成員（含僅檢視）都可以記錄自己的足跡；旅行結束後不再寫入
create policy "本人可記錄足跡" on track_points for insert
  with check (user_id = auth.uid() and is_member(trip_id)
              and exists (select 1 from trips where id = trip_id and status <> 'ended'));
create policy "本人可刪足跡" on track_points for delete using (user_id = auth.uid());

-- ---------- 必辦事項範本 ----------
-- anchor：依去程或回程班機產生；offset_hours：起飛前幾小時（空白 = 用班機卡上的預辦登機小時數）
alter table task_templates add column if not exists anchor text not null default 'outbound';
alter table task_templates add column if not exists offset_hours numeric;
alter table task_templates add column if not exists note text;
do $$ begin
  alter table task_templates add constraint task_templates_anchor check (anchor in ('outbound', 'return'));
exception when duplicate_object then null; end $$;

alter table trip_tasks add column if not exists note text;

-- 第一次用到時，幫使用者建立四項預設範本
create or replace function ensure_task_templates(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or exists (select 1 from task_templates where user_id = p_user) then return; end if;
  insert into task_templates (user_id, kind, title, url, anchor, offset_hours, sort_order) values
    (p_user, 'vjw', '填寫 Visit Japan Web（入境審查與海關申報）', 'https://www.vjw.digital.go.jp/', 'outbound', 72, 0),
    (p_user, 'checkin_out', '去程線上預辦登機', null, 'outbound', null, 1),
    (p_user, 'checkin_return', '回程線上預辦登機', null, 'return', null, 2),
    (p_user, 'tax_refund', '退稅海關確認：託運行李前先到海關 KIOSK 掃護照', null, 'return', 3, 3);
end $$;

-- 存好班機後依「旅行創建者」的範本產生必辦事項；已打勾的保留，關掉或刪掉的範本會移除未完成的事項
create or replace function sync_flight_tasks() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid;
  tpl task_templates;
  v_kind text;
  v_kinds text[] := '{}';
  v_is_checkin boolean;
begin
  select owner_id into v_owner from trips where id = new.trip_id;
  perform ensure_task_templates(v_owner);
  for tpl in select * from task_templates
             where user_id = v_owner and enabled and anchor = new.direction order by sort_order loop
    v_is_checkin := tpl.kind in ('checkin_out', 'checkin_return');
    v_kind := case when tpl.kind in ('vjw', 'checkin_out', 'checkin_return', 'tax_refund') then tpl.kind
                   else 'custom:' || tpl.id end;
    v_kinds := v_kinds || v_kind;
    insert into trip_tasks (trip_id, flight_id, kind, title, url, note, due_at) values (
      new.trip_id, new.id, v_kind,
      tpl.title || case when v_is_checkin then ' ' || new.flight_no else '' end,
      coalesce(case when v_is_checkin then new.checkin_url end, tpl.url),
      tpl.note,
      new.dep_time - make_interval(mins => round(coalesce(tpl.offset_hours, new.checkin_hours) * 60)::int))
    on conflict (flight_id, kind) do update
      set title = excluded.title, url = excluded.url, note = excluded.note, due_at = excluded.due_at;
  end loop;
  delete from trip_tasks where flight_id = new.id and not done and not (kind = any (v_kinds));
  return new;
end $$;

-- 範本改完後套用到這趟旅行（僅創建者；依創建者的範本重新產生）
create or replace function apply_task_templates(p_trip uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner(p_trip) or not can_edit(p_trip) then raise exception '只有創建者可以套用範本'; end if;
  update flights set checkin_hours = checkin_hours where trip_id = p_trip;
end $$;

-- 網站用：只能幫自己建立預設範本
create or replace function seed_my_task_templates() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform ensure_task_templates(auth.uid());
end $$;

-- ---------- 權限與即時同步 ----------
grant select, insert, update, delete on places, track_points to authenticated;
grant usage, select on sequence track_points_id_seq to authenticated;
revoke execute on function ensure_task_templates(uuid) from public, authenticated;
grant execute on function seed_my_task_templates(), apply_task_templates(uuid) to authenticated;

do $$ begin
  alter publication supabase_realtime add table places;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table track_points;
exception when duplicate_object then null; end $$;
