-- 3단계: 06 정산 + 딜러 정산서 확인 · 세금계산서
-- 흐름: 작성중 → 확정 → 딜러 확인 → 계산서 발행 → 수취 확인 → 지급 완료
-- 정산서 1건 = 처방월 × 담당업체. 줄은 보령에 실제 제출한 통계 줄에서 만든다.

-- 딜러 요율이 비었을 때 보령 요율로 대신할지 (true = 지금 시트와 같은 방식)
alter table company add column if not exists settle_fallback_boryung boolean not null default true;
-- 기본 지급예정일: 처방월 + N개월의 D일 (9월 처방 → 11/20)
alter table company add column if not exists pay_month_offset int not null default 2;
alter table company add column if not exists pay_day int not null default 20;

create table settlements (
  id                 uuid primary key default gen_random_uuid(),
  rx_month           date not null check (extract(day from rx_month) = 1),
  partner_id         uuid not null references partners(id),
  status             text not null default '작성중'
                       check (status in ('작성중','확정','딜러 확인','계산서 발행','수취 확인','지급 완료')),
  pay_due            date,                    -- 지급예정일
  stat_total         numeric not null default 0,
  pay_total          numeric not null default 0,   -- 지급수수료 = 계산서 발행금액
  note               text,                    -- 정산서에 보이는 비고
  confirmed_at       timestamptz,
  confirmed_by       uuid references profiles(id),
  dealer_checked_at  timestamptz,
  dealer_checked_by  uuid references profiles(id),
  dealer_comment     text,                    -- 딜러 문의/의견
  invoice_issued_on  date,                    -- 세금계산서 발행일자
  invoice_approval_no text,                   -- 승인번호
  invoice_amount     numeric,
  invoice_entered_at timestamptz,
  invoice_entered_by uuid references profiles(id),
  received_at        timestamptz,             -- 계산서 수취 확인
  received_by        uuid references profiles(id),
  paid_on            date,
  paid_by            uuid references profiles(id),
  created_by         uuid references profiles(id) default auth.uid(),
  created_at         timestamptz not null default now(),
  archived_at        timestamptz
);
create unique index settlements_one_per_month on settlements(rx_month, partner_id) where archived_at is null;

create table settlement_notes (     -- 내부 메모: 딜러에게 안 보이게 별도 표
  settlement_id uuid primary key references settlements(id),
  memo          text,
  updated_at    timestamptz not null default now()
);

create table settlement_lines (
  id              uuid primary key default gen_random_uuid(),
  settlement_id   uuid not null references settlements(id),
  stat_row_id     uuid references stat_rows(id),     -- 조정 줄은 비어 있음
  client_id       uuid references clients(id),
  client_name     text,
  maker           text,
  insurance_code  text,
  product_name    text,
  unit_price      numeric,
  qty             numeric,
  stat_amount     numeric not null default 0,
  rate            numeric,                          -- 정산 수수료율(%)
  rate_source     text check (rate_source in ('딜러 요율','보령 요율','직접 입력','없음')),
  pay_amount      numeric not null default 0,
  note            text,
  sort            int not null default 0,
  created_at      timestamptz not null default now()
);
create index on settlement_lines(settlement_id);

-- 줄 금액 자동: 수수료율이 있으면 ROUND(통계 × 율 / 100). 조정 줄(stat_row 없음)은 입력값 그대로.
create or replace function settlement_line_calc() returns trigger
language plpgsql as $$
begin
  if new.stat_row_id is not null or new.rate is not null then
    new.pay_amount := round(coalesce(new.stat_amount, 0) * coalesce(new.rate, 0) / 100);
  end if;
  return new;
end $$;
create trigger settlement_lines_calc before insert or update on settlement_lines
  for each row execute function settlement_line_calc();

