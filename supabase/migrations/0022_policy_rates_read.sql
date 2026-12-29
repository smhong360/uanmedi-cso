-- 0022 (2026-12-29) 사용자: "딜러에게 모두 오픈해도 돼", "보령에서 받은 요율 그대로 정산해줄 예정"
--  1) 프로모션 조건(settle_policies)을 딜러도 읽기
--  2) 보령 요율(product_rates_internal)을 딜러도 읽기 — 딜러 정산 = 보령 요율
drop policy if exists "내부 읽기" on settle_policies;
drop policy if exists "읽기" on settle_policies;
create policy "읽기" on settle_policies for select using (
  is_internal_reader() or (auth.uid() is not null and active and archived_at is null)
);

drop policy if exists "내부만 읽기" on product_rates_internal;
drop policy if exists "읽기" on product_rates_internal;
create policy "읽기" on product_rates_internal for select using (auth.uid() is not null);
