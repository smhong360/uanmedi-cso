-- (보령)유안메디 CSO: 처음 한 번만 실행 (표 만들기 + 지금 시트 자료 옮기기)
-- (보령)유안메디 CSO — 1단계: 기준정보, 제품·요율표, 통계, 마감·미제출, 변경 기록
-- 원칙
--  * 삭제 없음: authenticated 역할에는 DELETE 정책이 없다. 대신 archived_at(보관 처리).
--  * 보령 수수료율은 product_rates_internal 에만 있고 관리자·사무직원만 읽는다.
--  * 딜러는 자기에게 연결된 담당업체(partner)의 데이터만 읽는다.
--  * 모든 변경은 audit_log 에 남는다.

create extension if not exists pgcrypto;

-- ───────────────────────── 역할과 사용자 ─────────────────────────
create type app_role as enum ('admin', 'staff', 'dealer', 'viewer');

create table profiles (
  id          uuid primary key references auth.users(id),
  email       text not null unique,
  name        text not null default '',
  role        app_role not null default 'dealer',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
comment on table profiles is '로그인 사용자. 관리자가 초대하고 역할을 정한다.';

-- ───────────────────────── 회사정보 ─────────────────────────
create table company (
  id             int primary key default 1 check (id = 1),
  name           text not null,
  biz_no         text not null,
  ceo            text,
  address        text,
  biz_type       text,          -- 업태
  biz_item       text,          -- 종목
  invoice_item   text,          -- 계산서 품목 (예: 마케팅용역수수료)
  invoice_email  text,          -- 세금계산서 받는 메일
  bank           text,
  account_no     text,
  updated_at     timestamptz not null default now()
);

create table company_files (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('사업자등록증', '통장사본', '기타')),
  storage_path text not null,           -- bucket company-files
  file_name    text not null,
  is_current   boolean not null default true,
  uploaded_by  uuid references profiles(id) default auth.uid(),
  uploaded_at  timestamptz not null default now()
);
comment on table company_files is '사업자등록증 등. 새로 올려도 이전 파일은 is_current=false 로 남는다.';

-- ───────────────────────── 담당업체(딜러 업체) ─────────────────────────
create table partners (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique,          -- R001
  name            text not null unique,          -- 업체명 (식별 기준)
  contact_name    text,                          -- 담당자명
  ceo             text,                          -- 대표자
  biz_no          text,
  phone           text,
  email           text,
  bank            text,
  account_no      text,
  doc_sales_report   boolean not null default false,  -- 판촉영업자신고증
  doc_biz_reg        boolean not null default false,  -- 사업자등록증
  doc_bankbook       boolean not null default false,  -- 통장사본
  doc_resubcontract  boolean not null default false,  -- 재위탁통보서
  doc_contract       boolean not null default false,  -- 위수탁계약서
  cso24_submitted_on date,
  contract_status    text,
  edu_new_on         date,                       -- 신규교육 이수일
  edu_refresh_on     date,                       -- 최근 보수교육 이수일
  memo            text,
  archived_at     timestamptz,
  created_at      timestamptz not null default now()
);

create table profile_partners (
  profile_id  uuid not null references profiles(id),
  partner_id  uuid not null references partners(id),
  primary key (profile_id, partner_id)
);
comment on table profile_partners is '딜러 계정 1개에 업체 여러 개를 연결할 수 있다 (예: 디어프로 + 케이에이치파트너스).';

-- ───────────────────────── 거래처 ─────────────────────────
create table clients (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique,           -- C001
  kind               text not null check (kind in ('의원', '병원', '기타')),
  name               text not null,
  ceo                text,
  biz_no             text not null unique,
  address            text,
  department         text,
  expected_items     text,
  expected_amount    bigint,
  partner_id         uuid references partners(id),
  boryung_code_on    date,
  boryung_own_code   text,                           -- 보령 자체코드
  archived_at        timestamptz,
  created_at         timestamptz not null default now()
);
create index on clients(partner_id);

-- 거래처 내부 메모: 딜러에게 안 보이도록 별도 표
create table client_notes (
  client_id   uuid primary key references clients(id),
  memo        text,
  updated_at  timestamptz not null default now()
);

-- ───────────────────────── 요율표 판과 제품 ─────────────────────────
create table rate_versions (
  id            uuid primary key default gen_random_uuid(),
  version       text not null unique,       -- v2026.12.01
  effective_from date not null,             -- 이 처방월부터 적용
  received_on   date,
  storage_path  text,                       -- 원본 엑셀 (company-files/rates/...)
  applied_at    timestamptz,                -- 관리자가 '적용' 누른 시각
  applied_by    uuid references profiles(id),
  note          text,
  created_at    timestamptz not null default now()
);

create table products (
  id              uuid primary key default gen_random_uuid(),
  rate_version_id uuid not null references rate_versions(id),
  insurance_code  text not null,
  visible         boolean not null default true,
  section         text,
  maker           text,
  class1 text, class2 text, class3 text,
  name            text not null,
  ingredient      text,
  pay_type        text,         -- 급여/전문
  form            text,
  pack            text,
  base_price      numeric,
  period          text,
  policy          text,
  stock           text,         -- 재고/입고
  dealer_note     text,
  dealer_rate     numeric,      -- 딜러 요율(%) — 딜러에게 항상 노출
  unique (rate_version_id, insurance_code)
);

create table product_rates_internal (
  rate_version_id uuid not null references rate_versions(id),
  insurance_code  text not null,
  boryung_rate    numeric not null,   -- 보령 → 유안메디 수수료(%). 내부 전용
  primary key (rate_version_id, insurance_code)
);
comment on table product_rates_internal is '보령 수수료율. 관리자·사무직원만 읽는다. 딜러 화면/파일에는 절대 포함하지 않는다.';

-- 처방월에 적용되는 요율표 판: effective_from <= 처방월 중 가장 최근, 적용된 판만
create or replace function rate_version_for(month date)
returns uuid language sql stable as $$
  select id from rate_versions
  where applied_at is not null and effective_from <= month
  order by effective_from desc, applied_at desc
  limit 1
$$;

-- ───────────────────────── 월 설정(마감·잠금) ─────────────────────────
create table month_settings (
  rx_month      date primary key check (extract(day from rx_month) = 1),  -- 처방월 (매월 1일로 저장)
  deadline      date not null,          -- 통계 제출 마감일 (기본 다음 달 7일)
  stats_locked  boolean not null default false,
  locked_at     timestamptz,
  locked_by     uuid references profiles(id),
  unlock_reason text
);

