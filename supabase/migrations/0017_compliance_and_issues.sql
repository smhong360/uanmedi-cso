-- 영역 B: 담당업체 서류 파일 보관함(partner_files), 월별 운영 체크리스트(monthly_checklist), 내부 이슈 트래킹(internal_issues)

-- 1. 담당업체 필수 서류 및 교육 이수증 파일 보관함
create table if not exists partner_files (
  id           uuid primary key default gen_random_uuid(),
  partner_id   uuid not null references partners(id),
  doc_kind     text not null check (doc_kind in (
                 '판촉영업자신고증','사업자등록증','통장사본','재위탁통보서','위수탁계약서',
                 '신규교육이수증','보수교육이수증','기타'
               )),
  storage_path text not null,
  file_name    text not null,
  issued_on    date,
  expires_on   date,
  is_current   boolean not null default true,
  uploaded_by  uuid references profiles(id) default auth.uid(),
  uploaded_at  timestamptz not null default now(),
  archived_at  timestamptz
);
create index if not exists partner_files_partner_idx on partner_files(partner_id);

alter table partner_files enable row level security;
drop policy if exists "내부 읽기" on partner_files;
drop policy if exists "내부 추가" on partner_files;
drop policy if exists "내부 수정" on partner_files;
create policy "내부 읽기" on partner_files for select using (is_internal_reader());
create policy "내부 추가" on partner_files for insert with check (is_staff());
create policy "내부 수정" on partner_files for update using (is_staff());

drop trigger if exists partner_files_audit on partner_files;
create trigger partner_files_audit after insert or update or delete on partner_files
  for each row execute function audit_trigger();

insert into storage.buckets (id, name, public) values ('partner-files', 'partner-files', false)
on conflict (id) do nothing;

drop policy if exists "담당업체파일 읽기" on storage.objects;
drop policy if exists "담당업체파일 올리기" on storage.objects;
create policy "담당업체파일 읽기" on storage.objects for select using (bucket_id = 'partner-files' and is_internal_reader());
create policy "담당업체파일 올리기" on storage.objects for insert with check (bucket_id = 'partner-files' and is_staff());

-- 2. 월별 1차 벤더 표준 체크리스트
create table if not exists monthly_checklist (
  rx_month   date not null check (extract(day from rx_month) = 1),
  step_key   text not null,
  title      text not null,
  sort       int not null default 0,
  done       boolean not null default false,
  done_by    uuid references profiles(id),
  done_at    timestamptz,
  note       text,
  primary key (rx_month, step_key)
);

alter table monthly_checklist enable row level security;
drop policy if exists "내부 읽기" on monthly_checklist;
drop policy if exists "내부 추가" on monthly_checklist;
drop policy if exists "내부 수정" on monthly_checklist;
create policy "내부 읽기" on monthly_checklist for select using (is_internal_reader());
create policy "내부 추가" on monthly_checklist for insert with check (is_staff());
create policy "내부 수정" on monthly_checklist for update using (is_staff());

drop trigger if exists monthly_checklist_audit on monthly_checklist;
create trigger monthly_checklist_audit after insert or update or delete on monthly_checklist
  for each row execute function audit_trigger();

-- 3. 내부 전용 이슈 트래킹 (필터링, 통계·EDI, 정산·이의, 서류·교육, 보령문의)
create table if not exists internal_issues (
  id          uuid primary key default gen_random_uuid(),
  category    text not null default '기타' check (category in ('필터링','통계·EDI','정산·이의','서류·교육','보령문의','기타')),
  partner_id  uuid references partners(id),
  client_id   uuid references clients(id),
  rx_month    date,
  title       text not null,
  detail      text,
  status      text not null default '접수' check (status in ('접수','진행중','보령회신대기','딜러회신대기','완료')),
  assignee_id uuid references profiles(id),
  due_on      date,
  resolved_at timestamptz,
  created_by  uuid references profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists internal_issues_status_idx on internal_issues(status) where archived_at is null;

alter table internal_issues enable row level security;
drop policy if exists "내부 읽기" on internal_issues;
drop policy if exists "내부 추가" on internal_issues;
drop policy if exists "내부 수정" on internal_issues;
create policy "내부 읽기" on internal_issues for select using (is_internal_reader());
create policy "내부 추가" on internal_issues for insert with check (is_staff());
create policy "내부 수정" on internal_issues for update using (is_staff());

drop trigger if exists internal_issues_audit on internal_issues;
create trigger internal_issues_audit after insert or update or delete on internal_issues
  for each row execute function audit_trigger();

-- 4. 정산서 딜러 의견 등록 시 내부 이슈로 자동 연동
create or replace function sync_dealer_comment_to_issue() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.dealer_comment is not null
     and trim(new.dealer_comment) <> ''
     and new.dealer_comment is distinct from old.dealer_comment then
    insert into internal_issues(category, partner_id, rx_month, title, detail, status, due_on)
    values (
      '정산·이의',
      new.partner_id,
      new.rx_month,
      '[딜러 정산 의견] ' || left(trim(new.dealer_comment), 120),
      new.dealer_comment,
      '접수',
      current_date + 3
    );
  end if;
  return new;
end $$;

drop trigger if exists settlements_comment_issue on settlements;
create trigger settlements_comment_issue after update of dealer_comment on settlements
  for each row execute function sync_dealer_comment_to_issue();

grant select, insert, update on partner_files, monthly_checklist, internal_issues to authenticated, service_role;
