-- 공지사항 (로그인하면 팝업으로 보여줌). 여러 번 실행해도 안전
create table if not exists notices (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  body        text not null default '',
  audience    text not null default 'all' check (audience in ('all', 'dealer', 'internal')),
  start_on    date not null default current_date,
  end_on      date,
  popup       boolean not null default true,
  created_by  uuid references profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz,
  archived_at timestamptz
);

alter table notices enable row level security;
drop policy if exists "공지 읽기" on notices;
drop policy if exists "공지 추가" on notices;
drop policy if exists "공지 수정" on notices;
-- 내부 사람은 전부, 딜러는 대상이 전체·딜러인 공지만
create policy "공지 읽기" on notices for select using (
  is_internal_reader() or (archived_at is null and audience in ('all', 'dealer'))
);
create policy "공지 추가" on notices for insert with check (is_staff());
create policy "공지 수정" on notices for update using (is_staff());

drop trigger if exists notices_audit on notices;
create trigger notices_audit after insert or update or delete on notices
  for each row execute function audit_trigger();

grant select, insert, update on notices to authenticated, service_role;
