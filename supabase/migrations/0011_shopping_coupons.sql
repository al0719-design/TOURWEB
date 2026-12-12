-- 備忘錄新增「購物清單」與「優惠券」：可附圖片、數量、備註、打勾

alter table note_items add column if not exists memo text;          -- 備註（購物清單）／優惠內容、條碼號碼（優惠券）
alter table note_items add column if not exists valid_until date;   -- 優惠券期限

-- 圖片儲存桶：路徑 {trip_id}/{檔名}；成員可看，可編輯者可上傳、刪除
insert into storage.buckets (id, name, public) values ('notes', 'notes', false)
  on conflict (id) do nothing;
create policy "成員可讀備忘圖片" on storage.objects for select to authenticated
  using (bucket_id = 'notes' and is_member(((storage.foldername(name))[1])::uuid));
create policy "可編輯者可上傳備忘圖片" on storage.objects for insert to authenticated
  with check (bucket_id = 'notes' and can_edit(((storage.foldername(name))[1])::uuid));
create policy "可編輯者可刪除備忘圖片" on storage.objects for delete to authenticated
  using (bucket_id = 'notes' and can_edit(((storage.foldername(name))[1])::uuid));

-- 現有旅行補上兩個區塊
insert into note_sections (trip_id, kind, title, sort_order)
  select t.id, k.kind, k.title, k.ord from trips t
  cross join (values ('shopping', '購物清單', 5), ('coupons', '優惠券', 6)) as k(kind, title, ord)
  where not exists (select 1 from note_sections s where s.trip_id = t.id and s.kind = k.kind);

-- 之後新建的旅行也會有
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
    (v.id, 'ideas', '想法記錄', 2), (v.id, 'diary', '日記', 3), (v.id, 'album', '相簿', 4),
    (v.id, 'shopping', '購物清單', 5), (v.id, 'coupons', '優惠券', 6);
  insert into guide_categories (trip_id, name, sort_order) values
    (v.id, '美食', 0), (v.id, '退稅', 1), (v.id, '藥妝', 2), (v.id, '交通', 3), (v.id, '購物', 4);
  return v;
end $$;
