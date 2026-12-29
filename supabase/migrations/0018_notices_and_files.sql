-- 영역 C: 공지·정책·품절·자료실 확장 (카테고리, 상단 고정, 특정 담당업체 지정, 다중 첨부파일, 딜러 열람 확인)

alter table notices add column if not exists category text not null default '공지';
alter table notices drop constraint if exists notices_category_check;
alter table notices add constraint notices_category_check
  check (category in ('공지','보령 정책','품절·입고','요율·품목 변경','자료실·양식'));
alter table notices add column if not exists pinned boolean not null default false;
alter table notices add column if not exists target_partner_ids uuid[] not null default '{}';

-- 딜러 읽기 정책: 전체/딜러 대상이면서, target_partner_ids가 비어 있거나 본인 담당업체가 포함된 경우만
drop policy if exists "공지 읽기" on notices;
create policy "공지 읽기" on notices for select using (
  is_internal_reader()
  or (
    archived_at is null
    and audience in ('all', 'dealer')
    and (
      coalesce(array_length(target_partner_ids, 1), 0) = 0
      or target_partner_ids && array(select my_partner_ids())
    )
  )
);

-- 공지·자료실 첨부파일
create table if not exists notice_files (
  id           uuid primary key default gen_random_uuid(),
  notice_id    uuid not null references notices(id),
  file_name    text not null,
  storage_path text not null,
  uploaded_by  uuid references profiles(id) default auth.uid(),
  uploaded_at  timestamptz not null default now(),
  archived_at  timestamptz
);
create index if not exists notice_files_notice_idx on notice_files(notice_id);

alter table notice_files enable row level security;
drop policy if exists "공지파일 읽기" on notice_files;
drop policy if exists "공지파일 추가" on notice_files;
drop policy if exists "공지파일 수정" on notice_files;
create policy "공지파일 읽기" on notice_files for select using (
  is_internal_reader()
  or (archived_at is null and exists (select 1 from notices n where n.id = notice_files.notice_id))
);
create policy "공지파일 추가" on notice_files for insert with check (is_staff());
create policy "공지파일 수정" on notice_files for update using (is_staff());

drop trigger if exists notice_files_audit on notice_files;
create trigger notice_files_audit after insert or update or delete on notice_files
  for each row execute function audit_trigger();

insert into storage.buckets (id, name, public) values ('shared-files', 'shared-files', false)
on conflict (id) do nothing;

drop policy if exists "공유자료 읽기" on storage.objects;
drop policy if exists "공유자료 올리기" on storage.objects;
create policy "공유자료 읽기" on storage.objects for select using (
  bucket_id = 'shared-files' and auth.uid() is not null
  and (
    is_internal_reader()
    or exists (
      select 1 from notice_files nf
      join notices n on n.id = nf.notice_id
      where nf.storage_path = storage.objects.name and nf.archived_at is null
    )
  )
);
create policy "공유자료 올리기" on storage.objects for insert with check (
  bucket_id = 'shared-files' and is_staff()
);

-- 딜러 열람 확인 (읽음 체크)
create table if not exists notice_reads (
  notice_id   uuid not null references notices(id),
  profile_id  uuid not null references profiles(id) default auth.uid(),
  partner_id  uuid references partners(id),
  read_at     timestamptz not null default now(),
  primary key (notice_id, profile_id)
);

alter table notice_reads enable row level security;
drop policy if exists "읽음 조회" on notice_reads;
drop policy if exists "읽음 기록" on notice_reads;
drop policy if exists "읽음 갱신" on notice_reads;
create policy "읽음 조회" on notice_reads for select using (
  is_internal_reader() or profile_id = auth.uid()
);
create policy "읽음 기록" on notice_reads for insert with check (
  profile_id = auth.uid() and exists (select 1 from notices n where n.id = notice_reads.notice_id)
);
create policy "읽음 갱신" on notice_reads for update using (
  profile_id = auth.uid()
);

grant select, insert, update on notice_files, notice_reads to authenticated, service_role;
