-- 相簿：照片存在創建者的 Google 雲端，網站只記錄檔案編號

-- 每趟旅行連一個 Google 雲端資料夾（創建者授權）；refresh token 只有函式讀得到
create table if not exists drive_links (
  trip_id       uuid primary key references trips(id) on delete cascade,
  user_id       uuid not null references profiles(id),
  email         text,
  refresh_token text not null,
  folder_id     text not null,
  created_at    timestamptz not null default now()
);
alter table drive_links enable row level security;   -- 不開 policy

create table if not exists oauth_states (
  state      text primary key,
  trip_id    uuid not null references trips(id) on delete cascade,
  user_id    uuid not null,
  expires_at timestamptz not null
);
alter table oauth_states enable row level security;  -- 不開 policy

-- 成員可以查這趟旅行有沒有連上雲端（不會拿到 token）
create or replace function drive_status(p_trip uuid) returns json
language plpgsql security definer set search_path = public as $$
declare r drive_links;
begin
  if not is_member(p_trip) then return null; end if;
  select * into r from drive_links where trip_id = p_trip;
  if r.trip_id is null then return json_build_object('connected', false); end if;
  return json_build_object('connected', true, 'email', r.email, 'folder_id', r.folder_id,
                           'mine', r.user_id = auth.uid());
end $$;
revoke all on function drive_status(uuid) from public, anon;
grant execute on function drive_status(uuid) to authenticated;

-- 照片：所有成員都能上傳；上傳者本人或可編輯者能刪
drop policy if exists "可編輯者可新增" on photos;
drop policy if exists "可編輯者可刪除" on photos;
create policy "成員可上傳照片" on photos for insert
  with check (is_member(trip_id) and uploader_id = auth.uid()
              and exists (select 1 from trips where id = trip_id and status <> 'ended'));
create policy "本人或可編輯者可刪照片" on photos for delete
  using (uploader_id = auth.uid() or can_edit(trip_id));
