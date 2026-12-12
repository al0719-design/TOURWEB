-- 收據：照片存私人儲存桶 receipts，辨識出的品項存在 expenses.receipt_items
alter table expenses add column if not exists receipt_items jsonb;

insert into storage.buckets (id, name, public) values ('receipts', 'receipts', false)
  on conflict (id) do nothing;
create policy "成員可讀收據" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and is_member(((storage.foldername(name))[1])::uuid));
create policy "可編輯者可上傳收據" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and can_edit(((storage.foldername(name))[1])::uuid));
create policy "可編輯者可刪除收據" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and can_edit(((storage.foldername(name))[1])::uuid));
