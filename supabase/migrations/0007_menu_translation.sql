-- 菜單翻譯：照片儲存空間、額度計數、僅檢視成員也能翻譯菜單

-- 私人儲存桶：路徑格式 {trip_id}/{檔名}
insert into storage.buckets (id, name, public) values ('menus', 'menus', false)
  on conflict (id) do nothing;

create policy "成員可讀菜單照片" on storage.objects for select to authenticated
  using (bucket_id = 'menus' and is_member(((storage.foldername(name))[1])::uuid));
create policy "成員可上傳菜單照片" on storage.objects for insert to authenticated
  with check (bucket_id = 'menus' and is_member(((storage.foldername(name))[1])::uuid));

-- 翻譯菜單是個人用途，僅檢視的成員也可以新增
drop policy if exists "可編輯者可新增" on menu_scans;
create policy "成員可新增菜單翻譯" on menu_scans for insert
  with check (is_member(trip_id) and user_id = auth.uid());

-- 額度：以美西日期計（Gemini 免費額度在美西午夜重置）；未達上限才加一並回傳 true
create or replace function consume_ai_quota(p_model text, p_limit int) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_day date := (now() at time zone 'America/Los_Angeles')::date; v_count int;
begin
  insert into ai_usage (usage_day, model, count) values (v_day, p_model, 0)
    on conflict (usage_day, model) do nothing;
  update ai_usage set count = count + 1
   where usage_day = v_day and model = p_model and count < p_limit
   returning count into v_count;
  return v_count is not null;
end $$;

-- 額度用完時把今天的計數補滿（Google 已回 429，代表實際額度比設定的還少）
create or replace function exhaust_ai_quota(p_model text, p_limit int) returns void
language sql security definer set search_path = public as $$
  update ai_usage set count = greatest(count, p_limit)
   where usage_day = (now() at time zone 'America/Los_Angeles')::date and model = p_model;
$$;

revoke execute on function consume_ai_quota(text, int), exhaust_ai_quota(text, int) from public, authenticated;
