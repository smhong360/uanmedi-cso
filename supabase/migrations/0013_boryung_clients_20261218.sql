-- 보령 '거래처 관리' 엑셀(2026-12-18 내려받음) 내용을 사이트 거래처에 반영해요.
-- 사업자번호로 맞추고, 담당업체·거래처명은 그대로 둬요. 엑셀에 빈 칸이면 사이트 값을 지우지 않아요.
-- 데이터 반영은 한 번만 실행돼요 (data_migrations 기록). 이후 사이트에서 고친 내용을 덮어쓰지 않게.
create table if not exists data_migrations (name text primary key, applied_at timestamptz not null default now());
alter table data_migrations enable row level security;
grant select, insert on data_migrations to service_role;

do $$
begin
  if exists (select 1 from data_migrations where name = '0013_boryung_clients_20261218') then
    return;
  end if;

  update clients c set
      boryung_own_code = coalesce(v.boryung_own_code, c.boryung_own_code),
      pay_type = coalesce(v.pay_type, c.pay_type),
      ceo = coalesce(v.ceo, c.ceo),
      kind = coalesce(v.kind, c.kind),
      allowed_products = coalesce(v.allowed_products, c.allowed_products),
      address = coalesce(v.address, c.address),
      address_detail = coalesce(v.address_detail, c.address_detail),
      biz_type = coalesce(v.biz_type, c.biz_type),
      biz_item = coalesce(v.biz_item, c.biz_item),
      phone = coalesce(v.phone, c.phone),
      fax = coalesce(v.fax, c.fax),
      zipcode = coalesce(v.zipcode, c.zipcode),
      department = coalesce(v.department, c.department),
      bed_size = coalesce(v.bed_size, c.bed_size),
      care_no = coalesce(v.care_no, c.care_no),
      rx_type = coalesce(v.rx_type, c.rx_type),
      closed_type = coalesce(v.closed_type, c.closed_type),
      client_class = coalesce(v.client_class, c.client_class),
      rx_start_month = coalesce(v.rx_start_month::date, c.rx_start_month),
      start_date = coalesce(v.start_date, c.start_date),
      closed_on = coalesce(v.closed_on, c.closed_on)
  from (values
    ('130-91-67329', '047912', '일반 거래처', '허걸', '의원', null, '경기도 부천시 원미구 부흥로 270', null, '보건업', '산부인과.소아과', '032-662-6100', null, '14610', '산부인과', '0~29병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('345-91-00425', '315857', '일반 거래처', '홍등환', '의원', null, '서울특별시 중구 을지로 100', null, null, null, '02-2269-0096', null, '04551', '재활의학과', '0~29병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('204-98-67333', '273318', '일반 거래처', '한유진', '의원', null, '서울특별시 강남구 테헤란로 316', '메트라이프타워 2층', null, null, '02-6326-2000', null, '06211', '재활의학과', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('833-92-01568', '273866', '일반 거래처', '이용성', '의원', null, '경기도 용인시 기흥구 흥덕2로87번길 18', '이씨티 C동 2층 205, 206호', null, null, '031-216-3388', null, '16954', '정형외과', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('646-96-01695', '275828', '일반 거래처', '한영록', '의원', null, '서울특별시 서초구 강남대로 273', '송남빌딩 1층', null, null, '02-582-8832', null, '06730', '재활의학과', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('884-97-01727', '280118', '일반 거래처', '손혁성', '의원', null, '서울특별시 중랑구 망우로 322', '상봉역 유보라 퍼스트리브&포스퀘어 3층', null, null, '02-433-0683', null, '02149', '정형외과', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('489-15-02239', '284863', '일반 거래처', '임항', '의원', null, '서울특별시 서초구 강남대로 509', '하늘안과 B동 7층', null, null, '0', null, '06536', '일반의', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('414-08-53925', '285607', '일반 거래처', '김지현', '의원', null, '경기도 용인시 처인구 중부대로 1337', '유후빌딩 4층', null, null, '031-333-9861', null, '17048', '일반의', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('475-54-00736', '285961', '일반 거래처', '전현옥', '의원', null, '경기도 남양주시 별내중앙로 49', '201호', null, null, '031-572-1755', null, '12112', '소아청소년과', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('149-95-02139', '293324', '일반 거래처', '이희성', '의원', null, '서울특별시 강서구 강서로 251', '2,3층', null, null, '02-2699-7588', null, '07639', '정형외과', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('116-93-02324', '293881', '일반 거래처', '최도원', '의원', null, '경기도 남양주시 진접읍 장현로 93', '2층 201호', null, null, '070-4133-6515', null, '12014', '내과', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('790-05-03366', '296450', '일반 거래처', '이찬용', '의원', null, '경기도 남양주시 다산중앙로123번길 21-5', '8~9,4층 805호외, 406,407호', null, null, '1577-7998', null, '12248', '일반의', '0~29병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('117-96-30218', '300068', '일반 거래처', '박지호', '의원', null, '인천광역시 미추홀구 미추홀대로 610', '4층 401,402,403,404,405호', null, null, '032-424-9775', null, '22151', '내과', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('333-93-02138', '301350', '일반 거래처', '이재일', '의원', null, '경기도 남양주시 다산중앙로123번길 22-80', '신해메디컬타워 5층 509, 510, 511호', null, null, '031-557-2280', null, '12248', '일반의', '병상없음', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('893-17-01753', 'H270540', '일반 거래처', '이유진', '한방병원', null, '인천광역시 남동구 논고개로 101', '아름다운타워 4층 401,402호', null, null, '032-423-3650', null, '21679', '일반의', '30~99병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('212-94-56620', 'H285574', '일반 거래처', '석지웅', '병원', null, '서울특별시 송파구 송이로 81', '지하 2층~지상7층', null, null, '1555-1627', null, '05706', '내과', '30~99병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('402-91-99013', 'H157844', '일반 거래처', '진상열', '병원', null, '전북특별자치도 전주시 완산구 쑥고개로 398-16', null, null, null, '063-715-3700', null, '55079', '일반의', '30~99병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('334-82-00267', 'H251478', '일반 거래처', '충주시장', '병원', null, '충청북도 충주시 수안보면 수안보로 129', null, null, null, '043-846-2220', null, '27498', '일반의', '100~299병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('367-97-01218', 'H321266', '일반 거래처', '정재훈', '병원', null, '서울특별시 송파구 위례서로 248', null, null, null, '02-1670-9111', null, '05790', '정형외과', '100~299병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('815-99-01458', 'H325657', '일반 거래처', '김종근', '병원', null, '경기도 시흥시 능곡번영길 22', '5-7층', null, null, '031-314-7575', null, '14999', '일반의', '30~99병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('131-91-69510', '309859', '일반 거래처', '이나리', '의원', null, '경기도 남양주시 진접읍 해밀예당3로 60', null, '보건업', '내과', '031-528-7503', null, '12064', '내과', '병상없음', null, '처방(EDI)', null, null, null, '2026-10-01'::date, null::date),
    ('128-91-44959', 'H308362', '일반 거래처', '김진만', '병원', null, '경기도 고양시 일산서구 하이파크2로 60', null, null, null, '031-1577-9177', null, '10234', '일반의', '100~299병상', null, '처방(EDI)', null, null, null, '2026-11-01'::date, null::date),
    ('386-94-02008', '294165', '이관처', '김기성', '의원', null, '인천광역시 서구 고산후로 221', '엠파이어빌딩 301~310호', null, null, '032-562-2509', null, '22887', '내과', '병상없음', null, '처방(EDI)', null, null, '2025-09-01', '2026-11-01'::date, null::date),
    ('216-93-01509', '247873', '이관처', '박준상', '의원', null, '서울특별시 마포구 마포대로 143', '마포공덕파크팰리스 2 1.2층', null, null, '02-6351-3391', null, '04143', '정형외과', '병상없음', null, '처방(EDI)', null, null, '2025-07-01', '2026-11-01'::date, null::date),
    ('772-95-01906', '291156', '이관처', '이윤정', '의원', null, '서울특별시 강남구 압구정로32길 11', '캐럴라인타워 4층 401호', null, null, '02', null, '06022', '소아청소년과', '병상없음', null, '처방(EDI)', null, null, '2025-07-01', '2026-11-01'::date, null::date),
    ('816-98-01298', '320642', '이관처', '박재훈', '의원', null, '경기도 남양주시 별내3로 328', '광장프라자 301,302호', null, null, '031-574-8875', null, '12097', '내과', '병상없음', null, '처방(EDI)', null, null, '2025-06-01', '2026-11-01'::date, null::date),
    ('207-92-16151', '321309', '이관처', '강재빈', '의원', null, '경기도 화성시 동탄순환대로 257', '종산타워 301-304호', null, null, '031-375-0020', null, '18501', '내과', '병상없음', null, '처방(EDI)', null, null, '2025-06-01', '2026-11-01'::date, null::date),
    ('827-98-01492', '274448', '이관처', '박우현', '의원', null, '경기도 고양시 일산서구 중앙로 1420', '진영빌딩 2층일부, 3층', null, null, '031-926-2349', null, '10386', '일반의', '병상없음', null, '처방(EDI)', null, null, '2025-06-01', '2026-11-01'::date, null::date),
    ('132-92-34438', '310566', '일반 거래처', '한충민', '의원', null, '경기도 남양주시 퇴계원로 29', '송백타운 305호,309호', null, null, '031-557-6200', null, '12121', '내과', '병상없음', null, '처방(EDI)', null, null, null, '2025-05-01'::date, null::date)
  ) as v(biz_no, boryung_own_code, pay_type, ceo, kind, allowed_products, address, address_detail, biz_type, biz_item, phone, fax, zipcode, department, bed_size, care_no, rx_type, closed_type, client_class, rx_start_month, start_date, closed_on)
  where replace(c.biz_no, '-', '') = replace(v.biz_no, '-', '');

  insert into data_migrations(name) values ('0013_boryung_clients_20261218');
end $$;
