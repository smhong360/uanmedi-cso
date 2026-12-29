-- Phase 0: 권한·보안 보강, 반려 사진 미제출 복귀, 보령·딜러 요율 동기화, 파일 중복 해시 (여러 번 실행해도 안전)

-- 1. 통계 사진 중복 업로드 감지용 SHA-256 해시 칸
alter table stat_photos add column if not exists file_hash text;
create index if not exists stat_photos_hash_idx on stat_photos(rx_month, client_id, file_hash) where archived_at is null and file_hash is not null;

-- 2. 미제출처 함수 보정: '반려' 상태 사진만 있는 거래처는 다시 미제출처에 포함
create or replace function missing_stats(month date)
returns table (client_id uuid, client_name text, partner_id uuid, partner_name text,
               deadline date, overdue boolean, last_reminded_at timestamptz)
language sql stable security invoker as $$
  select c.id, c.name, p.id, p.name,
         ms.deadline,
         (ms.deadline is not null and current_date > ms.deadline) as overdue,
         (select max(r.sent_at) from reminders r
           where r.rx_month = month and r.partner_id = p.id and c.id = any(r.client_ids))
  from clients c
  join partners p on p.id = c.partner_id and p.archived_at is null
  left join month_settings ms on ms.rx_month = month
  where c.archived_at is null
    and not exists (select 1 from stat_photos sp
                    where sp.client_id = c.id and sp.rx_month = month
                      and sp.archived_at is null and sp.status <> '반려')
    and not exists (select 1 from client_month_status s
                    where s.client_id = c.id and s.rx_month = month and s.no_rx)
  order by p.name, c.name
$$;

-- 3. products.visible = false 딜러 비노출 RLS 적용
drop policy if exists "모두 읽기" on products;
create policy "모두 읽기" on products for select using (
  is_internal_reader() or visible
);

-- 4. rate_versions / company_files 메타데이터 노출 축소
drop policy if exists "모두 읽기" on rate_versions;
create policy "모두 읽기" on rate_versions for select using (
  is_internal_reader() or applied_at is not null
);

drop policy if exists "모두 읽기" on company_files;
create policy "모두 읽기" on company_files for select using (
  is_staff() or storage_path like 'public/%'
);

-- 5. stat_rows_internal: 열람자(viewer)도 보령 제출대상 여부(boryung_target)는 정상 판정 (보령 요율은 staff/admin만)
create or replace view stat_rows_internal with (security_invoker = true) as
  select r.*, c.name as client_name, c.partner_id, p.name as partner_name,
         rv.version as rate_version,
         pri.boryung_rate,
         (r.maker in ('보령', '보령바이오') and pr.insurance_code is not null) as boryung_target
  from stat_rows r
  join clients c on c.id = r.client_id
  left join partners p on p.id = c.partner_id
  left join rate_versions rv on rv.id = rate_version_for(r.rx_month)
  left join products pr
         on pr.rate_version_id = rv.id and pr.insurance_code = r.insurance_code
  left join product_rates_internal pri
         on pri.rate_version_id = rv.id and pri.insurance_code = r.insurance_code;

-- 6. 딜러용 정산 줄 뷰: 딜러에게는 rate_source('보령 요율' 등 내부 출처)를 숨김
create or replace view settlement_lines_safe with (security_invoker = true) as
  select id, settlement_id, stat_row_id, client_id, client_name, maker, insurance_code,
         product_name, unit_price, qty, stat_amount, rate,
         case when is_internal_reader() then rate_source else null end as rate_source,
         pay_amount, note, sort, created_at
  from settlement_lines;

grant select on settlement_lines_safe to authenticated, service_role;

-- 7. 담당업체 내부 전용 메모 분리 (partner_notes)
create table if not exists partner_notes (
  partner_id  uuid primary key references partners(id),
  memo        text,
  updated_at  timestamptz not null default now()
);

alter table partner_notes enable row level security;
drop policy if exists "내부 읽기" on partner_notes;
drop policy if exists "내부 추가" on partner_notes;
drop policy if exists "내부 수정" on partner_notes;
create policy "내부 읽기" on partner_notes for select using (is_internal_reader());
create policy "내부 추가" on partner_notes for insert with check (is_staff());
create policy "내부 수정" on partner_notes for update using (is_staff());

drop trigger if exists partner_notes_audit on partner_notes;
create trigger partner_notes_audit after insert or update or delete on partner_notes
  for each row execute function audit_trigger();

-- 기존 partners.memo 중 아직 partner_notes에 없는 내용을 안전하게 이관 (원본 partners.memo는 빈값으로 정리해 딜러 API 노출 차단)
insert into partner_notes (partner_id, memo, updated_at)
select id, memo, now() from partners
where memo is not null and trim(memo) <> ''
on conflict (partner_id) do nothing;

update partners set memo = null where memo is not null and exists (select 1 from partner_notes pn where pn.partner_id = partners.id);

grant select, insert, update on partner_notes to authenticated, service_role;

-- 8. 보령 요율 = 딜러 요율 일괄 동기화 RPC (관리자 전용)
create or replace function sync_dealer_rates_from_boryung(p_version_id uuid, p_only_empty boolean default false)
returns int
language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  if not is_admin() then raise exception '관리자만 요율을 동기화할 수 있습니다.'; end if;
  update products p
     set dealer_rate = pri.boryung_rate
    from product_rates_internal pri
   where pri.rate_version_id = p.rate_version_id
     and pri.insurance_code = p.insurance_code
     and p.rate_version_id = p_version_id
     and (not p_only_empty or p.dealer_rate is null);
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function sync_dealer_rates_from_boryung(uuid, boolean) to authenticated, service_role;
