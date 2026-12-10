-- 權限輔助函式改成 plpgsql，確保以擁有者權限執行、不被查詢規劃器內嵌，避免 RLS 互相呼叫造成遞迴
create or replace function is_member(t uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (select 1 from trip_members m
                 where m.trip_id = t and m.user_id = auth.uid() and m.status = 'approved');
end $$;

create or replace function can_edit(t uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (select 1 from trip_members m join trips tr on tr.id = m.trip_id
                 where m.trip_id = t and m.user_id = auth.uid() and m.status = 'approved'
                   and m.role in ('owner', 'editor') and tr.status <> 'ended');
end $$;

create or replace function is_owner(t uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (select 1 from trips where id = t and owner_id = auth.uid());
end $$;
