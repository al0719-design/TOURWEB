-- 飯店：電話、入住／退房時間、備註
alter table lodgings add column if not exists phone text;
alter table lodgings add column if not exists check_in_time time;
alter table lodgings add column if not exists check_out_time time;
alter table lodgings add column if not exists note text;
