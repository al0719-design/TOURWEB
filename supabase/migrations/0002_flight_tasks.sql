-- 班機時區（班機時間以當地時間輸入與顯示）
alter table flights add column dep_tz text not null default 'Asia/Taipei';
alter table flights add column arr_tz text not null default 'Asia/Tokyo';

-- 每個班機的每種必辦事項只會有一筆，重新產生時保留打勾狀態
alter table trip_tasks add constraint trip_tasks_flight_kind unique (flight_id, kind);

-- 存好班機後自動產生必辦事項：
--   去程：Visit Japan Web（起飛前 3 天）、去程預辦登機（起飛前 checkin_hours 小時）
--   回程：回程預辦登機（起飛前 checkin_hours 小時）、退稅海關確認（起飛前 3 小時）
create or replace function sync_flight_tasks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'outbound' then
    insert into trip_tasks (trip_id, flight_id, kind, title, url, due_at) values
      (new.trip_id, new.id, 'vjw', '填寫 Visit Japan Web（入境審查與海關申報）',
       'https://www.vjw.digital.go.jp/', new.dep_time - interval '3 days'),
      (new.trip_id, new.id, 'checkin_out', '去程線上預辦登機 ' || new.flight_no,
       new.checkin_url, new.dep_time - make_interval(hours => new.checkin_hours))
    on conflict (flight_id, kind) do update
      set title = excluded.title, url = excluded.url, due_at = excluded.due_at;
  else
    insert into trip_tasks (trip_id, flight_id, kind, title, url, due_at) values
      (new.trip_id, new.id, 'checkin_return', '回程線上預辦登機 ' || new.flight_no,
       new.checkin_url, new.dep_time - make_interval(hours => new.checkin_hours)),
      (new.trip_id, new.id, 'tax_refund', '退稅海關確認：託運行李前先到海關 KIOSK 掃護照',
       null, new.dep_time - interval '3 hours')
    on conflict (flight_id, kind) do update
      set title = excluded.title, url = excluded.url, due_at = excluded.due_at;
  end if;
  return new;
end $$;

create trigger flights_sync_tasks after insert or update on flights
  for each row execute function sync_flight_tasks();
