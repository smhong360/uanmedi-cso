-- 0022 (2026-12-29)
--  1) 공지 분류: 접속 팝업 탭(일정 공지·품절·프로모션·신규거래 가이드)에 맞게 추가. 예전 '공지' → '일정 공지'
--  2) 프로모션 조건(settle_policies)을 딜러도 읽기: 요율·기간만 있고 보령 기본요율은 들어 있지 않음
alter table notices drop constraint if exists notices_category_check;
update notices set category = '일정 공지' where category = '공지';
alter table notices alter column category set default '일정 공지';
alter table notices add constraint notices_category_check
  check (category in ('일정 공지','품절·입고','프로모션','신규거래 가이드','보령 정책','요율·품목 변경','자료실·양식','공지'));

drop policy if exists "내부 읽기" on settle_policies;
drop policy if exists "읽기" on settle_policies;
create policy "읽기" on settle_policies for select using (
  is_internal_reader() or (auth.uid() is not null and active and archived_at is null)
);
