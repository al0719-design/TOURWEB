-- 0018：Gemini 每分鐘限制（Flash 5 次、Flash-Lite 15 次）——連續操作時自動排隊幾秒再送
-- 在 Supabase 後台 SQL Editor 整份貼上執行即可（可重複執行）

-- 最近兩分鐘的呼叫紀錄（只用來算每分鐘次數，自動清掉舊的）
create table if not exists ai_calls (
  id    bigserial primary key,
  model text not null,
  at    timestamptz not null default now()
);
create index if not exists ai_calls_model_at on ai_calls (model, at);
alter table ai_calls enable row level security; -- 不開放給網站，只有伺服器函式用

-- 搶一個「這一分鐘」的名額：有空位就登記並回傳 0；沒空位回傳要等幾秒
create or replace function reserve_ai_slot(p_model text, p_rpm int) returns numeric
language plpgsql security definer set search_path = public as $$
declare v_n int; v_oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('ai_slot:' || p_model));
  delete from ai_calls where at < now() - interval '2 minutes';
  select count(*), min(at) into v_n, v_oldest
    from ai_calls where model = p_model and at > now() - interval '60 seconds';
  if v_n < p_rpm then
    insert into ai_calls (model) values (p_model);
    return 0;
  end if;
  return greatest(0.5, extract(epoch from (v_oldest + interval '61 seconds' - now())));
end $$;

-- 被 Google 以「每分鐘超量」擋下的那次不算進每日次數
create or replace function refund_ai_quota(p_model text) returns void
language sql security definer set search_path = public as $$
  update ai_usage set count = greatest(count - 1, 0)
   where usage_day = (now() at time zone 'America/Los_Angeles')::date and model = p_model;
$$;

revoke execute on function reserve_ai_slot(text, int), refund_ai_quota(text) from public, authenticated, anon;
