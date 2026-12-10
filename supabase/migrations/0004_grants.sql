-- 新版 Supabase 專案不再自動把資料表權限開給登入使用者，需明確授權。
-- 匿名登入的使用者也屬於 authenticated 角色；實際能看能改哪些資料仍由各表的 RLS 規則把關。
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- 之後新增的資料表、序列、函式也自動授權
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
alter default privileges in schema public grant execute on functions to authenticated;
