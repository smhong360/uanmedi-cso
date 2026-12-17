-- 거래처: 보령 거래처수정 화면과 같은 항목 (SC코드·CSO업체·부서는 제외)
alter table clients drop constraint if exists clients_kind_check;
alter table clients add constraint clients_kind_check
  check (kind in ('의원','병원','종합병원','요양병원','한의원','치과','약국','기타'));
alter table clients
  add column if not exists care_no          text,   -- 요양기관기호
  add column if not exists start_date       date,   -- 거래시작일자
  add column if not exists biz_type         text,   -- 업태
  add column if not exists biz_item         text,   -- 종목
  add column if not exists phone            text,
  add column if not exists fax              text,
  add column if not exists zipcode          text,
  add column if not exists address_detail   text,   -- 상세주소 (address = 도로명주소)
  add column if not exists bed_size         text,   -- 병상규모
  add column if not exists rx_type          text default '처방(EDI)',  -- 처방/조제 (보령 업로드 칸)
  add column if not exists closed_type      text check (closed_type in ('휴업','폐업')),
  add column if not exists closed_on        date,
  add column if not exists allowed_products text,   -- 허용 제조사/제품
  add column if not exists client_class     text default '없음',     -- 거래처구분
  add column if not exists pay_type         text default '일반 거래처', -- 지급유형
  add column if not exists rx_start_month   date,   -- 처방시작월 (1일로 저장)
  add column if not exists note             text;   -- 비고 (딜러도 봄. 내부 메모는 client_notes)
update clients set rx_type = '처방(EDI)' where rx_type is null;

-- 거래처 첨부파일 (사업자등록증 등). 내부만, 지우지 않고 보관
create table if not exists client_files (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references clients(id),
  file_name    text not null,
  storage_path text not null,           -- bucket client-files
  uploaded_by  uuid references profiles(id) default auth.uid(),
  uploaded_at  timestamptz not null default now(),
  archived_at  timestamptz
);
alter table client_files enable row level security;
drop policy if exists "내부 읽기" on client_files;
drop policy if exists "내부 추가" on client_files;
drop policy if exists "내부 수정" on client_files;
create policy "내부 읽기" on client_files for select using (is_internal_reader());
create policy "내부 추가" on client_files for insert with check (is_staff());
create policy "내부 수정" on client_files for update using (is_staff());
drop trigger if exists client_files_audit on client_files;
create trigger client_files_audit after insert or update or delete on client_files
  for each row execute function audit_trigger();
grant select, insert, update on client_files to authenticated, service_role;

insert into storage.buckets (id, name, public) values ('client-files', 'client-files', false) on conflict (id) do nothing;
drop policy if exists "거래처파일 읽기" on storage.objects;
drop policy if exists "거래처파일 올리기" on storage.objects;
create policy "거래처파일 읽기" on storage.objects for select using (bucket_id = 'client-files' and is_internal_reader());
create policy "거래처파일 올리기" on storage.objects for insert with check (bucket_id = 'client-files' and is_staff());
