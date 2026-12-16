-- 站內 AI 問答：每個人的對話只有自己看得到
create table if not exists ai_messages (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references trips(id) on delete cascade,
  user_id    uuid not null references profiles(id) on delete cascade,
  role       text not null check (role in ('user', 'model')),
  content    text not null,
  sources    jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ai_messages_trip_user on ai_messages (trip_id, user_id, created_at);
alter table ai_messages enable row level security;
create policy "看自己的 AI 對話" on ai_messages for select using (user_id = auth.uid());
create policy "刪自己的 AI 對話" on ai_messages for delete using (user_id = auth.uid());
