-- 0024 (2026-12-29) 맥스노펜정: 새 품절 안내에 없어 정상. 이전 안내 메모 "30T 재고 있음" 삭제 (한 번만)
do $$
begin
  if exists (select 1 from data_migrations where name = '0024_maxnofen_note') then return; end if;
  insert into data_migrations(name) values ('0024_maxnofen_note');
  update products set dealer_note = null
  where insurance_code = '641904560' and dealer_note = '30T 재고 있음'
    and rate_version_id = (select id from rate_versions where applied_at is not null order by effective_from desc limit 1);
end $$;
