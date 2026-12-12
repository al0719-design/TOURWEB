-- 票券檔案儲存空間、打卡權限

-- 私人儲存桶：路徑格式 {trip_id}/{檔名}；成員可讀，可編輯者可上傳與刪除
insert into storage.buckets (id, name, public) values ('docs', 'docs', false)
  on conflict (id) do nothing;

create policy "成員可讀票券檔案" on storage.objects for select to authenticated
  using (bucket_id = 'docs' and is_member(((storage.foldername(name))[1])::uuid));
create policy "可編輯者可上傳票券檔案" on storage.objects for insert to authenticated
  with check (bucket_id = 'docs' and can_edit(((storage.foldername(name))[1])::uuid));
create policy "可編輯者可刪除票券檔案" on storage.objects for delete to authenticated
  using (bucket_id = 'docs' and can_edit(((storage.foldername(name))[1])::uuid));

-- 打卡是個人紀錄：所有成員都能打卡，只能改、刪自己的
alter table checkins add column if not exists place text;
drop policy if exists "可編輯者可新增" on checkins;
drop policy if exists "可編輯者可修改" on checkins;
drop policy if exists "可編輯者可刪除" on checkins;
create policy "成員可打卡" on checkins for insert
  with check (is_member(trip_id) and user_id = auth.uid()
              and exists (select 1 from trips where id = trip_id and status <> 'ended'));
create policy "本人可改打卡" on checkins for update using (user_id = auth.uid());
create policy "本人可刪打卡" on checkins for delete using (user_id = auth.uid());
