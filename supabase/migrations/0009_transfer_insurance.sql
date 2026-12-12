-- 裝置轉移碼、個人旅平險資料

-- 轉移碼：舊手機產生 8 碼（10 分鐘有效、只能用一次），新手機輸入後接回同一身分
create table if not exists transfer_codes (
  code          text primary key,
  user_id       uuid not null,
  refresh_token text,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  claimed_at    timestamptz
);
alter table transfer_codes enable row level security;   -- 不開任何 policy：只能透過下面的函式存取

create or replace function create_transfer_code(p_refresh text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_code text := ''; v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; i int;
begin
  if auth.uid() is null then raise exception '尚未登入'; end if;
  delete from transfer_codes where user_id = auth.uid() or expires_at < now() - interval '1 day';
  for i in 1..8 loop
    v_code := v_code || substr(v_chars, 1 + (get_byte(gen_random_bytes(1), 0) % 32), 1);
  end loop;
  insert into transfer_codes (code, user_id, refresh_token, expires_at)
    values (v_code, auth.uid(), p_refresh, now() + interval '10 minutes');
  return v_code;
end $$;

create or replace function claim_transfer_code(p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text; v_code text := upper(replace(p_code, ' ', ''));
begin
  select refresh_token into v_token from transfer_codes
   where code = v_code and claimed_at is null and expires_at > now()
   for update;
  if v_token is null then return null; end if;
  update transfer_codes set claimed_at = now(), refresh_token = null where code = v_code;
  return v_token;
end $$;

create or replace function transfer_status(p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare r transfer_codes;
begin
  select * into r from transfer_codes where code = p_code and user_id = auth.uid();
  if r is null then return 'cancelled'; end if;
  if r.claimed_at is not null then return 'claimed'; end if;
  if r.expires_at < now() then return 'expired'; end if;
  return 'pending';
end $$;

create or replace function cancel_transfer_code() returns void
language sql security definer set search_path = public as $$
  delete from transfer_codes where user_id = auth.uid() and claimed_at is null;
$$;

revoke all on function create_transfer_code(text), claim_transfer_code(text), transfer_status(text), cancel_transfer_code() from public, anon;
grant execute on function create_transfer_code(text), transfer_status(text), cancel_transfer_code() to authenticated;
grant execute on function claim_transfer_code(text) to anon, authenticated;

-- 旅平險：每個人自己的保險公司、24 小時電話、保單備註
alter table trip_members add column if not exists insurance jsonb not null default '{}'::jsonb;

create or replace function set_my_insurance(p_trip uuid, p_info jsonb) returns void
language sql security definer set search_path = public as $$
  update trip_members set insurance = p_info where trip_id = p_trip and user_id = auth.uid();
$$;
revoke all on function set_my_insurance(uuid, jsonb) from public, anon;
grant execute on function set_my_insurance(uuid, jsonb) to authenticated;
