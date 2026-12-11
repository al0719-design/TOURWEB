-- Claude 連接器金鑰：一人一組，產生新的會作廢舊的；資料庫只存雜湊
-- Supabase 的 pgcrypto 裝在 extensions schema，所以 search_path 要包含它
create or replace function create_connector_key() returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_token text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  v_token := 'tw_' || encode(gen_random_bytes(24), 'hex');
  update connector_keys set revoked_at = now() where user_id = auth.uid() and revoked_at is null;
  insert into connector_keys (user_id, key_hash) values (auth.uid(), encode(digest(v_token, 'sha256'), 'hex'));
  return v_token;
end $$;

create or replace function revoke_connector_key() returns void
language plpgsql security definer set search_path = public as $$
begin
  update connector_keys set revoked_at = now() where user_id = auth.uid() and revoked_at is null;
end $$;

grant execute on function create_connector_key(), revoke_connector_key() to authenticated;
