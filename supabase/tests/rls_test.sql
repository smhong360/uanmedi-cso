-- 권한 규칙 검사. 실패하면 예외로 멈춘다.
\set ON_ERROR_STOP 1
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant select, insert on storage.objects to authenticated;

insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','admin@x','{"name":"관리자","role":"admin"}'),
 ('00000000-0000-0000-0000-00000000000b','staff@x','{"name":"직원","role":"staff"}'),
 ('00000000-0000-0000-0000-00000000000c','dealer1@x','{"name":"이화용"}'),
 ('00000000-0000-0000-0000-00000000000d','dealer2@x','{"name":"김민규"}');

insert into partners(id, code, name) values
 ('10000000-0000-0000-0000-000000000001','R002','메디칼파트너스'),
 ('10000000-0000-0000-0000-000000000002','R003','디어프로'),
 ('10000000-0000-0000-0000-000000000003','R004','케이에이치파트너스');
insert into profile_partners values
 ('00000000-0000-0000-0000-00000000000c','10000000-0000-0000-0000-000000000001'),
 ('00000000-0000-0000-0000-00000000000d','10000000-0000-0000-0000-000000000002'),
 ('00000000-0000-0000-0000-00000000000d','10000000-0000-0000-0000-000000000003');
insert into clients(id, code, kind, name, biz_no, partner_id) values
 ('20000000-0000-0000-0000-000000000001','C001','의원','검단속편한내과의원','386-94-02008','10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000002','C002','의원','아산튼튼소아청소년과의원','475-54-00736','10000000-0000-0000-0000-000000000003'),
 ('20000000-0000-0000-0000-000000000003','C003','의원','별내박내과','111-11-11111','10000000-0000-0000-0000-000000000002');
insert into client_notes values ('20000000-0000-0000-0000-000000000001','내부메모');
insert into rate_versions(id, version, effective_from, applied_at) values
 ('30000000-0000-0000-0000-000000000001','v2026.12.01','2026-09-01', now());
insert into products(rate_version_id, insurance_code, name, maker, dealer_rate) values
 ('30000000-0000-0000-0000-000000000001','641900630','맥시크란정375mg','보령', 30);
insert into product_rates_internal values ('30000000-0000-0000-0000-000000000001','641900630',40);
insert into month_settings values ('2026-11-01','2026-12-07');
insert into stat_rows(rx_month, client_id, maker, insurance_code, product_name, total_qty, unit_price, amount_image)
values ('2026-11-01','20000000-0000-0000-0000-000000000001','보령','641900630','맥시크란정375mg',12,350,4200),
       ('2026-11-01','20000000-0000-0000-0000-000000000001','보령','641900460','리노에바스텔캡슐',4,300,1300);

set role authenticated;

-- 딜러1
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  assert (select count(*) from clients) = 1, '딜러1은 자기 거래처 1곳만';
  assert (select count(*) from product_rates_internal) = 0, '딜러는 보령 요율을 볼 수 없음';
  assert (select count(*) from client_notes) = 0, '딜러는 내부 메모 못 봄';
  assert (select count(*) from stat_rows) = 2, '딜러1은 자기 거래처 통계 2줄';
  assert (select dealer_rate from stat_rows_dealer where insurance_code='641900630') = 30, '딜러 요율 노출';
  assert (select count(*) from partners) = 1, '딜러1은 자기 업체만';
  assert (select count(*) from audit_log) = 0, '딜러는 변경 기록 못 봄';
  assert (select count(*) from missing_stats('2026-11-01')) = 1, '미제출 1곳(자기 것만)';
end $$;
-- 자기 거래처에 직접 올리기: 성공
insert into stat_photos(rx_month, client_id, storage_path, file_name, received_via)
values ('2026-11-01','20000000-0000-0000-0000-000000000001','p/x.jpg','검단_26년11월_1.jpg','딜러 직접');
do $$ begin
  assert (select count(*) from missing_stats('2026-11-01')) = 0, '올린 뒤 미제출 0';
end $$;
-- 남의 거래처에 올리기: 실패해야 함
do $$ begin
  begin
    insert into stat_photos(rx_month, client_id, storage_path, file_name, received_via)
    values ('2026-11-01','20000000-0000-0000-0000-000000000002','p/y.jpg','y.jpg','딜러 직접');
    raise exception 'FAIL: 남의 거래처 업로드가 허용됨';
  exception when insufficient_privilege then null; end;
end $$;
-- 삭제: 아무 것도 지워지지 않아야 함
delete from stat_rows;
do $$ begin assert (select count(*) from stat_rows) = 2, '삭제 불가'; end $$;
-- 통계 입력: 딜러는 불가
do $$ begin
  begin
    insert into stat_rows(rx_month, client_id, maker, product_name, total_qty, unit_price)
    values ('2026-11-01','20000000-0000-0000-0000-000000000001','보령','x',1,1);
    raise exception 'FAIL: 딜러가 통계 입력함';
  exception when insufficient_privilege then null; end;
end $$;

-- 딜러2 (업체 2곳)
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
do $$ begin
  assert (select count(*) from clients) = 2, '딜러2는 두 업체 거래처 2곳';
  assert (select count(*) from stat_rows) = 0, '딜러2는 딜러1 통계 못 봄';
  assert (select count(*) from stat_photos) = 0, '딜러2는 딜러1 사진 못 봄';
end $$;

-- 사무직원
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from clients) = 3, '직원은 전부';
  assert (select boryung_rate from stat_rows_internal where insurance_code='641900630') = 40, '직원은 보령 요율';
  assert (select boryung_target from stat_rows_internal where insurance_code='641900460') = false, '요율표 밖 품목은 제출대상 아님';
  assert (select check_ok from stat_rows where product_name='리노에바스텔캡슐') = false, '금액 불일치 검수';
  assert (select count(*) from stat_photos where received_via='딜러 직접') = 1, '직원이 딜러 업로드 확인';
end $$;
-- 직원이 받은 사진 올리기
insert into stat_photos(rx_month, client_id, storage_path, file_name, received_via)
values ('2026-11-01','20000000-0000-0000-0000-000000000002','p/z.jpg','아산_26년11월_1.jpg','카톡');
-- 직원은 요율 변경 불가
update product_rates_internal set boryung_rate = 99;
do $$ begin assert (select boryung_rate from product_rates_internal limit 1) = 40, '직원 요율 수정 불가'; end $$;

-- 딜러2: 우리가 올린 사진도 보임
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
do $$ begin assert (select count(*) from stat_photos) = 1, '우리가 올린 것도 딜러가 확인'; end $$;

-- 관리자: 잠금
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
update month_settings set stats_locked = true where rx_month = '2026-11-01';
do $$ begin
  assert (select count(*) from audit_log) > 0, '관리자는 변경 기록 확인';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  begin
    update stat_rows set total_qty = 13 where product_name = '맥시크란정375mg';
    raise exception 'FAIL: 잠긴 달 수정됨';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;
reset role;
select 'ALL RLS TESTS PASSED' as result;
