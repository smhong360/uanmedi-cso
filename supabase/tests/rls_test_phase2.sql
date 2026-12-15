-- 2단계 권한 검사 (실제 데이터 + 시드 위에서). 실패하면 예외로 멈춘다.
\set ON_ERROR_STOP 1
insert into auth.users values
 ('00000000-0000-0000-0000-0000000000a1','t-admin@x','{"name":"관리자"}'),
 ('00000000-0000-0000-0000-0000000000d1','t-dealer@x','{"name":"이화용"}');
update profiles set role='admin' where email='t-admin@x';
update profiles set role='dealer' where email='t-dealer@x';
insert into profile_partners select '00000000-0000-0000-0000-0000000000d1', id from partners where name='메디칼파트너스';

set role authenticated;
-- 딜러: 자기 거래처(메디칼파트너스 = 검단) 회신만, 제출내역도 자기 것만, 제출 머리표는 못 봄
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1', false);
do $$ begin
  if (select count(distinct client_name) from filtering_replies) <> 1 then raise exception 'dealer filtering scope'; end if;
  if (select count(*) from boryung_submissions) <> 0 then raise exception 'dealer sees submissions header'; end if;
  if (select count(*) from boryung_submission_rows) <> 0 then raise exception 'dealer sees submission rows'; end if;
  if (select coalesce(sum(amount),0) from boryung_submitted_dealer) <> 2589262 then
    raise exception 'dealer submitted view %', (select sum(amount) from boryung_submitted_dealer); end if;
  begin
    perform record_boryung_submission('2026-11-01', array[gen_random_uuid()], '원외', 'x');
    raise exception 'dealer could record';
  exception when others then
    if sqlerrm = 'dealer could record' then raise; end if;
  end;
end $$;
-- 관리자: 전체, 제출 기록 가능
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1', false);
do $$ declare sid uuid; begin
  if (select count(*) from filtering_latest) <> 31 then raise exception 'latest count %', (select count(*) from filtering_latest); end if;
  if (select sum(amount) from boryung_submitted_dealer) <> 2738104 then raise exception 'admin total'; end if;
  sid := record_boryung_submission('2026-11-01',
           array(select id from stat_rows_internal where rx_month='2026-11-01' and boryung_target and include limit 2), '원외', '테스트');
  if (select seq from boryung_submissions where id = sid) <> 2 then raise exception 'seq'; end if;
  if (select row_count from boryung_submissions where id = sid) <> 2 then raise exception 'row_count'; end if;
end $$;
reset role;
select 'ALL PHASE2 RLS TESTS PASSED';
