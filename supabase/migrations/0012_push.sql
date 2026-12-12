-- 推播提醒：訂閱、金鑰、已送紀錄、每 5 分鐘排程

create table if not exists push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now()
);
alter table push_subscriptions enable row level security;
create policy "管理自己的推播訂閱" on push_subscriptions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 金鑰與排程密碼：只有函式讀得到
create table if not exists push_config (
  id            int primary key default 1 check (id = 1),
  vapid_public  text,
  vapid_private text,
  cron_secret   text not null
);
alter table push_config enable row level security;
insert into push_config (id, cron_secret) values (1, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (id) do nothing;

create table if not exists push_sent (
  user_id uuid not null,
  ref     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, ref)
);
alter table push_sent enable row level security;

alter table notifications add column if not exists pushed boolean not null default false;
alter table trip_members add column if not exists push_enabled boolean not null default true;

create or replace function set_my_push(p_trip uuid, p_on boolean) returns void
language sql security definer set search_path = public as $$
  update trip_members set push_enabled = p_on where trip_id = p_trip and user_id = auth.uid();
$$;
revoke all on function set_my_push(uuid, boolean) from public, anon;
grant execute on function set_my_push(uuid, boolean) to authenticated;

-- 排程：每 5 分鐘叫一次 push 函式檢查有沒有要提醒的事
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
select cron.unschedule('tourweb-push') where exists (select 1 from cron.job where jobname = 'tourweb-push');
select cron.schedule('tourweb-push', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://avvewhedakzjwpgqgqse.supabase.co/functions/v1/push/run',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', (select cron_secret from public.push_config where id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000)
$job$);
