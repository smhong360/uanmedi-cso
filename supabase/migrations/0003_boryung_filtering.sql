-- 2단계: 03 거래처 필터링 + 05 보령제출
-- 원칙은 1단계와 같다: 삭제 없음(보관), 모든 변경 기록, 보령 요율은 내부만.

-- ───────────────────────── 03 거래처 필터링 ─────────────────────────
-- 보령 회신 1건 = 거래처 1곳의 1회 회신. 같은 거래처가 여러 번 회신되면 줄이 쌓인다(지우지 않음).
create table filtering_replies (
  id             uuid primary key default gen_random_uuid(),
  version        text not null,                 -- 회신버전 vYY.MM.DD(-n)
  asked_on       date,                          -- 문의일
  replied_on     date,                          -- 회신일
  kind           text,                          -- 의원/병원/기타
  client_name    text not null,                 -- 회신에 적힌 거래처명
  biz_no         text not null,                 -- 사업자번호 (거래처와 연결 기준)
  client_id      uuid references clients(id),   -- 사업자번호로 자동 연결
  result         text not null check (result in
                   ('검토중','거래가능','거래가능(일부 품목 불가)','중복처-EDI 제출처 우선','불가')),
  blocked_items  text,                          -- 불가품목
  base_amount    bigint,                        -- 기준금액
  boryung_note   text,                          -- 보령 비고(원문)
  source         text not null default '보령 파일' check (source in ('보령 파일','카톡','전화','기타')),
  file_id        uuid,                          -- boryung_files 의 회신 원본
  created_by     uuid references profiles(id) default auth.uid(),
  created_at     timestamptz not null default now(),
  archived_at    timestamptz
);
create index on filtering_replies(biz_no);
create index on filtering_replies(client_id);

-- 보령에서 받은 원본 파일(필터링 회신, 기준금액 캡처, 제출 파일 등)
create table boryung_files (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('필터링 회신','기준금액','제출 파일','정산 파일','기타')),
  title         text not null,
  storage_path  text not null,                  -- bucket boryung-files
  ref_month     date,
  note          text,
  created_by    uuid references profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  archived_at   timestamptz
);
alter table filtering_replies add constraint filtering_replies_file_fk foreign key (file_id) references boryung_files(id);

create or replace function fill_filtering_client() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.biz_no := trim(new.biz_no);
  if new.client_id is null then
    select id into new.client_id from clients
     where regexp_replace(biz_no, '[^0-9]', '', 'g') = regexp_replace(new.biz_no, '[^0-9]', '', 'g')
     limit 1;
  end if;
  return new;
end $$;
create trigger filtering_replies_client before insert or update on filtering_replies
  for each row execute function fill_filtering_client();

-- 거래처별 최신 회신 (회신버전이 가장 높은 것)
create view filtering_latest with (security_invoker = true) as
  select distinct on (regexp_replace(f.biz_no, '[^0-9]', '', 'g'))
         f.*, c.code as client_code, c.partner_id
  from filtering_replies f
  left join clients c on c.id = f.client_id
  where f.archived_at is null
  order by regexp_replace(f.biz_no, '[^0-9]', '', 'g'), f.version desc, f.replied_on desc nulls last, f.created_at desc;

-- ───────────────────────── 05 보령제출 ─────────────────────────
-- 보령 프로그램에 올린 1회 = 제출 1건. 어떤 통계 줄이 들어갔는지 그때 값으로 남긴다.
create table boryung_submissions (
  id            uuid primary key default gen_random_uuid(),
  rx_month      date not null check (extract(day from rx_month) = 1),
  seq           int not null,                   -- 그 달 몇 번째 제출
  qty_column    text not null default '원외' check (qty_column in ('원내','원외')),
  submitted_on  date not null default current_date,
  row_count     int not null default 0,
  total_amount  numeric not null default 0,
  file_id       uuid references boryung_files(id),
  note          text,
  created_by    uuid references profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  archived_at   timestamptz,                    -- 잘못 기록한 제출은 보관 처리
  unique (rx_month, seq)
);

create table boryung_submission_rows (
  submission_id  uuid not null references boryung_submissions(id),
  stat_row_id    uuid not null references stat_rows(id),
  client_id      uuid not null references clients(id),
  insurance_code text,
  product_name   text,
  qty            numeric not null,
  unit_price     numeric not null,
  amount         numeric not null,
  primary key (submission_id, stat_row_id)
);
create index on boryung_submission_rows(stat_row_id);

