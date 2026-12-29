-- 0021 구조 개편 (2026-12-29)
--  1) 필터링 결과에 '문의중' 추가 (회신이 없으면 화면에서 '미확인')
--  2) 제품 삭제 표시(archived_at)
--  3) 정산 정책: 소액처 기준 + 신규처/신규 품목 프로모션 정책 표 (정책마다 품목·요율 방식·대상·기간·최소 실적)
--  4) 정산서 만들기에 정책 반영
-- 여러 번 돌려도 같은 결과가 되도록 작성.

-- 1) 필터링 결과 값
alter table filtering_replies drop constraint if exists filtering_replies_result_check;
alter table filtering_replies add constraint filtering_replies_result_check
  check (result in ('문의중','검토중','거래가능','거래가능(일부 품목 불가)','중복처-EDI 제출처 우선','불가'));

-- 2) 제품 삭제
alter table products add column if not exists archived_at timestamptz;

-- 3) 소액처 기준 (회사 설정)
alter table company add column if not exists small_client_min numeric not null default 100000;   -- 이 금액 미만이면 소액처(0원)
alter table company add column if not exists small_client_grace_months int not null default 3;   -- 신규처는 처음 N개월 소액처 제외 (사용자 2026-12-29: 3개월)

create table if not exists settle_policies (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  active         boolean not null default true,
  product_tag    text,                 -- products.policy 값 (요율표 '참고 사항': 프로모션 품목 / 신규 정책)
  product_codes  text[],               -- 또는 보험코드 목록
  target         text not null check (target in ('신규 거래처','신규 품목')),
  rate_kind      text not null check (rate_kind in ('고정','가산')),   -- 고정: 그 요율, 가산: 기본요율 + 값
  rate_value     numeric not null,
  new_from       date not null,        -- 신규 인정 시작월 (EDI 기준월)
  new_to         date not null,        -- 신규 인정 끝월
  benefit_until  date not null,        -- 우대 마지막 처방월
  min_clinic     numeric,              -- 신규 거래처: 정책 품목 합산 월 최소 (의원급)
  min_hospital   numeric,              -- 신규 거래처: 정책 품목 합산 월 최소 (병원급, 30베드 이상)
  min_amount     numeric,              -- 신규 품목: 거래처 처방금액 월 최소
  grace_months   int not null default 0,         -- 신규처는 처음 N개월 최소 실적 유예
  increment_only boolean not null default false, -- 기준 실적(필터링 기준금액)이 있으면 증가분에만
  apply_dealer   boolean not null default true,  -- 딜러 정산에도 같은 우대
  note           text,
  created_at     timestamptz not null default now(),
  archived_at    timestamptz
);

alter table settle_policies enable row level security;
drop policy if exists "내부 읽기" on settle_policies;
drop policy if exists "관리자 추가" on settle_policies;
drop policy if exists "관리자 수정" on settle_policies;
create policy "내부 읽기" on settle_policies for select using (is_internal_reader());
create policy "관리자 추가" on settle_policies for insert with check (is_admin());
create policy "관리자 수정" on settle_policies for update using (is_admin());
grant select, insert, update on settle_policies to authenticated;
drop trigger if exists settle_policies_audit on settle_policies;
create trigger settle_policies_audit after insert or update or delete on settle_policies
  for each row execute function audit_trigger();

-- 보령 2026 정책 두 가지 (한 번만 넣음)
do $$
begin
  if not exists (select 1 from data_migrations where name = '0021_settle_policies_2026') then
    insert into data_migrations(name) values ('0021_settle_policies_2026');
    insert into settle_policies(name, product_tag, target, rate_kind, rate_value, new_from, new_to, benefit_until,
                                min_clinic, min_hospital, increment_only, apply_dealer, note)
    values ('2026 신규 거래처 프로모션 (29개 품목군)', '프로모션 품목', '신규 거래처', '고정', 70,
            '2026-08-01', '2026-12-01', '2027-12-01', 300000, 1000000, true, true,
            '보령 신규 활성화 정책 가이드. 기준 실적이 있는 신규처는 증분실적에만 우대.');
    insert into settle_policies(name, product_tag, target, rate_kind, rate_value, new_from, new_to, benefit_until,
                                min_amount, grace_months, apply_dealer, note)
    values ('2026 신규 품목 추가 +10% (몬테원·엘오공·쎄브칸플러스)', '신규 정책', '신규 품목', '가산', 10,
            '2026-09-01', '2026-12-01', '2027-12-01', 100000, 3, true,
            '해당 품목 처방 무실적처. 제출처 처방금액 10만원 이상, 신규처 3개월 유예.');
  end if;