-- ───────────────────────── 통계 사진 ─────────────────────────
create table stat_photos (
  id            uuid primary key default gen_random_uuid(),
  rx_month      date not null check (extract(day from rx_month) = 1),
  client_id     uuid not null references clients(id),
  partner_id    uuid references partners(id),   -- 올릴 때의 담당업체 (거래처에서 자동)
  storage_path  text not null,                  -- bucket stat-photos/{partner_id}/{yyyy-mm}/...
  file_name     text not null,
  received_via  text not null check (received_via in ('딜러 직접', '카톡', '메일', '기타')),
  uploaded_by   uuid not null references profiles(id) default auth.uid(),
  uploaded_at   timestamptz not null default now(),
  status        text not null default '대기' check (status in ('대기', '입력중', '완료', '반려')),
  note          text,
  archived_at   timestamptz
);
create index on stat_photos(rx_month, client_id);

-- ───────────────────────── 통계 행 ─────────────────────────
create table stat_rows (
  id              uuid primary key default gen_random_uuid(),
  rx_month        date not null check (extract(day from rx_month) = 1),
  client_id       uuid not null references clients(id),
  photo_id        uuid references stat_photos(id),
  maker           text not null,            -- 제약사
  insurance_code  text,
  product_name    text not null,
  total_qty       numeric not null,         -- 총투여량
  days            numeric,
  unit_price      numeric not null,
  amount_image    numeric,                  -- 이미지에 적힌 총금액
  pay_type        text,                     -- 급여구분
  include         boolean not null default true,   -- 정산포함
  stat_amount     numeric generated always as (round(total_qty * unit_price)) stored,
  check_ok        boolean generated always as (amount_image is null or round(total_qty * unit_price) = amount_image) stored,
  created_by      uuid references profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  archived_at     timestamptz
);
create index on stat_rows(rx_month, client_id);

-- 거래처의 그 달 상태: '이번 달 없음' 표시 (미제출 목록에서 빠짐)
create table client_month_status (
  client_id   uuid not null references clients(id),
  rx_month    date not null check (extract(day from rx_month) = 1),
  no_rx       boolean not null default true,
  note        text,
  set_by      uuid references profiles(id) default auth.uid(),
  set_at      timestamptz not null default now(),
  primary key (client_id, rx_month)
);

-- 미제출 안내 기록
create table reminders (
  id          uuid primary key default gen_random_uuid(),
  rx_month    date not null,
  partner_id  uuid not null references partners(id),
  method      text not null check (method in ('화면', '이메일', '카톡', '전화', '기타')),
  client_ids  uuid[] not null default '{}',
  sent_by     uuid references profiles(id) default auth.uid(),   -- null = 자동
  sent_at     timestamptz not null default now(),
  note        text
);

-- ───────────────────────── 변경 기록 ─────────────────────────
create table audit_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  actor       uuid default auth.uid(),
  table_name  text not null,
  row_id      text,
  action      text not null,        -- INSERT / UPDATE / DELETE
  old_data    jsonb,
  new_data    jsonb
);
create index on audit_log(table_name, row_id);