-- 제출 기록: 한 번에 저장 (머리 + 줄). 내부 직원만.
create or replace function record_boryung_submission(
  p_month date, p_row_ids uuid[], p_qty_column text, p_note text, p_file_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  sid uuid;
  next_seq int;
begin
  if not is_staff() then raise exception '권한이 없습니다'; end if;
  if coalesce(array_length(p_row_ids, 1), 0) = 0 then raise exception '제출할 줄이 없습니다'; end if;
  select coalesce(max(seq), 0) + 1 into next_seq from boryung_submissions where rx_month = p_month;
  insert into boryung_submissions(rx_month, seq, qty_column, note, file_id)
  values (p_month, next_seq, p_qty_column, p_note, p_file_id) returning id into sid;
  insert into boryung_submission_rows(submission_id, stat_row_id, client_id, insurance_code, product_name, qty, unit_price, amount)
  select sid, r.id, r.client_id, r.insurance_code, r.product_name, r.total_qty, r.unit_price, r.stat_amount
  from stat_rows r
  where r.id = any(p_row_ids) and r.rx_month = p_month and r.archived_at is null;
  update boryung_submissions s
     set row_count = x.n, total_amount = x.amt
    from (select count(*) n, coalesce(sum(amount), 0) amt from boryung_submission_rows where submission_id = sid) x
   where s.id = sid;
  return sid;
end $$;

-- 통계 줄별 제출 상태 (내부용)
create view stat_rows_submission with (security_invoker = true) as
  select sr.stat_row_id, max(s.submitted_on) as last_submitted_on, count(*) as times
  from boryung_submission_rows sr
  join boryung_submissions s on s.id = sr.submission_id and s.archived_at is null
  group by sr.stat_row_id;

-- 딜러용 제출현황: 자기 거래처 줄만, 금액·수량만 (요율 없음)
create view boryung_submitted_dealer as
  select s.rx_month, s.seq, s.submitted_on, c.id as client_id, c.name as client_name, c.partner_id,
         sr.insurance_code, sr.product_name, sr.qty, sr.unit_price, sr.amount
  from boryung_submission_rows sr
  join boryung_submissions s on s.id = sr.submission_id and s.archived_at is null
  join clients c on c.id = sr.client_id
  where is_internal_reader() or c.partner_id in (select my_partner_ids());
-- 보안: 이 보기는 위 where 절로 행을 거른다(만든 사람 권한으로 실행).
revoke all on boryung_submitted_dealer from anon;

-- ───────────────────────── 권한 ─────────────────────────
alter table filtering_replies        enable row level security;
alter table boryung_files            enable row level security;
alter table boryung_submissions      enable row level security;
alter table boryung_submission_rows  enable row level security;

create policy "읽기" on filtering_replies for select using (
  is_internal_reader() or client_id in (select id from clients where partner_id in (select my_partner_ids()))
);
create policy "내부 추가" on filtering_replies for insert with check (is_staff());
create policy "내부 수정" on filtering_replies for update using (is_staff());

create policy "내부 읽기" on boryung_files for select using (is_internal_reader());
create policy "내부 추가" on boryung_files for insert with check (is_staff());
create policy "내부 수정" on boryung_files for update using (is_staff());

create policy "내부 읽기" on boryung_submissions for select using (is_internal_reader());
create policy "내부 수정" on boryung_submissions for update using (is_staff());
create policy "내부 읽기" on boryung_submission_rows for select using (is_internal_reader());

do $$
declare t text;
begin
  foreach t in array array['filtering_replies','boryung_files','boryung_submissions','boryung_submission_rows']
  loop
    execute format('create trigger %I_audit after insert or update or delete on %I
                    for each row execute function audit_trigger()', t, t);
  end loop;
end $$;

insert into storage.buckets (id, name, public) values ('boryung-files', 'boryung-files', false)
on conflict (id) do nothing;
create policy "보령파일 읽기" on storage.objects for select using (bucket_id = 'boryung-files' and is_internal_reader());
create policy "보령파일 올리기" on storage.objects for insert with check (bucket_id = 'boryung-files' and is_staff());

grant select, insert, update on filtering_replies, boryung_files, boryung_submissions, boryung_submission_rows to authenticated;
grant select on filtering_latest, stat_rows_submission, boryung_submitted_dealer to authenticated;
grant execute on function record_boryung_submission(date, uuid[], text, text, uuid) to authenticated;