end $$;

-- 정산 줄 요율 출처에 정책 값 추가
alter table settlement_lines drop constraint if exists settlement_lines_rate_source_check;
alter table settlement_lines add constraint settlement_lines_rate_source_check
  check (rate_source in ('딜러 요율','보령 요율','직접 입력','없음','정책 요율','소액처'));

-- 병원급 여부: 30베드 이상 또는 병원 종류
create or replace function client_is_hospital(c clients) returns boolean
language sql immutable as $$
  select coalesce(c.bed_size in ('30~99병상','100~299병상','300병상 이상'), false)
      or c.kind in ('병원','종합병원','상급종합병원','요양병원','한방병원','치과병원','정신요양병원');
$$;

-- 4) 정산서에 정책 반영: build_settlement 가 줄을 만든 뒤 부른다
create or replace function apply_settle_policies(sid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  m date;
  small_min numeric;
  small_grace int;
  l record;
  p record;
  c clients;
  first_item date;
  base_r numeric;
  amt numeric;
  client_total numeric;
  base_amt numeric;
  share numeric;
  new_rate numeric;
begin
  select rx_month into m from settlements where id = sid;
  select coalesce(small_client_min, 100000), coalesce(small_client_grace_months, 0)
    into small_min, small_grace from company where id = 1;

  -- 정책 우대
  for l in
    select sl.*, pr.policy as product_policy, pri.boryung_rate
    from settlement_lines sl
    left join products pr on pr.rate_version_id = rate_version_for(m) and pr.insurance_code = sl.insurance_code
    left join product_rates_internal pri on pri.rate_version_id = rate_version_for(m) and pri.insurance_code = sl.insurance_code
    where sl.settlement_id = sid and sl.stat_row_id is not null
  loop
    select * into c from clients where id = l.client_id;
    for p in
      select * from settle_policies
      where active and archived_at is null
        and (product_tag = l.product_policy or l.insurance_code = any(coalesce(product_codes, '{}')))
        and m <= benefit_until
      order by created_at
    loop
      if p.target = '신규 거래처' then
        continue when c.rx_start_month is null or c.rx_start_month < p.new_from or c.rx_start_month > p.new_to
                   or m < c.rx_start_month;
        -- 정책 품목 합산 최소 실적
        select coalesce(sum(x.stat_amount), 0) into amt
        from settlement_lines x
        left join products px on px.rate_version_id = rate_version_for(m) and px.insurance_code = x.insurance_code
        where x.settlement_id = sid and x.client_id = l.client_id and x.stat_row_id is not null
          and (px.policy = p.product_tag or x.insurance_code = any(coalesce(p.product_codes, '{}')));
        continue when amt < coalesce(case when client_is_hospital(c) then p.min_hospital else p.min_clinic end, 0);
        share := 1;
        if p.increment_only then
          select coalesce(base_amount, 0) into base_amt from filtering_latest f
           where regexp_replace(f.biz_no, '[^0-9]', '', 'g') = regexp_replace(c.biz_no, '[^0-9]', '', 'g') limit 1;
          if coalesce(base_amt, 0) > 0 then
            share := greatest(amt - base_amt, 0) / nullif(amt, 0);
          end if;
        end if;
        base_r := coalesce(l.rate, 0);
        new_rate := case when p.rate_kind = '고정' then p.rate_value else base_r + p.rate_value end;
        if not p.apply_dealer then new_rate := base_r; end if;
        new_rate := base_r + (new_rate - base_r) * coalesce(share, 0);
      else  -- 신규 품목
        select min(r.rx_month) into first_item from stat_rows r
         where r.client_id = l.client_id and r.insurance_code = l.insurance_code and r.archived_at is null;
        continue when first_item is null or first_item < p.new_from or first_item > p.new_to;
        select coalesce(sum(x.stat_amount), 0) into client_total
        from settlement_lines x where x.settlement_id = sid and x.client_id = l.client_id and x.stat_row_id is not null;
        continue when client_total < coalesce(p.min_amount, 0)
                  and not (c.rx_start_month is not null and m < (c.rx_start_month + make_interval(months => p.grace_months))::date);
        base_r := coalesce(l.rate, 0);
        new_rate := case when p.rate_kind = '고정' then p.rate_value else base_r + p.rate_value end;
        if not p.apply_dealer then new_rate := base_r; end if;
      end if;
      if new_rate is distinct from l.rate then
        update settlement_lines set rate = round(new_rate, 2), rate_source = '정책 요율',
               note = trim(coalesce(nullif(note, ''), '') || case when coalesce(note, '') = '' then '' else ' / ' end || p.name)
         where id = l.id;
      end if;
      exit;  -- 한 줄에는 정책 하나만
    end loop;
  end loop;

  -- 소액처: 거래처별 그 달 제출 처방금액 합계가 기준 미만이면 0원
  update settlement_lines sl set rate = 0, rate_source = '소액처', note = '소액처'
  from (
    select x.client_id, sum(x.stat_amount) as tot
    from settlement_lines x where x.settlement_id = sid and x.stat_row_id is not null
    group by x.client_id
  ) t, clients cc
  where sl.settlement_id = sid and sl.stat_row_id is not null and sl.client_id = t.client_id
    and cc.id = t.client_id and t.tot < small_min
    and not (small_grace > 0 and cc.rx_start_month is not null
             and m < (cc.rx_start_month + make_interval(months => small_grace))::date);
end $$;

create or replace function build_settlement(p_month date, p_partner uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  sid uuid;
  st text;
  fallback boolean;
begin
  if not is_staff() then raise exception '권한이 없습니다'; end if;
  select coalesce(settle_fallback_boryung, true) into fallback from company where id = 1;
  select id, status into sid, st from settlements
   where rx_month = p_month and partner_id = p_partner and archived_at is null;
  if sid is null then
    insert into settlements(rx_month, partner_id, pay_due) values (p_month, p_partner, default_pay_due(p_month))
    returning id into sid;
  elsif st <> '작성중' then
    raise exception '이미 % 상태인 정산서입니다. 확정을 취소한 뒤 다시 만들어 주세요.', st;
  end if;

  delete from settlement_lines where settlement_id = sid and stat_row_id is not null;

  insert into settlement_lines(settlement_id, stat_row_id, client_id, client_name, maker, insurance_code, product_name,
                               unit_price, qty, stat_amount, rate, rate_source, sort)
  select sid, r.id, r.client_id, c.name, r.maker, r.insurance_code, coalesce(pr.name, r.product_name),
         r.unit_price, r.total_qty, r.stat_amount,
         case when pr.dealer_rate is not null then pr.dealer_rate
              when fallback then pri.boryung_rate end,
         case when pr.dealer_rate is not null then '딜러 요율'
              when fallback and pri.boryung_rate is not null then '보령 요율'
              else '없음' end,
         row_number() over (order by c.name, coalesce(pr.name, r.product_name))
  from stat_rows r
  join clients c on c.id = r.client_id
  left join products pr on pr.rate_version_id = rate_version_for(r.rx_month) and pr.insurance_code = r.insurance_code
  left join product_rates_internal pri on pri.rate_version_id = rate_version_for(r.rx_month) and pri.insurance_code = r.insurance_code
  where r.rx_month = p_month and c.partner_id = p_partner
    and r.archived_at is null and r.include
    and exists (select 1 from boryung_submission_rows sr
                join boryung_submissions s on s.id = sr.submission_id and s.archived_at is null
                where sr.stat_row_id = r.id);
  perform apply_settle_policies(sid);
  perform settlement_refresh_totals(sid);
  return sid;
end $$;

grant execute on function build_settlement(date, uuid) to authenticated;