create or replace function audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rid text;
begin
  rid := coalesce(
    (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id',
    null);
  insert into audit_log(table_name, row_id, action, old_data, new_data)
  values (tg_table_name, rid, tg_op,
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','company','company_files','partners','profile_partners','clients','client_notes',
    'rate_versions','products','product_rates_internal','month_settings','stat_photos','stat_rows',
    'client_month_status','reminders']
  loop
    execute format('create trigger %I_audit after insert or update or delete on %I
                    for each row execute function audit_trigger()', t, t);
  end loop;
end $$;

-- ───────────────────────── 권한 도우미 ─────────────────────────
create or replace function my_role() returns app_role
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and active
$$;

create or replace function is_admin() returns boolean
language sql stable as $$ select coalesce(my_role() = 'admin', false) $$;

create or replace function is_staff() returns boolean   -- 관리자 또는 사무직원
language sql stable as $$ select coalesce(my_role() in ('admin','staff'), false) $$;

create or replace function is_internal_reader() returns boolean   -- + 열람자
language sql stable as $$ select coalesce(my_role() in ('admin','staff','viewer'), false) $$;

create or replace function my_partner_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select pp.partner_id from profile_partners pp
  join profiles p on p.id = pp.profile_id
  where pp.profile_id = auth.uid() and p.active
$$;

-- 확정된 달은 통계 수정 금지
create or replace function block_locked_month() returns trigger
language plpgsql as $$
declare m date;
begin
  m := coalesce(new.rx_month, old.rx_month);
  if exists (select 1 from month_settings where rx_month = m and stats_locked) then
    raise exception '% 처방월은 확정되어 수정할 수 없습니다. 관리자가 확정을 해제해야 합니다.', to_char(m, 'YYYY-MM');
  end if;
  return coalesce(new, old);
end $$;
create trigger stat_rows_lock before insert or update on stat_rows
  for each row execute function block_locked_month();

-- 사진의 담당업체는 거래처에서 자동으로
create or replace function fill_photo_partner() returns trigger
language plpgsql as $$
begin
  if new.partner_id is null then
    select partner_id into new.partner_id from clients where id = new.client_id;
  end if;
  return new;
end $$;
create trigger stat_photos_partner before insert on stat_photos
  for each row execute function fill_photo_partner();

-- ───────────────────────── RLS ─────────────────────────
alter table profiles               enable row level security;
alter table company                enable row level security;
alter table company_files          enable row level security;
alter table partners               enable row level security;
alter table profile_partners       enable row level security;
alter table clients                enable row level security;
alter table client_notes           enable row level security;
alter table rate_versions          enable row level security;
alter table products               enable row level security;
alter table product_rates_internal enable row level security;
alter table month_settings         enable row level security;
alter table stat_photos            enable row level security;
alter table stat_rows              enable row level security;
alter table client_month_status    enable row level security;
alter table reminders              enable row level security;
alter table audit_log              enable row level security;

-- DELETE 정책은 어디에도 만들지 않는다 → 삭제 불가.

-- profiles
create policy "본인 또는 내부" on profiles for select using (id = auth.uid() or is_internal_reader());
create policy "관리자 관리" on profiles for insert with check (is_admin());
create policy "관리자 수정" on profiles for update using (is_admin());

-- company / company_files: 로그인한 모두 읽기 (딜러가 계산서 발행용으로 봄)
create policy "모두 읽기" on company for select using (auth.uid() is not null);
create policy "관리자 수정" on company for update using (is_admin());
create policy "관리자 추가" on company for insert with check (is_admin());
create policy "모두 읽기" on company_files for select using (auth.uid() is not null);
create policy "관리자 추가" on company_files for insert with check (is_admin());
create policy "관리자 수정" on company_files for update using (is_admin());

-- partners
create policy "내부 읽기" on partners for select using (is_internal_reader() or id in (select my_partner_ids()));
create policy "내부 추가" on partners for insert with check (is_staff());
create policy "내부 수정" on partners for update using (is_staff());

-- profile_partners
create policy "본인 또는 내부" on profile_partners for select using (profile_id = auth.uid() or is_internal_reader());
create policy "관리자 추가" on profile_partners for insert with check (is_admin());
create policy "관리자 수정" on profile_partners for update using (is_admin());

-- client_notes: 내부만
create policy "내부 읽기" on client_notes for select using (is_internal_reader());
create policy "내부 추가" on client_notes for insert with check (is_staff());
create policy "내부 수정" on client_notes for update using (is_staff());

-- clients: 딜러는 자기 업체 거래처만
create policy "읽기" on clients for select using (is_internal_reader() or partner_id in (select my_partner_ids()));
create policy "내부 추가" on clients for insert with check (is_staff());
create policy "내부 수정" on clients for update using (is_staff());

-- 요율표 판 / 제품: 모두 읽기, 관리자 쓰기
create policy "모두 읽기" on rate_versions for select using (auth.uid() is not null);
create policy "관리자 추가" on rate_versions for insert with check (is_admin());
create policy "관리자 수정" on rate_versions for update using (is_admin());
create policy "모두 읽기" on products for select using (auth.uid() is not null);
create policy "관리자 추가" on products for insert with check (is_admin());
create policy "관리자 수정" on products for update using (is_admin());

-- 보령 요율: 관리자·사무직원만
create policy "내부만 읽기" on product_rates_internal for select using (is_staff());
create policy "관리자 추가" on product_rates_internal for insert with check (is_admin());
create policy "관리자 수정" on product_rates_internal for update using (is_admin());

-- 월 설정
create policy "모두 읽기" on month_settings for select using (auth.uid() is not null);
create policy "관리자 추가" on month_settings for insert with check (is_admin());
create policy "관리자 수정" on month_settings for update using (is_admin());

-- 통계 사진: 내부는 전부, 딜러는 자기 업체 것 읽기 + 자기 거래처에 직접 올리기
create policy "읽기" on stat_photos for select
  using (is_internal_reader() or partner_id in (select my_partner_ids()));
create policy "내부 올리기" on stat_photos for insert with check (is_staff());
create policy "딜러 직접 올리기" on stat_photos for insert with check (
  my_role() = 'dealer'
  and received_via = '딜러 직접'
  and uploaded_by = auth.uid()
  and client_id in (select id from clients where partner_id in (select my_partner_ids()))
);
create policy "내부 수정" on stat_photos for update using (is_staff());

-- 통계 행: 내부 입력, 딜러는 자기 거래처 읽기
create policy "읽기" on stat_rows for select using (
  is_internal_reader()
  or client_id in (select id from clients where partner_id in (select my_partner_ids()))
);
create policy "내부 입력" on stat_rows for insert with check (is_staff());
create policy "내부 수정" on stat_rows for update using (is_staff());

-- 이번 달 없음: 내부 또는 해당 딜러
create policy "읽기" on client_month_status for select using (
  is_internal_reader()
  or client_id in (select id from clients where partner_id in (select my_partner_ids()))
);
create policy "표시" on client_month_status for insert with check (
  is_staff()
  or client_id in (select id from clients where partner_id in (select my_partner_ids()))
);
create policy "수정" on client_month_status for update using (
  is_staff()
  or client_id in (select id from clients where partner_id in (select my_partner_ids()))
);

-- 안내 기록
create policy "읽기" on reminders for select using (is_internal_reader() or partner_id in (select my_partner_ids()));
create policy "내부 기록" on reminders for insert with check (is_staff());

-- 변경 기록: 관리자만 읽기 (쓰기는 트리거만)
create policy "관리자 읽기" on audit_log for select using (is_admin());

-- ───────────────────────── 보기(뷰) ─────────────────────────
-- 미제출처: 담당업체가 있고 보관되지 않은 거래처 중, 그 처방월 사진이 없고 '없음' 표시도 없는 곳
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
                    where sp.client_id = c.id and sp.rx_month = month and sp.archived_at is null)
    and not exists (select 1 from client_month_status s
                    where s.client_id = c.id and s.rx_month = month and s.no_rx)
  order by p.name, c.name
$$;

-- 통계 행 + 요율 (내부용): 처방월에 맞는 요율표 판의 보령 요율과 제출대상 여부
create view stat_rows_internal with (security_invoker = true) as
  select r.*, c.name as client_name, c.partner_id, p.name as partner_name,
         rv.version as rate_version,
         pri.boryung_rate,
         (r.maker in ('보령', '보령바이오') and pri.insurance_code is not null) as boryung_target
  from stat_rows r
  join clients c on c.id = r.client_id
  left join partners p on p.id = c.partner_id
  left join rate_versions rv on rv.id = rate_version_for(r.rx_month)
  left join product_rates_internal pri
         on pri.rate_version_id = rv.id and pri.insurance_code = r.insurance_code;

-- 통계 행 (딜러용): 보령 요율 없이, 딜러 요율만
create view stat_rows_dealer with (security_invoker = true) as
  select r.id, r.rx_month, r.client_id, c.name as client_name, c.partner_id,
         r.maker, r.insurance_code, r.product_name, r.total_qty, r.days, r.unit_price,
         r.stat_amount, r.include, r.check_ok,
         pr.dealer_rate,
         (r.maker in ('보령', '보령바이오') and pr.insurance_code is not null) as boryung_target
  from stat_rows r
  join clients c on c.id = r.client_id
  left join products pr
         on pr.rate_version_id = rate_version_for(r.rx_month) and pr.insurance_code = r.insurance_code
  where r.archived_at is null;

-- ───────────────────────── 새 사용자 → profiles ─────────────────────────
-- 관리자가 만든 사용자만 쓸 수 있다: 만들 때 user_metadata 에 name/role 을 넣는다.
-- 맨 처음 만들어진 사용자는 자동으로 관리자가 된다.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare first_user boolean;
begin
  select not exists (select 1 from profiles) into first_user;
  insert into profiles(id, email, name, role)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data->>'name', ''),
          case when first_user then 'admin'::app_role
               else coalesce((new.raw_user_meta_data->>'role')::app_role, 'dealer') end)
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ───────────────────────── 파일 보관함 ─────────────────────────
insert into storage.buckets (id, name, public) values
  ('stat-photos', 'stat-photos', false),
  ('company-files', 'company-files', false)
on conflict (id) do nothing;

