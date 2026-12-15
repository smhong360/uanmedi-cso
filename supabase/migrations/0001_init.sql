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