-- 합계 다시 계산
create or replace function settlement_refresh_totals(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update settlements s set
    stat_total = coalesce((select sum(stat_amount) from settlement_lines where settlement_id = p_id), 0),
    pay_total  = coalesce((select sum(pay_amount)  from settlement_lines where settlement_id = p_id), 0)
  where s.id = p_id;
$$;
create or replace function settlement_lines_totals() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform settlement_refresh_totals(coalesce(new.settlement_id, old.settlement_id));
  return null;
end $$;
create trigger settlement_lines_totals after insert or update or delete on settlement_lines
  for each row execute function settlement_lines_totals();

-- 작성중이 아니면 줄 수정 금지
create or replace function settlement_lines_lock() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  select status into st from settlements where id = coalesce(new.settlement_id, old.settlement_id);
  if st is distinct from '작성중' then
    raise exception '확정된 정산서는 수정할 수 없습니다 (상태: %). 관리자가 확정을 취소해야 합니다.', st;
  end if;
  return coalesce(new, old);
end $$;
create trigger settlement_lines_lock before insert or update or delete on settlement_lines
  for each row execute function settlement_lines_lock();

-- 기본 지급예정일
create or replace function default_pay_due(p_month date) returns date
language sql stable as $$
  select (p_month + make_interval(months => c.pay_month_offset))::date + (c.pay_day - 1)
  from company c where c.id = 1
$$;

-- 정산서 만들기 / 다시 만들기 (작성중일 때만). 보령에 제출한 통계 줄 기준.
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

  -- 통계에서 만든 줄만 새로 만든다 (조정 줄은 그대로 둔다)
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
  perform settlement_refresh_totals(sid);
  return sid;
end $$;

-- 상태 바꾸기. 누가 무엇을 할 수 있는지 여기서 정한다.
create or replace function settlement_action(
  p_id uuid, p_action text,
  p_date date default null, p_text text default null, p_amount numeric default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  s settlements;
  mine boolean;
begin
  select * into s from settlements where id = p_id and archived_at is null;
  if s.id is null then raise exception '정산서를 찾을 수 없습니다'; end if;
  mine := s.partner_id in (select my_partner_ids());

  if p_action = '확정' then
    if not is_staff() then raise exception '권한이 없습니다'; end if;
    if s.status <> '작성중' then raise exception '작성중인 정산서만 확정할 수 있습니다'; end if;
    if exists (select 1 from settlement_lines where settlement_id = p_id and rate_source = '없음' and stat_row_id is not null) then
      raise exception '수수료율이 없는 줄이 있습니다. 요율을 넣은 뒤 확정해 주세요.';
    end if;
    update settlements set status = '확정', confirmed_at = now(), confirmed_by = auth.uid() where id = p_id;

  elsif p_action = '확정 취소' then
    if not is_admin() then raise exception '관리자만 확정을 취소할 수 있습니다'; end if;
    if s.status not in ('확정','딜러 확인') then raise exception '계산서 발행 전까지만 취소할 수 있습니다'; end if;
    if coalesce(trim(p_text), '') = '' then raise exception '취소 이유를 적어 주세요'; end if;
    update settlements set status = '작성중', confirmed_at = null, confirmed_by = null,
           dealer_checked_at = null, dealer_checked_by = null,
           note = trim(coalesce(note, '') || ' [확정 취소: ' || p_text || ']')
     where id = p_id;

  elsif p_action = '딜러 확인' then
    if not (mine or is_staff()) then raise exception '권한이 없습니다'; end if;
    if s.status <> '확정' then raise exception '확정된 정산서만 확인할 수 있습니다'; end if;
    update settlements set status = '딜러 확인', dealer_checked_at = now(), dealer_checked_by = auth.uid(),
           dealer_comment = coalesce(p_text, dealer_comment) where id = p_id;

  elsif p_action = '의견' then          -- 딜러 문의 남기기 (상태는 그대로)
    if not (mine or is_staff()) then raise exception '권한이 없습니다'; end if;
    update settlements set dealer_comment = p_text where id = p_id;

  elsif p_action = '계산서 발행' then
    if not (mine or is_staff()) then raise exception '권한이 없습니다'; end if;
    if s.status not in ('딜러 확인','계산서 발행') then raise exception '정산서를 먼저 확인해 주세요'; end if;
    if p_date is null then raise exception '세금계산서 발행일자를 넣어 주세요'; end if;
    update settlements set status = '계산서 발행', invoice_issued_on = p_date, invoice_approval_no = p_text,
           invoice_amount = coalesce(p_amount, s.pay_total),
           invoice_entered_at = now(), invoice_entered_by = auth.uid() where id = p_id;

  elsif p_action = '수취 확인' then
    if not is_staff() then raise exception '권한이 없습니다'; end if;
    if s.status <> '계산서 발행' then raise exception '계산서 발행 후에 수취 확인할 수 있습니다'; end if;
    update settlements set status = '수취 확인', received_at = now(), received_by = auth.uid() where id = p_id;

  elsif p_action = '지급' then
    if not is_staff() then raise exception '권한이 없습니다'; end if;
    if s.status <> '수취 확인' then raise exception '계산서 수취 확인 후에 지급 처리할 수 있습니다'; end if;
    update settlements set status = '지급 완료', paid_on = coalesce(p_date, current_date), paid_by = auth.uid() where id = p_id;

  elsif p_action = '지급예정일' then
    if not is_staff() then raise exception '권한이 없습니다'; end if;
    update settlements set pay_due = p_date where id = p_id;

  else
    raise exception '알 수 없는 동작: %', p_action;
  end if;
end $$;

-- ───────────────────────── 권한 ─────────────────────────
alter table settlements       enable row level security;
alter table settlement_notes  enable row level security;
alter table settlement_lines  enable row level security;

-- 딜러: 자기 업체, 확정 이후만
create policy "읽기" on settlements for select using (
  is_internal_reader() or (partner_id in (select my_partner_ids()) and status <> '작성중')
);
create policy "내부 수정" on settlements for update using (is_staff());
create policy "내부 읽기" on settlement_notes for select using (is_internal_reader());
create policy "내부 추가" on settlement_notes for insert with check (is_staff());
create policy "내부 수정" on settlement_notes for update using (is_staff());
create policy "읽기" on settlement_lines for select using (
  is_internal_reader() or settlement_id in (
    select id from settlements where partner_id in (select my_partner_ids()) and status <> '작성중')
);
create policy "내부 추가" on settlement_lines for insert with check (is_staff());
create policy "내부 수정" on settlement_lines for update using (is_staff());

do $$
declare t text;
begin
  foreach t in array array['settlements','settlement_notes','settlement_lines']
  loop
    execute format('create trigger %I_audit after insert or update or delete on %I
                    for each row execute function audit_trigger()', t, t);
  end loop;
end $$;

grant select, insert, update on settlements, settlement_notes, settlement_lines to authenticated;
grant execute on function build_settlement(date, uuid) to authenticated;
grant execute on function settlement_action(uuid, text, date, text, numeric) to authenticated;
grant execute on function default_pay_due(date) to authenticated;
