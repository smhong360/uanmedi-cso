-- 0023 (2026-12-29) 사용자: "품절제품, 생산중단 등 업데이트 해줘" — 보령 품절·입고 일정 안내 (2026-12-29)
-- 최신 요율표 판의 재고/입고만 바꿈. 한 번만 실행 (이후 사이트에서 고친 값은 덮어쓰지 않음)
do $$
declare v uuid;
begin
  if exists (select 1 from data_migrations where name = '0023_stock_2026_12_29') then return; end if;
  insert into data_migrations(name) values ('0023_stock_2026_12_29');
  select id into v from rate_versions where applied_at is not null order by effective_from desc limit 1;
  if v is null then return; end if;
  update products set stock = case insurance_code
      when '641906730' then '품절 / 2027년 1월 중 입고 예정'
      when '641906390' then '품절 / 2027년 1월 15일 입고 예정'
      when '641904221' then '품절 / 2027년 1월 15일 입고 예정'
      when '641907610' then '규격품절 (100T) / 2027년 5월 중 입고 예정, 30T 재고 있음'
      when '641904630' then '생산중단 / 2027년 4월 통계까지 정산 가능'
      when '670501511' then '정상'
    end
  where rate_version_id = v
    and insurance_code in ('641906730','641906390','641904221','641907610','641904630','670501511');
end $$;