-- stat-photos 경로: {partner_id}/{YYYY-MM}/{파일명}
create policy "통계사진 읽기" on storage.objects for select using (
  bucket_id = 'stat-photos' and (
    is_internal_reader()
    or (storage.foldername(name))[1]::uuid in (select my_partner_ids())
  )
);
create policy "통계사진 올리기" on storage.objects for insert with check (
  bucket_id = 'stat-photos' and (
    is_staff()
    or (storage.foldername(name))[1]::uuid in (select my_partner_ids())
  )
);
create policy "회사파일 읽기" on storage.objects for select using (
  bucket_id = 'company-files' and auth.uid() is not null
  and (is_staff() or (storage.foldername(name))[1] = 'public')
);
create policy "회사파일 올리기" on storage.objects for insert with check (
  bucket_id = 'company-files' and is_admin()
);

-- 자동 생성: scripts/make_seed.py. 시트에서 옮긴 기준정보와 2026-11 통계.
begin;
insert into company(id, name, biz_no, ceo, invoice_item, invoice_email, bank, account_no) values (1, '유안메디', '672-86-03000', '손종진', '마케팅용역수수료', 'uanmedi@naver.com', '산업은행', '022-9200-4308-702') on conflict (id) do nothing;
insert into partners(code, name, contact_name, biz_no, phone, email, bank, account_no, contract_status, edu_new_on, edu_refresh_on, doc_sales_report, doc_biz_reg, doc_bankbook, doc_resubcontract, doc_contract) values ('R001', '유안메디', '손종진', '672-86-03000', '031-795-5444', 'uanmedi@naver.com', '산업은행', '022-9200-4308-702', '계약완료', '2025-03-20', '2026-09-08', true, true, true, true, true) on conflict (code) do nothing;
insert into partners(code, name, contact_name, biz_no, phone, email, bank, account_no, contract_status, edu_new_on, edu_refresh_on, doc_sales_report, doc_biz_reg, doc_bankbook, doc_resubcontract, doc_contract) values ('R002', '메디칼파트너스', '이화용', '534-87-03554', '010-9218-2284', 'medicalstandard@naver.com', '기업은행', '215-110530-04-012', '계약완료', null, null, true, true, true, true, true) on conflict (code) do nothing;
insert into partners(code, name, contact_name, biz_no, phone, email, bank, account_no, contract_status, edu_new_on, edu_refresh_on, doc_sales_report, doc_biz_reg, doc_bankbook, doc_resubcontract, doc_contract) values ('R003', '디어프로', '김민규', '729-02-03209', '010-6216-9381', 'lcj3636@daum.net', '신한은행', '110-235-345626', '계약완료', null, null, true, true, true, true, true) on conflict (code) do nothing;
insert into partners(code, name, contact_name, biz_no, phone, email, bank, account_no, contract_status, edu_new_on, edu_refresh_on, doc_sales_report, doc_biz_reg, doc_bankbook, doc_resubcontract, doc_contract) values ('R004', '케이에이치파트너스', '김민규', '618-38-61553', '010-6216-9381', 'khpartners@gmail.com', '신한은행', '110-587-399952', '계약완료', null, null, true, true, true, true, true) on conflict (code) do nothing;
insert into partners(code, name, contact_name, biz_no, phone, email, bank, account_no, contract_status, edu_new_on, edu_refresh_on, doc_sales_report, doc_biz_reg, doc_bankbook, doc_resubcontract, doc_contract) values ('R005', '유니티메디', '김명석,정기환', '840-87-03522', '010-3625-8863 / 010-7747-7414', 'unitymedi@naver.com', '하나은행', '293-910026-84704', '계약완료', null, '2026-11-03', true, true, true, true, true) on conflict (code) do nothing;
insert into partners(code, name, contact_name, biz_no, phone, email, bank, account_no, contract_status, edu_new_on, edu_refresh_on, doc_sales_report, doc_biz_reg, doc_bankbook, doc_resubcontract, doc_contract) values ('R006', '혜안파트너스', '전장원', '774-02-03548', '010-9031-0863', 'jine_puale@naver.com', '토스뱅크', '1002-4853-6289', '계약완료', null, null, true, true, true, true, true) on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C001', '의원', '검단속편한내과의원', '김기성', '386-94-02008', '인천광역시 서구 고산후로 221', '내과', null, null, (select id from partners where name = '메디칼파트너스'), '294165' on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C002', '의원', '아산튼튼소아청소년과의원', '전현옥', '475-54-00736', '경기도 남양주시 별내중앙로49', '소아청소년과', null, null, (select id from partners where name = '케이에이치파트너스'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C003', '의원', '압구정온기소아청소년과의원', '이윤정', '772-95-01906', '서울특별시 강남구 압구정로32길 11', '소아청소년과', null, null, (select id from partners where name = '케이에이치파트너스'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C004', '의원', '로이스의원', '김지현', '414-08-53925', '경기도 용인시 처인구 중부대로 1337', null, null, null, (select id from partners where name = '유니티메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C005', '의원', '영영영의원', '임항', '489-15-02239', '서울특별시 서초구 강남대로 509', null, null, null, (select id from partners where name = '유니티메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C006', '의원', '고려제일내과의원', '최도원', '116-93-02324', '경기도 남양주시 진접읍 장현로 93', '내과', null, null, (select id from partners where name = '디어프로'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C007', '의원', '우장산본앤마디정형외과의원', '이희성', '149-95-02139', '서울특별시 강서구 강서로 251', '정형외과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C008', '의원', '삼성미래산부인과의원', '허걸', '130-91-67329', '경기도 부천시 원미구 부흥로 270', '산부인과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C009', '의원', '주안참조은내과의원', '박지호', '117-96-30218', '인천광역시 미추홀구 미추홀대로 610', '내과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C010', '의원', '양재굿본재활의학과의원', '한영록', '646-96-01695', '서울특별시 서초구 강남대로 273', '재활의학과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C011', '의원', '굿본재활의학과의원 을지로점', '홍등환', '345-91-00425', '서울특별시 중구 을지로 100', '재활의학과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C012', '의원', '별내박내과의원', '박재훈', '816-98-01298', '경기도 남양주시 별내3로 328', '내과', null, null, (select id from partners where name = '유안메디'), '320642' on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C013', '의원', '서울아산센트럴내과의원', '강재빈', '207-92-16151', '경기도 화성시 동탄순환대로 257', '내과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C014', '의원', '흥덕튼튼정형외과의원', '이용성', '833-92-01568', '경기도 용인시 기흥구 흥덕2로 87번길 18', '정형외과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C015', '의원', '서울온케어의원', '이찬용', '790-05-03366', '경기도 남양주시 다산중앙로123번길 21-5', null, null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C016', '의원', '공덕척정형외과재활의학과의원', '박준상', '216-93-01509', '서울특별시 마포구 마포대로 143', '재활의학과', null, null, (select id from partners where name = '유안메디'), '247873' on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C017', '의원', '메디탑의원', '박우현', '827-98-01492', '경기도 고양시 일산서구 중앙로 1420', '내과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C018', '의원', '상봉퍼스트본정형외과의원', '손혁성', '884-97-01727', '서울특별시 중랑구 망우로 322', '정형외과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C019', '의원', '굿본재활의학과의원 선릉점', '한유진', '204-98-67333', '서울특별시 강남구 테헤란로 316', '재활의학과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C020', '의원', '서울봄의원', '이재일', '333-93-02138', '경기도 남양주시 다산중앙로123번길 22-80', null, null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C021', '병원', '흥케이병원', '김종근', '815-99-01458', '경기도시흥시 능곡번영길 22', '정형외과', '맥스노펜정 외 7', 1974762, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C022', '병원', '서울세계로병원', '정재훈', '367-97-01218', '서울특별시 송파구 위례서로 248', '내과', '크레산트정 외 9', 3599745, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C023', '병원', '충주위담통합병원', '최태준', '334-82-00267', '충청북도 충주시 수안보면 수안보로 129', '가정의학과', '리피산트외 6', 3119010, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C024', '병원', '전주우리척병원', '진상열', '402-91-99013', '전북특별자치도 전주시 완산구 쑥고개로 398-16', '신경외과', '악토퀸 외 6', 1864638, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C025', '병원', '더힐병원', '석지웅', '212-94-56620', '서울특별시 송파구 송이로 81', '내과', '크레산트정외 7', 3193935, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C026', '병원', '새론한방병원', '이유진', '893-17-01753', '인천광역시 남동구 논고개로 101', '정형외과', '세파클러외 7', 1974762, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C027', '병원', '든든한병원', '김진만', '128-91-44959', '경기도고양시 일산서구 하이파크2로 60', '정형외과', '악토퀸정 외 9', 2066382, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C028', '의원', '이내과의원', '이나리', '131-91-69510', '경기도 남양주시 진접읍 금곡리 1095 호평프라자, 302', '내과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C029', '의원', '한내과건강검진센터', '한층민', '132-92-34438', '경기도 남양주시 퇴계원면 퇴계원로 29 (송백타운 305호)', '내과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C030', '의원', '서봉수내과의원', '서봉수', '477-91-00019', '경기도 남양주시 별내3로 340, 302호', '내과', null, null, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into clients(code, kind, name, ceo, biz_no, address, department, expected_items, expected_amount, partner_id, boryung_own_code) select 'C031', '병원', '다온한방병원', '박현호', '203-91-13233', '경기 시흥시 삼미시장1길 5 2층', '한방재활의학과', '전품목', 3599745, (select id from partners where name = '유안메디'), null on conflict (code) do nothing;
insert into rate_versions(version, effective_from, received_on, applied_at, note) values ('v2026.12.01', '2026-09-01', '2026-12-01', now(), '시트에서 옮김: 2026-09 처방월부터 적용') on conflict (version) do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641908380', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 복합 치료제', '엘오공정 10/5mg', 'Ezetimibe10mg+Atorvastatin5mg', '급여/전문', '정제', '30T/병', 541, '2026.09.01~', '신규 정책', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641908380', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907750', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 복합 치료제', '엘오공정 10/10mg', 'Ezetimibe10mg+Atorvastatin10mg', '급여/전문', '정제', '30T/병', 881, '2026.09.01~', '신규 정책', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907750', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907760', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 복합 치료제', '엘오공정 10/20mg', 'Ezetimibe10mg+Atorvastatin20mg', '급여/전문', '정제', '30T/병', 1118, '2026.09.01~', '신규 정책', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907760', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907770', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 복합 치료제', '엘오공정 10/40mg', 'Ezetimibe10mg+Atorvastatin40mg', '급여/전문', '정제', '30T/병', 1203, '2026.09.01~', '신규 정책', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907770', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641908450', true, '보령', '보령', '소염진통', '비스테로이드 소염진통제', '골관절염 치료제', '쎄브칸플러스정', 'Celecoxib 100mg+당귀,목과 등 천연물 복합', '급여/전문', '정제', '30T/병,300T/병', 567, '2026.09.01~', '신규 정책', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641908450', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '670501440', true, '보령', '보령', '호흡기질환', '류코트리엔조절제', '천식/알레르기', '몬테원정 10mg', 'Montelukast 10.4mg', '급여/전문', '정제', '28T/PTP', 658, '2026.09.01~', '신규 정책', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '670501440', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '670501450', true, '보령', '보령', '호흡기질환', '류코트리엔조절제', '천식/알레르기', '몬테원츄정 5mg', 'Montelukast 5.2mg', '급여/전문', '츄정', '28T/PTP', 658, '2026.11.18~', '신규 정책', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '670501450', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '670501520', true, '보령', '보령', '호흡기질환', '류코트리엔조절제', '천식/알레르기', '몬테원츄정 4mg', 'Montelukast 4.16mg', '급여/전문', '츄정', '28T/PTP', 591, '2026.11.18~', '신규 정책', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '670501520', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '670501511', true, '보령', '보령', '호흡기질환', '류코트리엔조절제', '천식/알레르기', '몬테원세립 4mg', 'Montelukast 4.16mg', '급여/전문', '세립', '28포/box', 591, '추후 공지', '`26.11월 도입 예정', '2026년 11월 27일 입고 예정', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '670501511', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641904200', true, '보령', '보령', '감염성질환', '항진균제', 'Azole계', '후코날캡슐50mg', 'Fluconazole 50mg', '급여/전문', '캡슐(경질)', '12C(병),100C(병)', 1757, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641904200', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641904221', true, '보령', '보령', '감염성질환', '항진균제', 'Azole계', '후코날크림0.5% 15g', 'Fluconazole 5mg/g', '급여/전문', '크림', '15g/튜브', 2635, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641904221', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906200', true, '보령', '보령', '소화기계질환', '소화성궤양제', '수소펌프저해제(PPI)', '라베맥스정10mg', 'Rabeprazole sodium 10mg', '급여/전문', '정제', '28T/PTP', 454, '2025.05.01~', '프로모션 품목', '2026년 12월 8일 입고 예정', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906200', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906210', true, '보령', '보령', '소화기계질환', '소화성궤양제', '수소펌프저해제(PPI)', '라베맥스정20mg', 'Rabeprazole sodium 20mg', '급여/전문', '정제', '28T/PTP', 909, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906210', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906720', true, '보령', '보령', '소화기계질환', '소화성궤양제', '수소펌프저해제(PPI)', '에소가드정20mg', 'Esomeprazole Magnesium Dihydrate 20mg', '급여/전문', '정제', '28T/PTP', 649, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906720', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906730', true, '보령', '보령', '소화기계질환', '소화성궤양제', '수소펌프저해제(PPI)', '에소가드정40mg', 'Esomeprazole Magnesium Dihydrate 40mg', '급여/전문', '정제', '28T/PTP', 916, '2025.05.01~', '프로모션 품목', '품절 / 2027년 1월 입고 예정', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906730', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906150', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 치료제', '리피산트정10mg', 'Atorvastatin 10mg', '급여/전문', '정제', '30T/병,100T/병', 612, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906150', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906140', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 치료제', '리피산트정20mg', 'Atorvastatin 20mg', '급여/전문', '정제', '30T/병,100T/병', 712, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906140', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641905390', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 치료제', '크레산트정5mg', 'Rosuvastatin 5mg', '급여/전문', '정제', '30T/병,100T/병', 346, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641905390', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641904780', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 치료제', '크레산트정10mg', 'Rosuvastatin 10mg', '급여/전문', '정제', '30T/병,100T/병', 612, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641904780', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641902730', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 치료제', '시스타정40mg', 'Simvastatin 40mg', '급여/전문', '정제', '30T/병,100T/병', 702, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641902730', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641908710', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 복합 치료제', '이지산트정/10/2.5mg', 'Ezetimibe10mg+Rosuvastatin2.5mg', '급여/전문', '정제', '30T/병', 638, '2025.09.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641908710', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906360', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 복합 치료제', '이지산트정10/5mg', 'Ezetimibe10mg+Rosuvastatin5mg', '급여/전문', '정제', '30T/PTP', 761, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906360', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906350', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 복합 치료제', '이지산트정10/10mg', 'Ezetimibe10mg+Rosuvastatin10mg', '급여/전문', '정제', '30T/PTP', 1063, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906350', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906340', true, '보령', '보령', '순환기계', '고지혈증제', 'LDL-C 복합 치료제', '이지산트정10/20mg', 'Ezetimibe10mg+Rosuvastatin20mg', '급여/전문', '정제', '30T/PTP', 1074, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906340', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641904660', true, '보령', '보령', '항응고제', '항혈소판제', '혈전생성억제제', '비알빅스정', 'Clopidogrel 75mg', '급여/전문', '정제', '30T/PTP', 1164, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641904660', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901550', true, '보령', '보령', '정신/행동장애', '치매치료제', '항콜린에스테라제', '도멘탁속붕정5mg', 'Donepezil 5mg', '급여/전문', '구강붕해정', '30T/PTP', 1152, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901550', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641904600', true, '보령', '보령', '정신/행동장애', '치매치료제', '항콜린에스테라제', '도멘탁속붕정10mg', 'Donepezil 10mg', '급여/전문', '구강붕해정', '30T/PTP', 1448, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641904600', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907610', true, '보령', '보령', '비뇨생식기계', '전립샘비대증치료', '알파1-차단제', '보령탐스로신염산염서방정0.4mg', 'Tamsulosin Hydrochloride 0.4mg', '급여/전문', '서방정', '30T/병,100T/병', 675, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907610', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641902100', true, '보령', '보령', '비뇨생식기계', '전립샘비대증치료', '5-알파 환원효소 억제제', '보령피나스테리드정5mg', 'Finasteride 5mg', '급여/전문', '정제', '30T/PTP', 622, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641902100', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907430', true, '보령', '보령', '비뇨생식기계', '발기부전치료', '경구용 발기부전치료제', '오바램정50mg', 'Sildenafil citrate 50mg', '비급여/전문', '정제', '8T/PTP', 2500, '2026.02.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907430', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907420', true, '보령', '보령', '비뇨생식기계', '발기부전치료', '경구용 발기부전치료제', '오바램정100mg', 'Sildenafil citrate 100mg', '비급여/전문', '정제', '8T/PTP', 2500, '2026.02.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907420', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907060', true, '보령', '보령', '비뇨생식기계', '발기부전치료', '경구용 발기부전치료제', '오설램정5mg', 'Tadalafil 5mg', '비급여/전문', '정제', '30T/PTP', 800, '2026.02.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907060', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907040', true, '보령', '보령', '비뇨생식기계', '발기부전치료', '경구용 발기부전치료제', '오설램정20mg', 'Tadalafil 20mg', '비급여/전문', '정제', '8T/PTP', 2500, '2026.02.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907040', 50.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641903630', true, '보령', '보령', '감염성질환', '항생제', '마크로라이드계', '클라릭정250mg', 'Clarithromycin 250mg', '급여/전문', '정제', '30T/병,100T/병', 861, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641903630', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641903640', true, '보령', '보령', '감염성질환', '항생제', '마크로라이드계', '클라릭정500mg', 'Clarithromycin 500mg', '급여/전문', '정제', '30T/병,100T/병', 1227, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641903640', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641904560', true, '보령', '보령', '통증 질환', '진통제', '기타 진통제', '맥스노펜정', 'Acetaminophen 325mg+Tramadol 37.5mg', '급여/전문', '정제', '30T/병,300T/병', 160, '2025.05.01~', '프로모션 품목', '정상', '30T 재고 있음' on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641904560', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641904550', true, '보령', '보령', '통증 질환', '진통제', '기타 진통제', '맥스노펜세미정', 'Acetaminophen 162.5mg+Tramadol 18.75mg', '급여/전문', '정제', '30T/병,300T/병', 107, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641904550', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641908290', true, '보령', '보령', '호흡기질환', '천식/알러지', '항히스타민/류코트리엔수용체차단제', '몬테듀오정', 'Montelukast10mg+Levocetirizine5mg', '급여/전문', '정제', '30T/병,100T/병', 753, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641908290', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641900930', true, '보령', '보령', '당뇨병용제', '설포니우레아계', '인슐린분비촉진제', '보령글리메피리드정2mg', 'Glimepiride 2mg', '급여/전문', '정제', '30T/병,100T/병', 185, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641900930', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906870', true, '보령', '보령', '신경계질환', '중독성 장애', '니코틴 의존성 치료', '연휴정0.5mg', 'Varenicline 0.5mg', '비급여/전문', '정제', '11T/PTP', 1100, '2026.02.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906870', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906880', true, '보령', '보령', '신경계질환', '중독성 장애', '니코틴 의존성 치료', '연휴정1mg', 'Varenicline 1mg', '비급여/전문', '정제', '28T/PTP', 1100, '2026.02.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906880', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641900630', true, '보령', '보령', '감염성질환', '항생제', '페니실린계', '맥시크란정', 'Amoxicillin250mg+Clavulanic Acid125mg', '급여/전문', '정제', '100T/PTP', 350, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641900630', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641900640', true, '보령', '보령', '감염성질환', '항생제', '페니실린계', '맥시크란정625mg', 'Amoxicillin500mg+Clavulanic Acid125mg', '급여/전문', '정제', '40T/PTP', 371, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641900640', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641900611', true, '보령', '보령', '감염성질환', '항생제', '페니실린계', '맥시크란듀오시럽 50mL', 'Amoxicillin+Clavulanic Acid(7:1)', '급여/전문', '건조시럽', '50mL/병', 69, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641900611', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901092', true, '보령', '보령', '감염성질환', '항생제', '세파계(1세대)', '보령듀리세프건조시럽125mg/5mL', 'Cefadroxil Hydrate 50mg/mL', '급여/전문', '건조시럽', '470mL/병', 54, '2025.07.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901092', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901102', true, '보령', '보령', '감염성질환', '항생제', '세파계(1세대)', '보령듀리세프건조시럽250mg/5mL', 'Cefadroxil Hydrate 50mg/mL', '급여/전문', '건조시럽', '150mL/병
470mL/병', 108, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901102', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901320', true, '보령', '보령', '감염성질환', '항생제', '세파계(2세대)', '보령세파클러캡슐', 'Cefaclor Hydrate 250mg', '급여/전문', '캡슐(경질)', '30C/병,100C/병', 437, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901320', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906390', true, '보령', '보령', '호흡기질환', '거담제', '점액용해제', '뮤코원캡슐300mg', 'Erdosteine 300mg', '급여/일반', '캡슐(경질)', '30C/병,100C/병', 196, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906390', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906931', true, '보령', '보령', '호흡기질환', '비강 질환', '스테로이드(분무)', '보령모메타손스프레이(140회)', 'Mometasone Furoate 0.5mg/mL', '급여/전문', '분무제', '18g/병', 10692, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906931', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641908510', true, '보령', '보령', '순환기계', '항혈소판제', '혈전억제/위궤양보호', '라베트릭스 캡슐', 'Aspirin 100mg / Rabeprazole 5mg', '급여/전문', '장용캡슐', '30C/병', 339, '2025.10.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641908510', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901970', true, '보령', '보령', '순환기계', '이뇨제', '항고혈압,부종의 치료', '보령토르세미드정5mg', 'Torasemide 5mg', '급여/전문', '정제', '30T/병,100T/병', 151, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901970', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901950', true, '보령', '보령', '순환기계', '이뇨제', '항고혈압,부종의 치료', '보령토르세미드정10mg', 'Torasemide 10mg', '급여/전문', '정제', '30T/병,100T/병', 200, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901950', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641903500', true, '보령', '보령', '순환기계', '고혈압/심부전치료제', '안지오텐신전환효소억제제(ACE-I)', '카프릴정12.5mg', 'Captopril 12.5mg', '급여/전문', '정제', '30T/병,100T/box', 170, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641903500', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641903510', true, '보령', '보령', '순환기계', '고혈압/심부전치료제', '안지오텐신전환효소억제제(ACE-I)', '카프릴정25mg', 'Captopril 25mg', '급여/전문', '정제', '30T/병,100T/box', 246, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641903510', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641903520', true, '보령', '보령', '순환기계', '고혈압/심부전치료제', '안지오텐신전환효소억제제(ACE-I)', '카프릴정50mg', 'Captopril 50mg', '급여/전문', '정제', '30T/병,100T/box', 497, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641903520', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641903680', true, '보령', '보령', '순환기계', '협심증치료제', '협심증치료제', '트리진정', 'Trimetazidine 20mg', '급여/전문', '정제', '30T/병,100T/병', 71, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641903680', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906170', true, '보령', '보령', '감염성질환', '항바이러스제', 'B형간염치료제', '헤크루정0.5mg', 'Entecavir 0.5mg', '급여/전문', '정제', '30T/PTP', 2620, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906170', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901130', true, '보령', '보령', '감염성질환', '항생제', '세파계(1세대)', '보령듀리세프캡슐500mg', 'Cefadroxil Hydrate 500mg', '급여/전문', '캡슐(경질)', '30C/병,100C/병', 252, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901130', 30.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907740', true, '보령', '보령', '순환기계', '고지혈증제', '중성지방/LDL-C 복합제', '토탈산트연질캡슐', 'Omega-3 1000mg+Rosuvastatin5mg', '급여/전문', '캡슐(연질)', '100C/PTP', 611, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907740', 30.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907561', true, '보령', '보령', '감염성질환', '항생제', '마크로라이드계', '클라릭건조시럽125mg/5mL', 'Clarithromycin coated granules', '급여/전문', '건조시럽', '100mL/병', 85, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907561', 20.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907571', true, '보령', '보령', '감염성질환', '항생제', '마크로라이드계', '클라릭건조시럽250mg/5mL', 'Clarithromycin coated granules', '급여/전문', '건조시럽', '70mL/병', 127, '2025.05.01~', '프로모션 품목', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907571', 20.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641904630', true, '보령', '보령', '항골다공증', 'Bisphosphonate계', '골파괴억제제', '악토퀸정35mg', 'Risedronate 35mg', '급여/전문', '정제', '4T/PTP', 4308, '2025.05.01~', '표준 요율', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641904630', 45.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641902710', true, '보령', '보령', '순환기계', '고혈압치료제', '칼슘채널차단제(CCB)', '시나롱정5mg', 'Cilnidipine 5mg', '급여/전문', '정제', '30T/병,300T/병', 184, '2025.05.01~', '표준 요율', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641902710', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641902700', true, '보령', '보령', '순환기계', '고혈압치료제', '칼슘채널차단제(CCB)', '시나롱정10mg', 'Cilnidipine 10mg', '급여/전문', '정제', '30T/병,300T/병', 357, '2025.05.01~', '표준 요율', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641902700', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901280', true, '보령', '보령', '정신/행동장애', '항불안제', 'Azapirone 계열', '보령부스파정5mg', 'Buspirone Hydrochloride 5mg', '급여/전문', '정제', '30T/병,100T/병', 140, '2025.08.01~', '표준 요율', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901280', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641901270', true, '보령', '보령', '정신/행동장애', '항불안제', 'Azapirone 계열', '보령부스파정10mg', 'Buspirone Hydrochloride 10mg', '급여/전문', '정제', '30T/병,100T/병', 242, '2025.08.01~', '표준 요율', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641901270', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641905340', true, '보령', '보령', '정신/행동장애', '항불안제', 'Azapirone 계열', '보령부스파정15mg', 'Buspirone Hydrochloride 15mg', '급여/전문', '정제', '30T/병', 305, '2025.08.01~', '표준 요율', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641905340', 40.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641906230', true, '보령', '보령', '소화기계질환', '소화성궤양제', '점막보호제', '스토원정', 'Irsogladine Maleate 2mg', '급여/전문', '정제', '30T/병,100T/병', 141, '2025.05.01~', '표준 요율', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641906230', 20.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641907830', true, '보령', '보령', '비뇨생식기계', '배뇨장애', '과민성방광 치료제', '보령미라베그론서방정50mg', 'Mirabegron 50mg', '급여/전문', '서방정', '30T/병,100T/병', 324, '2025.05.01~', '표준 요율', '정상', null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641907830', 20.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641902940', true, '보령', '보령', '감염성질환', '항생제', '페니실린계', '에이씰린캡슐250mg', 'Amoxicillin Hydrate 250mg', '급여/전문', '캡슐(경질)', '500C/병', 44, '2025.05.01~', '표준 요율', null, null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641902940', 0.0 on conflict do nothing;
insert into products(rate_version_id, insurance_code, visible, section, maker, class1, class2, class3, name, ingredient, pay_type, form, pack, base_price, period, policy, stock, dealer_note) select (select id from rate_versions where version = 'v2026.12.01'), '641902950', true, '보령', '보령', '감염성질환', '항생제', '페니실린계', '에이씰린캡슐500mg', 'Amoxicillinl Hydrate 500mg', '급여/전문', '캡슐(경질)', '30C/병,500C/병', 85, '2025.05.01~', '표준 요율', null, null on conflict do nothing;
insert into product_rates_internal select (select id from rate_versions where version = 'v2026.12.01'), '641902950', 0.0 on conflict do nothing;
insert into month_settings(rx_month, deadline) values ('2026-11-01', '2026-12-07') on conflict do nothing;
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641900460', '리노에바스텔캡슐', 4, 4, 300, 1200, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641900630', '맥시크란정375mg', 12, 4, 350, 4200, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641903630', '클라릭정250mg', 24, 12, 861, 20664, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641903640', '클라릭정500mg', 448, 224, 1227, 549696, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641903640', '클라릭정500mg', 28, 14, 1227, 34356, '100/100';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641905450', '카나브정60mg', 404, 314, 642, 259368, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641905940', '카나브정30mg', 390, 390, 439, 171210, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906340', '이지산트정10/20mg', 90, 90, 1074, 96660, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906350', '이지산트정10/10mg', 60, 60, 1063, 63780, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906360', '이지산트정10/5mg', 120, 120, 761, 91320, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906390', '뮤코원캡슐', 1853, 633, 196, 363188, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906480', '듀카브정60/5mg', 450, 450, 745, 335250, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906500', '듀카브정30/5mg', 540, 540, 614, 331560, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641907920', '듀카브플러스정60/5/12.5mg', 150, 150, 809, 121350, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641907930', '듀카브플러스정30/5/12.5mg', 90, 90, 668, 60120, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641900460', '리노에바스텔캡슐', 19, 19, 300, 5700, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641903630', '클라릭정250mg', 232, 116, 861, 199752, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641903640', '클라릭정500mg', 56, 28, 1227, 68712, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641903640', '클라릭정500mg', 56, 28, 1227, 68712, '100/100';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641905450', '카나브정60mg', 150, 150, 642, 96300, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641905940', '카나브정30mg', 300, 300, 439, 131700, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906340', '이지산트정10/20mg', 30, 30, 1074, 32220, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906350', '이지산트정10/10mg', 90, 90, 1063, 95670, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906360', '이지산트정10/5mg', 60, 60, 761, 45660, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906390', '뮤코원캡슐', 3116, 1068, 196, 610736, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906480', '듀카브정60/5mg', 270, 270, 745, 201150, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906500', '듀카브정30/5mg', 180, 180, 614, 110520, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641907920', '듀카브플러스정60/5/12.5mg', 210, 210, 809, 169890, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641907930', '듀카브플러스정30/5/12.5mg', 60, 60, 668, 40080, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641903640', '클라릭정500mg', 56, 28, 1227, 68712, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령', '641906390', '뮤코원캡슐', 894, 298, 196, 175224, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670500540', '보령바이오아즈트릭스캡슐', 210, 210, 77, 16170, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501170', '에이목스캡슐500mg', 952, 238, 81, 77112, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501170', '에이목스캡슐500mg', 56, 14, 81, 4536, '100/100';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501350', '알파포지정10/160mg', 30, 30, 959, 28770, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501390', '알파포지정5/160mg', 210, 210, 840, 176400, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501400', '알파포지정5/80mg', 750, 750, 684, 513000, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501410', '디오잘탄정80mg', 30, 30, 446, 13380, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501490', '디오잘탄정160mg', 30, 30, 830, 24900, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501700', '글리메피릴정4mg', 360, 300, 241, 86760, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501700', '글리메피릴정4mg', 450, 360, 241, 108450, '100/100';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670502180', '가바프로캡슐100mg', 24, 12, 168, 4032, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670502340', '리피아젯정10/10mg', 750, 750, 637, 477750, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501170', '에이목스캡슐500mg', 112, 28, 81, 9072, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501170', '에이목스캡슐500mg', 112, 28, 81, 9072, '100/100';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501390', '알파포지정5/160mg', 30, 30, 840, 25200, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501400', '알파포지정5/80mg', 210, 210, 684, 143640, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501410', '디오잘탄정80mg', 90, 90, 446, 40140, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501700', '글리메피릴정4mg', 60, 30, 241, 14460, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501700', '글리메피릴정4mg', 90, 90, 241, 21690, '100/100';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670502340', '리피아젯정10/10mg', 360, 360, 637, 229320, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501170', '에이목스캡슐500mg', 112, 28, 81, 9072, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '검단속편한내과의원'), '보령바이오', '670501400', '알파포지정5/80mg', 60, 60, 684, 41040, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '공덕척정형외과재활의학과의원'), '보령', '641901130', '보령듀리세프캡슐500mg', 56, null, 252, 14112, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '공덕척정형외과재활의학과의원'), '보령', '641900460', '리노에바스텔캡슐', 30, null, 300, 9000, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '공덕척정형외과재활의학과의원'), '보령', '641902670', '스토가정10mg', 60, null, 153, 9180, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '별내박내과의원'), '보령', '641907750', '엘오공정 10/10mg', 90, 90, 881, 79290, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '별내박내과의원'), '보령', '641901280', '보령부스파정5mg', 90, 60, 140, 12600, '급여';
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, days, unit_price, amount_image, pay_type) select '2026-11-01', (select id from clients where name = '별내박내과의원'), '보령', '641902700', '시나롱정10mg', 120, 120, 357, 42840, '급여';
commit;
