-- 3단계 정산 흐름·권한 검사 (2단계 시드 위에서). 실패하면 멈춘다.
\set ON_ERROR_STOP 1
insert into auth.users values
 ('00000000-0000-0000-0000-0000000000b1','s-admin@x','{}'),
 ('00000000-0000-0000-0000-0000000000b2','s-dealer@x','{}'),
 ('00000000-0000-0000-0000-0000000000b3','s-other@x','{}');
update profiles set role='admin' where email='s-admin@x';
update profiles set role='dealer' where email in ('s-dealer@x','s-other@x');
insert into profile_partners select '00000000-0000-0000-0000-0000000000b2', id from partners where name='메디칼파트너스';
insert into profile_partners select '00000000-0000-0000-0000-0000000000b3', id from partners where name='디어프로';
set role authenticated;
create temp table ids as select null::uuid id;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1', false);
do $$ declare sid uuid; begin
  sid := build_settlement('2026-11-01', (select id from partners where name='메디칼파트너스'));
  update ids set id = sid;
  if (select pay_total from settlements where id=sid) <> 1128764 then raise exception 'total'; end if;
end $$;
-- 딜러: 작성중이면 안 보임
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b2', false);
do $$ begin
  if (select count(*) from settlements) <> 0 then raise exception 'dealer sees draft'; end if;
  begin perform settlement_action((select id from ids), '딜러 확인'); raise exception 'X';
  exception when others then if sqlerrm = 'X' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1', false);
select settlement_action((select id from ids), '확정');
-- 확정 후 줄 수정 금지
do $$ begin
  begin update settlement_lines set rate = 99 where settlement_id = (select id from ids); raise exception 'X';
  exception when others then if sqlerrm = 'X' then raise exception 'locked lines editable'; end if; end;
end $$;
-- 다른 딜러는 못 봄, 해당 딜러는 확인·계산서 입력 가능
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b3', false);
do $$ begin
  if (select count(*) from settlements) <> 0 then raise exception 'other dealer sees'; end if;
  begin perform settlement_action((select id from ids), '딜러 확인'); raise exception 'X';
  exception when others then if sqlerrm = 'X' then raise exception 'other dealer acted'; end if; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b2', false);
do $$ begin
  if (select count(*) from settlement_lines) = 0 then raise exception 'dealer no lines'; end if;
  if (select count(*) from settlement_notes) <> 0 then raise exception 'dealer sees notes'; end if;
  perform settlement_action((select id from ids), '딜러 확인', null, '확인했습니다');
  perform settlement_action((select id from ids), '계산서 발행', '2026-12-20', '20261220-123');
  begin perform settlement_action((select id from ids), '수취 확인'); raise exception 'X';
  exception when others then if sqlerrm = 'X' then raise exception 'dealer received'; end if; end;
  begin update settlements set pay_total = 1; 
  exception when others then null; end;
  if (select pay_total from settlements) <> 1128764 then raise exception 'dealer changed total'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1', false);
select settlement_action((select id from ids), '수취 확인');
select settlement_action((select id from ids), '지급', '2027-01-20');
do $$ begin
  if (select status from settlements where id=(select id from ids)) <> '지급 완료' then raise exception 'flow'; end if;
  if (select invoice_amount from settlements where id=(select id from ids)) <> 1128764 then raise exception 'invoice amt'; end if;
end $$;
reset role;
select 'ALL PHASE3 TESTS PASSED';
