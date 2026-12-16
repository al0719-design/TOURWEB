-- 0017：語音翻譯紀錄（只存文字：時間、地點、原文、譯文；錄音翻譯完即丟棄）
-- 在 Supabase 後台 SQL Editor 整份貼上執行即可（可重複執行）

create table if not exists voice_translations (
  id               uuid primary key default gen_random_uuid(),
  trip_id          uuid not null references trips(id) on delete cascade,
  user_id          uuid not null references profiles(id) on delete cascade default auth.uid(),
  at               timestamptz not null default now(),
  source_lang      text not null check (source_lang in ('zh', 'ja')),
  source_text      text not null,
  translated_text  text not null,
  romaji           text,
  note             text,
  lat              double precision,
  lng              double precision,
  place            text            -- 附近的行程或飯店名稱（網站自動帶入）
);
create index if not exists voice_translations_trip_user_at on voice_translations (trip_id, user_id, at desc);

alter table voice_translations enable row level security;
drop policy if exists "本人可看語音紀錄" on voice_translations;
drop policy if exists "本人可存語音紀錄" on voice_translations;
drop policy if exists "本人可刪語音紀錄" on voice_translations;
-- 和 AI 對話一樣只有自己看得到
create policy "本人可看語音紀錄" on voice_translations for select using (user_id = auth.uid() and is_member(trip_id));
create policy "本人可存語音紀錄" on voice_translations for insert
  with check (user_id = auth.uid() and is_member(trip_id)
              and exists (select 1 from trips where id = trip_id and status <> 'ended'));
create policy "本人可刪語音紀錄" on voice_translations for delete using (user_id = auth.uid());

grant select, insert, delete on voice_translations to authenticated;
