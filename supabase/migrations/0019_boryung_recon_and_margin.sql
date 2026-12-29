-- 영역 A: 보령 정산 대사(boryung_settlements, boryung_settlement_lines) 및 마진·손익 요약

create table if not exists boryung_settlements (
  id                uuid primary key default gen_random_uuid(),
  rx_month          date not null unique check (extract(day from rx_month) = 1),
  status            text not null default '대기'
                      check (status in ('대기','보령명세 대사중','대사 완료','보령 계산서 발행','보령 입금 완료')),
  boryung_pay_due   date,
  invoice_issued_on date,
  paid_on           date,
  paid_amount       numeric,
  file_id           uuid references boryung_files(id),
  note              text,
  created_by        uuid references profiles(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists boryung_settlement_lines (
  id                     uuid primary key default gen_random_uuid(),
  boryung_settlement_id  uuid not null references boryung_settlements(id),
  rx_month               date not null check (extract(day from rx_month) = 1),
  stat_row_id            uuid references stat_rows(id),
  client_id              uuid references clients(id),
  partner_id             uuid references partners(id),
  biz_no                 text,
  client_name            text,
  insurance_code         text,
  product_name           text,
  submitted_amount       numeric not null default 0,
  recognized_amount      numeric not null default 0,
  boryung_rate           numeric,
  boryung_fee            numeric generated always as (round(recognized_amount * coalesce(boryung_rate, 0) / 100)) stored,
  diff_type              text not null default '일치'
                           check (diff_type in ('일치','보령반려','수량차이','단가차이','요율차이','미제출인정')),
  reason                 text,
  adjusted               boolean not null default false,
  created_by             uuid references profiles(id) default auth.uid(),
  created_at             timestamptz not null default now(),
  archived_at            timestamptz
);
create index if not exists boryung_settlement_lines_month_idx on boryung_settlement_lines(rx_month) where archived_at is null;

alter table boryung_settlements enable row level security;
alter table boryung_settlement_lines enable row level security;

drop policy if exists "내부 읽기" on boryung_settlements;
drop policy if exists "내부 추가" on boryung_settlements;
drop policy if exists "내부 수정" on boryung_settlements;
create policy "내부 읽기" on boryung_settlements for select using (is_internal_reader());
create policy "내부 추가" on boryung_settlements for insert with check (is_staff());
create policy "내부 수정" on boryung_settlements for update using (is_staff());

drop policy if exists "내부 읽기" on boryung_settlement_lines;
drop policy if exists "내부 추가" on boryung_settlement_lines;
drop policy if exists "내부 수정" on boryung_settlement_lines;
create policy "내부 읽기" on boryung_settlement_lines for select using (is_internal_reader());
create policy "내부 추가" on boryung_settlement_lines for insert with check (is_staff());
create policy "내부 수정" on boryung_settlement_lines for update using (is_staff());

drop trigger if exists boryung_settlements_audit on boryung_settlements;
create trigger boryung_settlements_audit after insert or update or delete on boryung_settlements
  for each row execute function audit_trigger();

drop trigger if exists boryung_settlement_lines_audit on boryung_settlement_lines;
create trigger boryung_settlement_lines_audit after insert or update or delete on boryung_settlement_lines
  for each row execute function audit_trigger();

-- 제출된 통계 줄로 그 달 보령 대사 표 초안을 생성/보충하는 RPC (내부 직원 전용)
create or replace function init_boryung_recon(p_month date)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  bsid uuid;
begin
  if not is_staff() then raise exception '권한이 없습니다.'; end if;
  insert into boryung_settlements(rx_month, status, boryung_pay_due)
  values (p_month, '보령명세 대사중', (p_month + interval '2 months')::date + 14)
  on conflict (rx_month) do update set updated_at = now()
  returning id into bsid;

  insert into boryung_settlement_lines(
    boryung_settlement_id, rx_month, stat_row_id, client_id, partner_id,
    biz_no, client_name, insurance_code, product_name,
    submitted_amount, recognized_amount, boryung_rate, diff_type
  )
  select bsid, p_month, r.id, c.id, c.partner_id,
         c.biz_no, c.name, r.insurance_code, coalesce(pr.name, r.product_name),
         r.stat_amount, r.stat_amount, pri.boryung_rate, '일치'
  from stat_rows r
  join clients c on c.id = r.client_id
  left join products pr on pr.rate_version_id = rate_version_for(r.rx_month) and pr.insurance_code = r.insurance_code
  left join product_rates_internal pri on pri.rate_version_id = rate_version_for(r.rx_month) and pri.insurance_code = r.insurance_code
  where r.rx_month = p_month
    and r.archived_at is null
    and r.include
    and exists (
      select 1 from boryung_submission_rows sr
      join boryung_submissions s on s.id = sr.submission_id and s.archived_at is null
      where sr.stat_row_id = r.id
    )
    and not exists (
      select 1 from boryung_settlement_lines bl
      where bl.boryung_settlement_id = bsid and bl.stat_row_id = r.id and bl.archived_at is null
    );

  return bsid;
end $$;

grant select, insert, update on boryung_settlements, boryung_settlement_lines to authenticated, service_role;
grant execute on function init_boryung_recon(date) to authenticated, service_role;
